#!/usr/bin/env bash
# Apply ./obsidian/ and ./setup/ to a target vault and download community plugin/theme assets.
set -euo pipefail

SCRIPT_DIR="$(python3 -c 'import os, sys; print(os.path.dirname(os.path.realpath(sys.argv[1])))' "$0")"

usage() {
  cat <<'EOF'
Usage: ./apply.sh [--dry-run] [--force] [--prune] [<target-vault>]

Copies ./obsidian/ into <target-vault>/.obsidian, ./setup/ into
<target-vault>/_ (when setup manifests are present), and ./ik-widgets/ into
<target-vault>/.obsidian/plugins/ik-widgets/ (when present, preserving vault
data.json and state/), then downloads community plugin files (main.js,
manifest.json, optional styles.css) and theme CSS from the Obsidian community
registries based on each tracked manifest.json.

Per-vault protection:
  - _/settings/** is seeded when absent and never overwritten afterwards.
  - Patterns in <target-vault>/_/.obsidian-config-keep (and untracked git
    config obsidian.keep) are likewise seeded when absent and never overwritten.
  - Existing files in <target-vault>/_ not in ./setup/ are never deleted unless
    --prune is passed.

Options:
  --dry-run   Print what would change without writing anything.
  --force     Write even when <target-vault>/.obsidian or <target-vault>/_
              already exists. Without --force, an existing target switches to
              dry-run mode.
  --prune     Remove files in <target-vault>/_ that match the active setup
              manifests but are no longer in ./setup/ (never deletes
              _/settings/**, keep-list paths, or unlisted files).
  -h, --help  Show this help message.

Target vault resolution order:
  1. Positional <target-vault> argument
  2. OBSIDIAN_VAULT environment variable
  3. git config obsidian.vault
EOF
}

DRY_RUN=0
FORCE=0
PRUNE=0
VAULT_ARG=""

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run)
      DRY_RUN=1
      ;;
    --force)
      FORCE=1
      ;;
    --prune)
      PRUNE=1
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    -*)
      echo "apply.sh: unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
    *)
      if [ -n "$VAULT_ARG" ]; then
        echo "apply.sh: unexpected extra argument: $1" >&2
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
  echo "apply.sh: no target vault path specified." >&2
  echo "Pass a path, set OBSIDIAN_VAULT, or run: git config obsidian.vault \"/path/to/vault\"" >&2
  exit 1
fi

exec python3 - "$SCRIPT_DIR" "$VAULT" "$DRY_RUN" "$FORCE" "$PRUNE" <<'PY'
import concurrent.futures
import glob
import json
import os
import subprocess
import sys

PLUGINS_REGISTRY = "https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/community-plugins.json"
THEMES_REGISTRY = "https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/community-css-themes.json"

repo_dir = os.path.realpath(sys.argv[1])
sys.path.insert(0, os.path.join(repo_dir, "lib"))
from manifest import (  # noqa: E402
    discover_manifests,
    ensure_safe_dst,
    is_executable,
    load_keep_list,
    match_manifests,
    matches_pattern,
    merge_base_card_orders,
    norm_rel,
)

target_vault = os.path.abspath(sys.argv[2])
dry_run = sys.argv[3] == "1"
force = sys.argv[4] == "1"
prune = sys.argv[5] == "1"

src_root = os.path.join(repo_dir, "obsidian")
dst_root = os.path.join(target_vault, ".obsidian")
setup_src = os.path.join(repo_dir, "setup")
setup_dst = os.path.join(target_vault, "_")
overlay_obs_root = os.path.join(repo_dir, "overlay", "obsidian")
overlay_setup_root = os.path.join(repo_dir, "overlay", "setup")

if not os.path.isdir(src_root):
    print(f"apply.sh: source directory not found: {src_root}", file=sys.stderr)
    sys.exit(1)

if not dry_run and (os.path.exists(dst_root) or os.path.exists(setup_dst)) and not force:
    print(f"Target already has .obsidian or _ ({target_vault}); running in dry-run mode (pass --force to apply).")
    dry_run = True

mode_label = "DRY-RUN" if dry_run else "APPLY"
mode_prefix = "would " if dry_run else ""
print(f"[{mode_label}] Target: {target_vault}")


# 1) Copy tracked config files from ./obsidian/ into <target>/.obsidian/
created = 0
updated = 0
unchanged = 0
for root, _, files in os.walk(src_root):
    for name in sorted(files):
        src = os.path.join(root, name)
        rel = norm_rel(os.path.relpath(src, src_root))
        ov = os.path.join(overlay_obs_root, rel)
        effective_src = ov if os.path.isfile(ov) else src
        dst = os.path.join(dst_root, rel)
        ensure_safe_dst(dst, dst_root, ".obsidian")
        with open(effective_src, "rb") as fh:
            data = fh.read()
        if os.path.isfile(dst):
            with open(dst, "rb") as fh:
                if fh.read() == data:
                    unchanged += 1
                    continue
            updated += 1
            print(f"  [{mode_prefix}update]  .obsidian/{rel}")
            if not dry_run:
                with open(dst, "wb") as fh:
                    fh.write(data)
        else:
            created += 1
            print(f"  [{mode_prefix}create]  .obsidian/{rel}")
            if not dry_run:
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                with open(dst, "wb") as fh:
                    fh.write(data)

print(f"Config files (.obsidian): {created} created, {updated} updated, {unchanged} unchanged.")

# 1b) Install repo-local ./ik-widgets/ plugin into <target>/.obsidian/plugins/ik-widgets/
ik_widgets_src = os.path.join(repo_dir, "ik-widgets")
ik_widgets_dst = os.path.join(dst_root, "plugins", "ik-widgets")
if os.path.isdir(ik_widgets_src):
    ik_created = 0
    ik_updated = 0
    ik_unchanged = 0
    ik_removed = 0
    ik_active = set()

    def _is_ik_protected(rel_path):
        return rel_path == "data.json" or rel_path == "state" or rel_path.startswith("state/")

    for root, dirs, files in os.walk(ik_widgets_src):
        dirs[:] = sorted(d for d in dirs if d not in ("__pycache__", "state", ".git"))
        for name in sorted(files):
            if name == ".DS_Store" or name.endswith(".pyc"):
                continue
            src = os.path.join(root, name)
            rel = norm_rel(os.path.relpath(src, ik_widgets_src))
            if _is_ik_protected(rel):
                continue
            ik_active.add(rel)
            dst = os.path.join(ik_widgets_dst, rel)
            ensure_safe_dst(dst, dst_root, ".obsidian")
            with open(src, "rb") as fh:
                data = fh.read()
            src_exec = is_executable(src)
            if os.path.isfile(dst):
                with open(dst, "rb") as fh:
                    same_data = fh.read() == data
                same_mode = is_executable(dst) == src_exec
                if same_data and same_mode:
                    ik_unchanged += 1
                    continue
                ik_updated += 1
                print(f"  [{mode_prefix}update]  .obsidian/plugins/ik-widgets/{rel}")
                if not dry_run:
                    with open(dst, "wb") as fh:
                        fh.write(data)
                    os.chmod(dst, 0o755 if src_exec else 0o644)
            else:
                ik_created += 1
                print(f"  [{mode_prefix}create]  .obsidian/plugins/ik-widgets/{rel}")
                if not dry_run:
                    os.makedirs(os.path.dirname(dst), exist_ok=True)
                    with open(dst, "wb") as fh:
                        fh.write(data)
                    os.chmod(dst, 0o755 if src_exec else 0o644)

    if os.path.isdir(ik_widgets_dst):
        for root, dirs, files in os.walk(ik_widgets_dst, topdown=False):
            rel_dir = norm_rel(os.path.relpath(root, ik_widgets_dst))
            if rel_dir != "." and _is_ik_protected(rel_dir):
                continue
            for name in sorted(files):
                full = os.path.join(root, name)
                rel = norm_rel(os.path.relpath(full, ik_widgets_dst))
                if _is_ik_protected(rel) or rel in ik_active:
                    continue
                ensure_safe_dst(full, dst_root, ".obsidian")
                ik_removed += 1
                print(f"  [{mode_prefix}remove]  .obsidian/plugins/ik-widgets/{rel}")
                if not dry_run:
                    os.remove(full)
            if not dry_run and root != ik_widgets_dst and not os.listdir(root):
                ensure_safe_dst(root, dst_root, ".obsidian")
                os.rmdir(root)

    print(
        f"Plugin (ik-widgets): {ik_created} created, {ik_updated} updated, "
        f"{ik_unchanged} unchanged, {ik_removed} removed."
    )

# 2) Copy tracked setup files from ./setup/ into <target>/_/ (when manifests exist)
setup_manifests = discover_manifests(repo_dir, "setup")

if setup_manifests and os.path.isdir(setup_src):
    active_setup = match_manifests(setup_src, setup_manifests)
    keep_patterns = load_keep_list(target_vault, repo_dir)

    s_created = 0
    s_updated = 0
    s_unchanged = 0
    s_kept = 0
    s_removed = 0

    for rel in sorted(active_setup):
        src = os.path.join(setup_src, rel)
        ov = os.path.join(overlay_setup_root, rel)
        effective_src = ov if os.path.isfile(ov) else src
        dst = os.path.join(setup_dst, rel)
        is_settings = matches_pattern(rel, "settings/**")
        is_kept = any(matches_pattern(rel, kp) for kp in keep_patterns)
        ensure_safe_dst(dst, setup_dst, "_")
        with open(effective_src, "rb") as fh:
            data = fh.read()
        src_exec = is_executable(effective_src)

        if os.path.isfile(dst):
            with open(dst, "rb") as fh:
                dst_data = fh.read()
            if rel.endswith(".base"):
                try:
                    merged = merge_base_card_orders(
                        data.decode("utf-8"), dst_data.decode("utf-8")
                    )
                    data = merged.encode("utf-8")
                except UnicodeDecodeError:
                    pass
            same_data = dst_data == data
            if is_settings:
                if same_data:
                    s_unchanged += 1
                else:
                    s_kept += 1
                    print(f"  [kept]    _/{rel} (per-vault settings)")
                continue
            if is_kept:
                if same_data:
                    s_unchanged += 1
                else:
                    s_kept += 1
                    print(f"  [kept]    _/{rel} (keep list)")
                continue
            same_mode = is_executable(dst) == src_exec
            if same_data and same_mode:
                s_unchanged += 1
                continue
            s_updated += 1
            print(f"  [{mode_prefix}update]  _/{rel}")
            if not dry_run:
                with open(dst, "wb") as fh:
                    fh.write(data)
                os.chmod(dst, 0o755 if src_exec else 0o644)
        else:
            s_created += 1
            tag = " (per-vault seed)" if is_settings else (" (keep list seed)" if is_kept else "")
            print(f"  [{mode_prefix}create]  _/{rel}{tag}")
            if not dry_run:
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                with open(dst, "wb") as fh:
                    fh.write(data)
                os.chmod(dst, 0o755 if src_exec else 0o644)

    if prune and os.path.isdir(setup_dst):
        target_matched = match_manifests(setup_dst, setup_manifests)
        for rel in sorted(target_matched):
            if rel in active_setup:
                continue
            if matches_pattern(rel, "settings/**"):
                continue
            if any(matches_pattern(rel, kp) for kp in keep_patterns):
                continue
            s_removed += 1
            dst_rm = os.path.join(setup_dst, rel)
            ensure_safe_dst(dst_rm, setup_dst, "_")
            print(f"  [{mode_prefix}remove]  _/{rel}")
            if not dry_run:
                os.remove(dst_rm)
        if not dry_run:
            for root, dirs, files in os.walk(setup_dst, topdown=False):
                if root != setup_dst and not os.listdir(root):
                    ensure_safe_dst(root, setup_dst, "_")
                    os.rmdir(root)

    setup_lists = ", ".join(os.path.basename(m) for m in setup_manifests)
    print(
        f"Setup files (_/, {setup_lists}): {s_created} created, {s_updated} updated, "
        f"{s_unchanged} unchanged, {s_kept} kept, {s_removed} removed."
    )


def curl_get(url):
    """Return (http_status: int, body: bytes, err: str)."""
    marker = b"\n__HTTP_CODE__:"
    proc = subprocess.run(
        [
            "curl",
            "-sSL",
            "--connect-timeout", "15",
            "--max-time", "60",
            "-w", "\n__HTTP_CODE__:%{http_code}",
            url,
        ],
        capture_output=True,
    )
    if proc.returncode != 0:
        return 0, b"", proc.stderr.decode("utf-8", errors="replace").strip() or f"curl exit {proc.returncode}"
    out = proc.stdout
    idx = out.rfind(marker)
    if idx == -1:
        return 0, b"", "unexpected curl output"
    body = out[:idx]
    code_str = out[idx + len(marker):].decode("ascii", errors="replace").strip()
    try:
        code = int(code_str)
    except ValueError:
        return 0, b"", f"invalid status {code_str!r}"
    return code, body, ""


def fetch_json(url):
    code, body, err = curl_get(url)
    if code != 200:
        return None, err or f"HTTP {code}"
    try:
        return json.loads(body.decode("utf-8")), ""
    except Exception as exc:
        return None, str(exc)


# 3) Fetch community registries
plugin_registry = {}
theme_registry = {}
theme_registry_lower = {}

p_data, p_err = fetch_json(PLUGINS_REGISTRY)
if p_data is None:
    print(f"Warning: could not fetch community-plugins.json ({p_err})", file=sys.stderr)
else:
    for entry in p_data:
        pid = entry.get("id")
        repo = entry.get("repo")
        if pid and repo:
            plugin_registry[pid] = repo

t_data, t_err = fetch_json(THEMES_REGISTRY)
if t_data is None:
    print(f"Warning: could not fetch community-css-themes.json ({t_err})", file=sys.stderr)
else:
    for entry in t_data:
        name = entry.get("name")
        repo = entry.get("repo")
        if name and repo:
            theme_registry[name] = entry
            theme_registry_lower[name.lower()] = entry


# 4) Collect plugins and themes from tracked manifests
plugin_manifests = sorted(
    p
    for p in glob.glob(os.path.join(src_root, "plugins", "*", "manifest.json"))
    if not (os.path.isdir(ik_widgets_src) and os.path.basename(os.path.dirname(p)) == "ik-widgets")
)
theme_manifests = sorted(glob.glob(os.path.join(src_root, "themes", "*", "manifest.json")))

install_by_hand = []


def process_plugin(mpath):
    folder = os.path.basename(os.path.dirname(mpath))
    try:
        with open(mpath, "r", encoding="utf-8") as fh:
            m = json.load(fh)
    except Exception as exc:
        return ("fail", folder, "", f"invalid manifest.json ({exc})")

    pid = m.get("id") or folder
    version = str(m.get("version") or "").strip()
    repo = plugin_registry.get(pid)
    if not repo:
        return ("hand", pid, version, "not found in community-plugins.json")
    if not version:
        return ("hand", pid, version, f"missing version in manifest.json (repo {repo})")

    if dry_run:
        return ("dry", pid, version, f"would download from {repo}@{version}")

    # Try exact version tag first (Obsidian convention), then v<version>.
    tags = [version] if version.startswith("v") else [version, f"v{version}"]
    main_js = None
    used_tag = None
    last_err = ""
    for tag in tags:
        url = f"https://github.com/{repo}/releases/download/{tag}/main.js"
        code, body, err = curl_get(url)
        if code == 200:
            main_js = body
            used_tag = tag
            break
        last_err = err or f"HTTP {code}"
        if code != 404:
            break

    if main_js is None:
        return ("hand", pid, version, f"main.js download failed for {repo}@{version} ({last_err})")

    # Download manifest.json from the same release tag.
    m_url = f"https://github.com/{repo}/releases/download/{used_tag}/manifest.json"
    m_code, m_body, m_err = curl_get(m_url)
    if m_code != 200:
        return ("hand", pid, version, f"manifest.json download failed for {repo}@{used_tag} ({m_err or f'HTTP {m_code}'})")

    # Download optional styles.css (404 is normal when a plugin has no stylesheet).
    s_url = f"https://github.com/{repo}/releases/download/{used_tag}/styles.css"
    s_code, s_body, s_err = curl_get(s_url)
    styles_css = None
    if s_code == 200:
        styles_css = s_body
    elif s_code != 404:
        return ("hand", pid, version, f"styles.css download failed for {repo}@{used_tag} ({s_err or f'HTTP {s_code}'})")

    pdir = os.path.join(dst_root, "plugins", folder)
    main_dst = os.path.join(pdir, "main.js")
    man_dst = os.path.join(pdir, "manifest.json")
    ensure_safe_dst(main_dst, dst_root, ".obsidian")
    ensure_safe_dst(man_dst, dst_root, ".obsidian")
    if styles_css is not None:
        ensure_safe_dst(os.path.join(pdir, "styles.css"), dst_root, ".obsidian")
    os.makedirs(pdir, exist_ok=True)
    with open(main_dst, "wb") as fh:
        fh.write(main_js)
    with open(man_dst, "wb") as fh:
        fh.write(m_body)
    if styles_css is not None:
        with open(os.path.join(pdir, "styles.css"), "wb") as fh:
            fh.write(styles_css)

    extra = " + styles.css" if styles_css is not None else ""
    return ("ok", pid, version, f"{repo}@{used_tag} (main.js, manifest.json{extra})")


def process_theme(mpath):
    folder = os.path.basename(os.path.dirname(mpath))
    try:
        with open(mpath, "r", encoding="utf-8") as fh:
            m = json.load(fh)
    except Exception as exc:
        return ("hand", folder, "", f"invalid manifest.json ({exc})")

    name = m.get("name") or folder
    version = str(m.get("version") or "").strip()
    entry = (
        theme_registry.get(name)
        or theme_registry.get(folder)
        or theme_registry_lower.get(name.lower())
        or theme_registry_lower.get(folder.lower())
    )
    if not entry:
        return ("hand", name, version, "not found in community-css-themes.json")

    repo = entry["repo"]
    branch = entry.get("branch") or "HEAD"

    if dry_run:
        return ("dry", name, version, f"would download from {repo} ({version or branch})")

    # Try GitHub release (<version>, v<version>), then raw theme.css, then legacy raw obsidian.css.
    candidates = []
    if version:
        rel_tags = [version] if version.startswith("v") else [version, f"v{version}"]
        for tag in rel_tags:
            candidates.append((
                f"release {tag}",
                f"https://github.com/{repo}/releases/download/{tag}/theme.css",
                f"https://github.com/{repo}/releases/download/{tag}/manifest.json",
            ))
    candidates.append((
        f"raw {branch}/theme.css",
        f"https://raw.githubusercontent.com/{repo}/{branch}/theme.css",
        f"https://raw.githubusercontent.com/{repo}/{branch}/manifest.json",
    ))
    candidates.append((
        f"raw {branch}/obsidian.css",
        f"https://raw.githubusercontent.com/{repo}/{branch}/obsidian.css",
        f"https://raw.githubusercontent.com/{repo}/{branch}/manifest.json",
    ))

    css_body = None
    manifest_body = None
    used_source = None
    last_err = ""
    for label, css_url, man_url in candidates:
        code, body, err = curl_get(css_url)
        if code == 200:
            css_body = body
            used_source = label
            mc, mb, _ = curl_get(man_url)
            if mc == 200:
                manifest_body = mb
            break
        last_err = err or f"HTTP {code}"

    if css_body is None:
        return ("hand", name, version, f"theme CSS download failed for {repo} ({last_err})")

    tdir = os.path.join(dst_root, "themes", folder)
    css_dst = os.path.join(tdir, "theme.css")
    ensure_safe_dst(css_dst, dst_root, ".obsidian")
    if manifest_body is not None:
        ensure_safe_dst(os.path.join(tdir, "manifest.json"), dst_root, ".obsidian")
    os.makedirs(tdir, exist_ok=True)
    with open(css_dst, "wb") as fh:
        fh.write(css_body)
    if manifest_body is not None:
        with open(os.path.join(tdir, "manifest.json"), "wb") as fh:
            fh.write(manifest_body)

    return ("ok", name, version, f"{repo} ({used_source})")


with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
    plugin_results = list(pool.map(process_plugin, plugin_manifests))
    theme_results = list(pool.map(process_theme, theme_manifests))

plugins_ok = 0
print(f"\nPlugins ({len(plugin_manifests)} tracked):")
for status, pid, ver, msg in plugin_results:
    ver_s = f"@{ver}" if ver else ""
    if status == "ok":
        plugins_ok += 1
        print(f"  [ok]   {pid}{ver_s} <- {msg}")
    elif status == "dry":
        plugins_ok += 1
        print(f"  [plan] {pid}{ver_s}: {msg}")
    else:
        print(f"  [hand] {pid}{ver_s}: {msg}")
        install_by_hand.append(("plugin", pid, ver, msg))

themes_ok = 0
print(f"\nThemes ({len(theme_manifests)} tracked):")
for status, name, ver, msg in theme_results:
    ver_s = f"@{ver}" if ver else ""
    if status == "ok":
        themes_ok += 1
        print(f"  [ok]   {name}{ver_s} <- {msg}")
    elif status == "dry":
        themes_ok += 1
        print(f"  [plan] {name}{ver_s}: {msg}")
    else:
        print(f"  [hand] {name}{ver_s}: {msg}")
        install_by_hand.append(("theme", name, ver, msg))

verb = "planned" if dry_run else "fetched"
print(f"\nSummary: plugins {verb}: {plugins_ok}/{len(plugin_manifests)}, themes {verb}: {themes_ok}/{len(theme_manifests)}")

if install_by_hand:
    print("\nInstall by hand:")
    for kind, item_id, ver, reason in install_by_hand:
        ver_s = f" ({ver})" if ver else ""
        print(f"  - [{kind}] {item_id}{ver_s}: {reason}")
else:
    print("\nInstall by hand: none")
PY
