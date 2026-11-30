#!/usr/bin/env bash
# Copy tracked Obsidian config files from the configured vault into ./obsidian/ (read-only on the vault).
set -euo pipefail

SCRIPT_DIR="$(python3 -c 'import os, sys; print(os.path.dirname(os.path.realpath(sys.argv[1])))' "$0")"

usage() {
  cat <<'EOF'
Usage: ./pull.sh [<vault-path>]

Copies files matched by portable.txt (and goog.txt when present in the checkout)
from <vault>/.obsidian into ./obsidian/, and removes files under ./obsidian/
that no manifest matches. Never writes to the vault.

Vault path resolution order:
  1. Positional <vault-path> argument
  2. OBSIDIAN_VAULT environment variable
  3. git config obsidian.vault
EOF
}

VAULT_ARG=""
while [ $# -gt 0 ]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    -*)
      echo "pull.sh: unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
    *)
      if [ -n "$VAULT_ARG" ]; then
        echo "pull.sh: unexpected extra argument: $1" >&2
        usage >&2
        exit 2
      fi
      VAULT_ARG="$1"
      ;;
  esac
  shift
done

VAULT="${VAULT_ARG:-${OBSIDIAN_VAULT:-}}"
if [ -z "$VAULT" ]; then
  VAULT="$(git -C "$SCRIPT_DIR" config --get obsidian.vault 2>/dev/null || true)"
fi

if [ -z "$VAULT" ]; then
  echo "pull.sh: no vault path configured." >&2
  echo "Pass a path, set OBSIDIAN_VAULT, or run: git config obsidian.vault \"/path/to/vault\"" >&2
  exit 1
fi

exec python3 - "$SCRIPT_DIR" "$VAULT" <<'PY'
import glob
import os
import shutil
import sys

repo_dir = os.path.realpath(sys.argv[1])
vault_dir = os.path.realpath(sys.argv[2])
src_root = os.path.join(vault_dir, ".obsidian")
dst_root = os.path.join(repo_dir, "obsidian")

if not os.path.isdir(src_root):
    print(f"pull.sh: .obsidian directory not found at: {src_root}", file=sys.stderr)
    sys.exit(1)

manifest_files = [os.path.join(repo_dir, "portable.txt")]
overlay = os.path.join(repo_dir, "goog.txt")
if os.path.isfile(overlay):
    manifest_files.append(overlay)

patterns = []
for mf in manifest_files:
    if not os.path.isfile(mf):
        print(f"pull.sh: missing manifest file: {mf}", file=sys.stderr)
        sys.exit(1)
    with open(mf, "r", encoding="utf-8") as fh:
        for raw in fh:
            line = raw.strip()
            if not line or line.startswith("#"):
                continue
            patterns.append(line)

matched = set()
src_real = os.path.realpath(src_root)
for pat in patterns:
    full_pat = os.path.join(src_root, pat)
    for hit in glob.glob(full_pat, recursive=True):
        if not os.path.isfile(hit):
            continue
        hit_real = os.path.realpath(hit)
        if os.path.commonpath([src_real, hit_real]) != src_real:
            print(f"pull.sh: refusing path outside .obsidian: {hit}", file=sys.stderr)
            sys.exit(1)
        rel = os.path.relpath(hit, src_root)
        matched.add(rel)

os.makedirs(dst_root, exist_ok=True)

copied = 0
unchanged = 0
for rel in sorted(matched):
    src = os.path.join(src_root, rel)
    dst = os.path.join(dst_root, rel)
    with open(src, "rb") as fh:
        data = fh.read()
    if os.path.isfile(dst):
        with open(dst, "rb") as fh:
            if fh.read() == data:
                unchanged += 1
                continue
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    with open(dst, "wb") as fh:
        fh.write(data)
    copied += 1

removed = 0
for root, dirs, files in os.walk(dst_root, topdown=False):
    for name in files:
        full = os.path.join(root, name)
        rel = os.path.relpath(full, dst_root)
        if rel not in matched:
            os.remove(full)
            removed += 1
    if root != dst_root and not os.listdir(root):
        os.rmdir(root)

lists_used = ", ".join(os.path.basename(m) for m in manifest_files)
print(f"pull.sh: synced {len(matched)} files ({lists_used}): {copied} updated, {unchanged} unchanged, {removed} removed.")
PY
