#!/usr/bin/env bash
# Copy tracked Obsidian config (.obsidian/) and setup (_/) files from the configured vault into the repo (read-only on the vault).
set -euo pipefail

SCRIPT_DIR="$(python3 -c 'import os, sys; print(os.path.dirname(os.path.realpath(sys.argv[1])))' "$0")"

usage() {
  cat <<'EOF'
Usage: ./pull.sh [--dry-run] [--include-settings] [<vault-path>]

Copies files matched by:
  - portable.txt (and any overlay manifests when present) from <vault>/.obsidian into ./obsidian/
  - setup-portable.txt (and any setup-* overlay manifests when present) from <vault>/_ into ./setup/

Removes files under ./obsidian/ and ./setup/ that no active manifest matches
(except protected per-vault files). Never writes to the vault.

Options:
  --dry-run           Print what would change without modifying the repo.
  --include-settings  Also pull _/settings/** into ./setup/settings/ (skipped by
                      default so per-vault settings do not overwrite the seed).
  -h, --help          Show this help message.

Per-vault keep list:
  Patterns in <vault>/_/.obsidian-config-keep (and untracked git config
  obsidian.keep) are never pulled from the vault and never pruned from ./setup/.

Vault path resolution order:
  1. Positional <vault-path> argument
  2. OBSIDIAN_VAULT environment variable
  3. git config obsidian.vault
EOF
}

DRY_RUN=0
INCLUDE_SETTINGS=0
VAULT_ARG=""

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run)
      DRY_RUN=1
      ;;
    --include-settings)
      INCLUDE_SETTINGS=1
      ;;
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

exec python3 - "$SCRIPT_DIR" "$VAULT" "$DRY_RUN" "$INCLUDE_SETTINGS" <<'PY'
import os
import sys

repo_dir = os.path.realpath(sys.argv[1])
sys.path.insert(0, os.path.join(repo_dir, "lib"))
from manifest import (  # noqa: E402
    discover_manifests,
    ensure_safe_dst,
    is_executable,
    load_keep_list,
    match_manifests,
    matches_pattern,
    norm_rel,
    strip_base_card_orders,
)

vault_dir = os.path.realpath(sys.argv[2])
dry_run = sys.argv[3] == "1"
include_settings = sys.argv[4] == "1"

mode_prefix = "would " if dry_run else ""


def sync_file(src, dst, root_dir, label, transform=None):
    """Return 'new', 'changed', or 'unchanged'."""
    ensure_safe_dst(dst, root_dir, label, prog="pull.sh")
    with open(src, "rb") as fh:
        data = fh.read()
    if transform is not None:
        try:
            data = transform(data.decode("utf-8")).encode("utf-8")
        except UnicodeDecodeError:
            pass
    src_exec = is_executable(src)
    if os.path.isfile(dst):
        with open(dst, "rb") as fh:
            same_data = fh.read() == data
        same_mode = is_executable(dst) == src_exec
        if same_data and same_mode:
            return "unchanged"
        if not dry_run:
            with open(dst, "wb") as fh:
                fh.write(data)
            os.chmod(dst, 0o755 if src_exec else 0o644)
        return "changed"
    if not dry_run:
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        with open(dst, "wb") as fh:
            fh.write(data)
        os.chmod(dst, 0o755 if src_exec else 0o644)
    return "new"


# 1) Sync .obsidian/ -> ./obsidian/
obs_src = os.path.join(vault_dir, ".obsidian")
obs_dst = os.path.join(repo_dir, "obsidian")
if not os.path.isdir(obs_src):
    print(f"pull.sh: .obsidian directory not found at: {obs_src}", file=sys.stderr)
    sys.exit(1)

obs_manifests = discover_manifests(repo_dir, "obsidian")
if not obs_manifests:
    print(f"pull.sh: missing manifest file: {os.path.join(repo_dir, 'portable.txt')}", file=sys.stderr)
    sys.exit(1)

obs_matched = match_manifests(
    obs_src, obs_manifests, label=".obsidian", prog="pull.sh", strict=True, require_exists=True
)

if not dry_run:
    os.makedirs(obs_dst, exist_ok=True)

obs_new = 0
obs_changed = 0
obs_unchanged = 0
overlay_obs_dst = os.path.join(repo_dir, "overlay", "obsidian")
for rel in sorted(obs_matched):
    ov_target = os.path.join(overlay_obs_dst, rel)
    if os.path.isfile(ov_target):
        dst_file, dst_base, dst_label = ov_target, overlay_obs_dst, "overlay/obsidian"
    else:
        dst_file, dst_base, dst_label = os.path.join(obs_dst, rel), obs_dst, "obsidian"
    status = sync_file(os.path.join(obs_src, rel), dst_file, dst_base, dst_label)
    if status == "new":
        obs_new += 1
        tag = "would add" if dry_run else "new"
        print(f"  [{tag}] .obsidian/{rel}")
    elif status == "changed":
        obs_changed += 1
        tag = "would update" if dry_run else "changed"
        print(f"  [{tag}] .obsidian/{rel}")
    else:
        obs_unchanged += 1

obs_removed = 0
if os.path.isdir(obs_dst):
    for root, dirs, files in os.walk(obs_dst, topdown=False):
        for name in sorted(files):
            full = os.path.join(root, name)
            rel = norm_rel(os.path.relpath(full, obs_dst))
            if rel not in obs_matched:
                obs_removed += 1
                ensure_safe_dst(full, obs_dst, "obsidian", prog="pull.sh")
                print(f"  [{mode_prefix}remove]  .obsidian/{rel}")
                if not dry_run:
                    os.remove(full)
        if not dry_run and root != obs_dst and not os.listdir(root):
            ensure_safe_dst(root, obs_dst, "obsidian", prog="pull.sh")
            os.rmdir(root)

obs_lists = ", ".join(os.path.basename(m) for m in obs_manifests)
prefix = "[DRY-RUN] " if dry_run else ""
print(
    f"{prefix}pull.sh (.obsidian): {len(obs_matched)} matched ({obs_lists}): "
    f"{obs_new} new, {obs_changed} changed, {obs_unchanged} unchanged, {obs_removed} removed."
)

# 2) Sync _/ -> ./setup/ (when setup manifests exist in this checkout)
setup_manifests = discover_manifests(repo_dir, "setup")

if not setup_manifests:
    sys.exit(0)

setup_src = os.path.join(vault_dir, "_")
setup_dst = os.path.join(repo_dir, "setup")
if not os.path.isdir(setup_src):
    print(f"pull.sh: setup folder not found at: {setup_src} (skipping setup sync)", file=sys.stderr)
    sys.exit(0)

setup_matched = match_manifests(
    setup_src, setup_manifests, label="_", prog="pull.sh", strict=True, require_exists=True
)
keep_patterns = load_keep_list(vault_dir, repo_dir)

if not dry_run:
    os.makedirs(setup_dst, exist_ok=True)

s_new = 0
s_changed = 0
s_unchanged = 0
s_kept = 0
s_skipped = 0
protected = set()

overlay_setup_dst = os.path.join(repo_dir, "overlay", "setup")
for rel in sorted(setup_matched):
    if any(matches_pattern(rel, kp) for kp in keep_patterns):
        s_skipped += 1
        protected.add(rel)
        print(f"  [skip]    _/{rel} (keep list)")
        continue
    if matches_pattern(rel, "settings/**") and not include_settings:
        s_kept += 1
        protected.add(rel)
        print(f"  [kept]    _/{rel} (per-vault settings; pass --include-settings to pull)")
        continue
    ov_target = os.path.join(overlay_setup_dst, rel)
    if os.path.isfile(ov_target):
        dst_file, dst_base, dst_label = ov_target, overlay_setup_dst, "overlay/setup"
    else:
        dst_file, dst_base, dst_label = os.path.join(setup_dst, rel), setup_dst, "setup"
    xform = strip_base_card_orders if rel.endswith(".base") else None
    status = sync_file(os.path.join(setup_src, rel), dst_file, dst_base, dst_label, transform=xform)
    if status == "new":
        s_new += 1
        tag = "would add" if dry_run else "new"
        print(f"  [{tag}] _/{rel}")
    elif status == "changed":
        s_changed += 1
        tag = "would update" if dry_run else "changed"
        print(f"  [{tag}] _/{rel}")
    else:
        s_unchanged += 1

s_removed = 0
if os.path.isdir(setup_dst):
    for root, dirs, files in os.walk(setup_dst, topdown=False):
        for name in sorted(files):
            full = os.path.join(root, name)
            rel = norm_rel(os.path.relpath(full, setup_dst))
            if rel in setup_matched or rel in protected:
                continue
            if matches_pattern(rel, "settings/**") and not include_settings:
                continue
            if any(matches_pattern(rel, kp) for kp in keep_patterns):
                continue
            s_removed += 1
            ensure_safe_dst(full, setup_dst, "setup", prog="pull.sh")
            print(f"  [{mode_prefix}remove]  _/{rel}")
            if not dry_run:
                os.remove(full)
        if not dry_run and root != setup_dst and not os.listdir(root):
            ensure_safe_dst(root, setup_dst, "setup", prog="pull.sh")
            os.rmdir(root)

setup_lists = ", ".join(os.path.basename(m) for m in setup_manifests)
print(
    f"{prefix}pull.sh (setup): {len(setup_matched)} matched ({setup_lists}): "
    f"{s_new} new, {s_changed} changed, {s_unchanged} unchanged, "
    f"{s_kept} kept (per-vault), {s_skipped} skipped (keep list), {s_removed} removed."
)
PY
