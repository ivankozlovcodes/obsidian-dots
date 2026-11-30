#!/usr/bin/env bash
# Apply ./obsidian/ settings to a target vault and download community plugin/theme assets.
set -euo pipefail

SCRIPT_DIR="$(python3 -c 'import os, sys; print(os.path.dirname(os.path.realpath(sys.argv[1])))' "$0")"

usage() {
  cat <<'EOF'
Usage: ./apply.sh [--dry-run] [--force] [<target-vault>]

Copies ./obsidian/ into <target-vault>/.obsidian, then downloads plugin files
(main.js, manifest.json, and optional styles.css) and theme CSS from the
Obsidian community registries based on each tracked manifest.json.

Options:
  --dry-run   Print what would change without writing anything.
  --force     Write even when <target-vault>/.obsidian already exists.
              Without --force, an existing .obsidian switches to dry-run mode.
  -h, --help  Show this help message.

Target vault resolution order:
  1. Positional <target-vault> argument
  2. OBSIDIAN_VAULT environment variable
  3. git config obsidian.vault
EOF
}

DRY_RUN=0
FORCE=0
VAULT_ARG=""

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run)
      DRY_RUN=1
      ;;
    --force)
      FORCE=1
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

exec python3 - "$SCRIPT_DIR" "$VAULT" "$DRY_RUN" "$FORCE" <<'PY'
import concurrent.futures
import glob
import json
import os
import subprocess
import sys

PLUGINS_REGISTRY = "https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/community-plugins.json"
THEMES_REGISTRY = "https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/community-css-themes.json"

repo_dir = os.path.realpath(sys.argv[1])
target_vault = os.path.abspath(sys.argv[2])
dry_run = sys.argv[3] == "1"
force = sys.argv[4] == "1"

src_root = os.path.join(repo_dir, "obsidian")
dst_root = os.path.join(target_vault, ".obsidian")

if not os.path.isdir(src_root):
    print(f"apply.sh: source directory not found: {src_root}", file=sys.stderr)
    sys.exit(1)

if not dry_run and os.path.exists(dst_root) and not force:
    print(f"Target already has .obsidian ({dst_root}); running in dry-run mode (pass --force to apply).")
    dry_run = True

mode_label = "DRY-RUN" if dry_run else "APPLY"
print(f"[{mode_label}] Target: {dst_root}")

# 1) Copy tracked config files from ./obsidian/ into <target>/.obsidian/
created = 0
updated = 0
unchanged = 0
for root, _, files in os.walk(src_root):
    for name in sorted(files):
        src = os.path.join(root, name)
        rel = os.path.relpath(src, src_root)
        dst = os.path.join(dst_root, rel)
        with open(src, "rb") as fh:
            data = fh.read()
        if os.path.isfile(dst):
            with open(dst, "rb") as fh:
                if fh.read() == data:
                    unchanged += 1
                    continue
            updated += 1
            if dry_run:
                print(f"  [would update] {rel}")
            else:
                with open(dst, "wb") as fh:
                    fh.write(data)
        else:
            created += 1
            if dry_run:
                print(f"  [would create] {rel}")
            else:
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                with open(dst, "wb") as fh:
                    fh.write(data)

print(f"Config files: {created} created, {updated} updated, {unchanged} unchanged.")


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


# 2) Fetch community registries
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


# 3) Collect plugins and themes from tracked manifests
plugin_manifests = sorted(glob.glob(os.path.join(src_root, "plugins", "*", "manifest.json")))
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
    os.makedirs(pdir, exist_ok=True)
    with open(os.path.join(pdir, "main.js"), "wb") as fh:
        fh.write(main_js)
    with open(os.path.join(pdir, "manifest.json"), "wb") as fh:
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
    os.makedirs(tdir, exist_ok=True)
    with open(os.path.join(tdir, "theme.css"), "wb") as fh:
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
