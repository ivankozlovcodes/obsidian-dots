#!/usr/bin/env bash
# Scan a directory tree for terms in .public-denylist (respecting .public-allowlist).
set -euo pipefail

SCRIPT_DIR="$(python3 -c 'import os, sys; print(os.path.dirname(os.path.realpath(sys.argv[1])))' "$0")"

usage() {
  cat <<'EOF'
Usage: ./check-public.sh [--denylist <path>] [--allowlist <path>] [<tree>]

Scans <tree> (default: repo root) for case-insensitive regex matches from
.public-denylist. Exits 1 and prints file:line for every match not exempted
by .public-allowlist. When the denylist file is absent, prints a warning
and exits 0.

Options:
  --denylist <path>   Override path to denylist file (default: <repo>/.public-denylist)
  --allowlist <path>  Override path to allowlist file (default: <repo>/.public-allowlist)
  -h, --help          Show this help message.
EOF
}

DENYLIST="$SCRIPT_DIR/.public-denylist"
ALLOWLIST="$SCRIPT_DIR/.public-allowlist"
TREE=""

while [ $# -gt 0 ]; do
  case "$1" in
    --denylist)
      shift
      [ $# -gt 0 ] || { echo "check-public.sh: --denylist requires a path" >&2; exit 2; }
      DENYLIST="$1"
      ;;
    --allowlist)
      shift
      [ $# -gt 0 ] || { echo "check-public.sh: --allowlist requires a path" >&2; exit 2; }
      ALLOWLIST="$1"
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    -*)
      echo "check-public.sh: unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
    *)
      if [ -n "$TREE" ]; then
        echo "check-public.sh: unexpected extra argument: $1" >&2
        usage >&2
        exit 2
      fi
      TREE="$1"
      ;;
  esac
  shift
done

TREE="${TREE:-$SCRIPT_DIR}"

if [ ! -f "$DENYLIST" ]; then
  echo "check-public.sh: warning: denylist file not found ($DENYLIST); skipping leak check." >&2
  exit 0
fi

if [ ! -d "$TREE" ]; then
  echo "check-public.sh: tree directory not found: $TREE" >&2
  exit 2
fi

exec python3 - "$TREE" "$DENYLIST" "$ALLOWLIST" <<'PY'
import os
import re
import sys

tree_dir = os.path.realpath(sys.argv[1])
denylist_path = sys.argv[2]
allowlist_path = sys.argv[3]

patterns = []
with open(denylist_path, "r", encoding="utf-8") as fh:
    for lineno, raw in enumerate(fh, 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        try:
            patterns.append((line, re.compile(line, re.IGNORECASE)))
        except re.error as exc:
            print(f"check-public.sh: invalid regex in {denylist_path}:{lineno}: {exc}", file=sys.stderr)
            sys.exit(2)

allow = {}
if os.path.isfile(allowlist_path):
    with open(allowlist_path, "r", encoding="utf-8") as fh:
        for lineno, raw in enumerate(fh, 1):
            line = raw.strip()
            if not line or line.startswith("#"):
                continue
            if "#" not in line:
                print(
                    f"check-public.sh: allowlist entry missing '# <reason>' at {allowlist_path}:{lineno}",
                    file=sys.stderr,
                )
                sys.exit(2)
            entry, reason = line.split("#", 1)
            entry = entry.strip()
            reason = reason.strip()
            if ":" not in entry or not reason:
                print(
                    f"check-public.sh: malformed allowlist entry at {allowlist_path}:{lineno} (expected path:pattern # reason)",
                    file=sys.stderr,
                )
                sys.exit(2)
            path_part, pat_part = entry.split(":", 1)
            allow[(path_part.strip(), pat_part.strip())] = reason

hits = []
for root, dirs, files in os.walk(tree_dir):
    dirs[:] = sorted(d for d in dirs if d not in (".git", "__pycache__"))
    for name in sorted(files):
        full = os.path.join(root, name)
        if os.path.islink(full):
            continue
        rel = os.path.relpath(full, tree_dir).replace("\\", "/")
        for pat_str, rx in patterns:
            if (rel, pat_str) in allow:
                continue
            if rx.search(rel):
                hits.append((rel, 0, pat_str, f"(path match: {rel})"))
        try:
            with open(full, "rb") as fh:
                raw_bytes = fh.read()
        except OSError as exc:
            print(f"check-public.sh: could not read {rel}: {exc}", file=sys.stderr)
            sys.exit(2)
        if b"\x00" in raw_bytes:
            continue
        text = raw_bytes.decode("utf-8", errors="replace")
        for lineno, line in enumerate(text.splitlines(), 1):
            for pat_str, rx in patterns:
                if (rel, pat_str) in allow:
                    continue
                if rx.search(line):
                    hits.append((rel, lineno, pat_str, line.strip()[:120]))

if hits:
    for rel, lineno, pat_str, snippet in hits:
        print(f"{rel}:{lineno}: [{pat_str}] {snippet}")
    sys.stdout.flush()
    print(f"check-public.sh: FAILED ({len(hits)} hit(s) in {tree_dir})", file=sys.stderr)
    sys.exit(1)

print(f"check-public.sh: PASS (0 hits in {tree_dir})")
PY
