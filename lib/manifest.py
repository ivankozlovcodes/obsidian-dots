"""Shared manifest, glob, keep-list, and path-safety helpers for pull.sh and apply.sh."""

import fnmatch
from functools import lru_cache
import glob
import os
import stat
import subprocess
import sys

NON_MANIFEST_TXT = frozenset({"portable.txt", "requirements.txt", "LICENSE.txt"})


def norm_rel(p):
    p = p.replace("\\", "/")
    while p.startswith("./"):
        p = p[2:]
    return p.lstrip("/")


def strip_setup_prefix(pat):
    pat = norm_rel(pat.strip())
    if pat.startswith("_/"):
        pat = pat[2:]
    return pat


def _match_segments(rel_parts, pat_parts):
    @lru_cache(maxsize=None)
    def dp(ri, pi):
        if pi == len(pat_parts):
            return ri == len(rel_parts)
        if pat_parts[pi] == "**":
            if dp(ri, pi + 1):
                return True
            if ri < len(rel_parts) and dp(ri + 1, pi):
                return True
            return False
        if ri == len(rel_parts):
            return False
        if fnmatch.fnmatchcase(rel_parts[ri], pat_parts[pi]):
            return dp(ri + 1, pi + 1)
        return False

    return dp(0, 0)


def matches_pattern(rel, pat):
    rel = norm_rel(rel)
    pat = strip_setup_prefix(pat)
    if not pat:
        return False
    if pat.endswith("/"):
        base = pat.rstrip("/")
        return rel == base or rel.startswith(base + "/")
    rel_parts = tuple(rel.split("/"))
    pat_parts = tuple(p for p in pat.split("/") if p)
    return _match_segments(rel_parts, pat_parts)


def ensure_safe_dst(dst, root_dir, label, prog="apply.sh"):
    if os.path.islink(dst):
        print(f"{prog}: refusing to overwrite symlink in {label}: {dst}", file=sys.stderr)
        sys.exit(1)
    rel = os.path.relpath(dst, root_dir)
    if rel == ".." or rel.startswith(".." + os.sep) or os.path.isabs(rel):
        print(f"{prog}: refusing path outside {label}: {dst}", file=sys.stderr)
        sys.exit(1)
    if not os.path.exists(root_dir):
        return
    root_real = os.path.realpath(root_dir)
    parts = rel.replace("\\", "/").split("/")
    cur = root_dir
    for part in parts[:-1]:
        cur = os.path.join(cur, part)
        if os.path.islink(cur):
            print(f"{prog}: refusing to traverse symlink directory in {label}: {cur}", file=sys.stderr)
            sys.exit(1)
        if not os.path.exists(cur):
            break
    parent = os.path.dirname(dst)
    if os.path.exists(parent):
        parent_real = os.path.realpath(parent)
        if os.path.commonpath([root_real, parent_real]) != root_real:
            print(f"{prog}: refusing path escaping {label} via symlink: {dst}", file=sys.stderr)
            sys.exit(1)


def discover_manifests(repo_dir, kind):
    """Discover active manifest files at repo root without hardcoding overlay names.

    kind == "obsidian": portable.txt first, then any other root *.txt not starting with setup-.
    kind == "setup": setup-portable.txt first, then any other root setup-*.txt.
    """
    manifests = []
    if kind == "obsidian":
        primary = os.path.join(repo_dir, "portable.txt")
        if os.path.isfile(primary):
            manifests.append(primary)
        for name in sorted(os.listdir(repo_dir)):
            if not name.endswith(".txt") or name.startswith("setup-") or name in NON_MANIFEST_TXT:
                continue
            p = os.path.join(repo_dir, name)
            if os.path.isfile(p):
                manifests.append(p)
    elif kind == "setup":
        primary = os.path.join(repo_dir, "setup-portable.txt")
        if os.path.isfile(primary):
            manifests.append(primary)
        for name in sorted(os.listdir(repo_dir)):
            if not name.startswith("setup-") or not name.endswith(".txt") or name == "setup-portable.txt":
                continue
            p = os.path.join(repo_dir, name)
            if os.path.isfile(p):
                manifests.append(p)
    else:
        raise ValueError(f"unknown manifest kind: {kind!r}")
    return manifests


def load_manifest(paths, prog="apply.sh", require_exists=False):
    includes = []
    excludes = []
    for mf in paths:
        if not os.path.isfile(mf):
            if require_exists:
                print(f"{prog}: missing manifest file: {mf}", file=sys.stderr)
                sys.exit(1)
            continue
        with open(mf, "r", encoding="utf-8") as fh:
            for raw in fh:
                line = raw.strip()
                if not line or line.startswith("#"):
                    continue
                if line.startswith("!"):
                    excludes.append(line[1:].strip())
                else:
                    includes.append(line)
    return includes, excludes


def load_keep_list(vault_root, repo_root):
    patterns = []
    keep_file = os.path.join(vault_root, "_", ".obsidian-config-keep")
    if os.path.isfile(keep_file):
        with open(keep_file, "r", encoding="utf-8") as fh:
            for raw in fh:
                line = raw.strip()
                if not line or line.startswith("#"):
                    continue
                patterns.append(strip_setup_prefix(line))
    proc = subprocess.run(
        ["git", "-C", repo_root, "config", "--get-all", "obsidian.keep"],
        capture_output=True,
        text=True,
    )
    if proc.returncode == 0:
        for raw in proc.stdout.splitlines():
            line = raw.strip()
            if line and not line.startswith("#"):
                patterns.append(strip_setup_prefix(line))
    return patterns


def match_files(base_dir, includes, excludes, label=None, prog="apply.sh", strict=False):
    matched = set()
    base_real = os.path.realpath(base_dir)
    for pat in includes:
        full_pat = os.path.join(base_dir, pat)
        for hit in glob.glob(full_pat, recursive=True):
            if not os.path.isfile(hit):
                continue
            hit_real = os.path.realpath(hit)
            if os.path.commonpath([base_real, hit_real]) != base_real:
                if strict:
                    print(f"{prog}: refusing path outside {label}: {hit}", file=sys.stderr)
                    sys.exit(1)
                continue
            rel = norm_rel(os.path.relpath(hit, base_dir))
            if any(matches_pattern(rel, ex) for ex in excludes):
                continue
            matched.add(rel)
    return matched


def match_manifests(base_dir, manifest_paths, label=None, prog="apply.sh", strict=False, require_exists=False):
    """Evaluate each manifest's includes/excludes independently and return their union.

    Evaluating per-manifest allows an overlay manifest to explicitly include a
    path excluded from the base manifest.
    """
    matched = set()
    for mf in manifest_paths:
        inc, exc = load_manifest([mf], prog=prog, require_exists=require_exists)
        matched |= match_files(base_dir, inc, exc, label=label, prog=prog, strict=strict)
    return matched


def is_executable(path):
    return bool(os.stat(path).st_mode & (stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH))


def _line_indent(line):
    return len(line) - len(line.lstrip(" "))


def strip_base_card_orders(text):
    """Remove plugin-generated cardOrders YAML blocks from an Obsidian .base file."""
    lines = text.splitlines(keepends=True)
    out = []
    skip_indent = None
    for line in lines:
        stripped = line.strip()
        if skip_indent is not None:
            if not stripped or _line_indent(line) > skip_indent:
                continue
            skip_indent = None
        if stripped.startswith("cardOrders:"):
            rest = stripped[len("cardOrders:"):].lstrip()
            if not rest or rest.startswith("#"):
                # Block form: also skip the indented lines under it.
                skip_indent = _line_indent(line)
            continue
        out.append(line)
    return "".join(out)


def _extract_base_card_orders(text):
    """Map view name -> raw cardOrders block lines from a .base file."""
    lines = text.splitlines(keepends=True)
    result = {}
    in_views = False
    cur_view = None
    capturing = False
    cap_indent = None
    buf = []

    def _flush():
        nonlocal capturing, cap_indent, buf
        if capturing and cur_view and buf:
            result[cur_view] = list(buf)
        capturing = False
        cap_indent = None
        buf = []

    for line in lines:
        stripped = line.strip()
        indent = _line_indent(line)
        if capturing:
            if not stripped or indent > cap_indent:
                buf.append(line)
                continue
            _flush()
        if indent == 0 and stripped.startswith("views:"):
            in_views = True
            cur_view = None
            continue
        if indent == 0 and stripped and not stripped.startswith("#"):
            in_views = False
            cur_view = None
            continue
        if not in_views:
            continue
        if indent == 2 and stripped.startswith("- "):
            cur_view = None
            if stripped.startswith("- name:"):
                cur_view = stripped[len("- name:"):].strip().strip("\"'")
            continue
        if indent == 4 and stripped.startswith("name:"):
            cur_view = stripped[len("name:"):].strip().strip("\"'")
            continue
        if indent == 4 and stripped.startswith("cardOrders:"):
            capturing = True
            cap_indent = indent
            buf = [line]
    _flush()
    return result


def merge_base_card_orders(repo_text, vault_text):
    """Preserve a vault's existing cardOrders blocks when applying a .base file."""
    saved = _extract_base_card_orders(vault_text)
    if not saved:
        return repo_text
    clean = strip_base_card_orders(repo_text)
    lines = clean.splitlines(keepends=True)
    out = []
    in_views = False
    cur_view = None
    in_col_orders = False
    col_orders_indent = None
    inserted = set()

    def _insert_if_pending():
        if cur_view and cur_view in saved and cur_view not in inserted:
            if out and not out[-1].endswith("\n"):
                out[-1] += "\n"
            out.extend(saved[cur_view])
            inserted.add(cur_view)

    for line in lines:
        stripped = line.strip()
        indent = _line_indent(line)

        if in_col_orders:
            if not stripped or indent > col_orders_indent:
                out.append(line)
                continue
            in_col_orders = False
            _insert_if_pending()

        if indent == 0 and stripped.startswith("views:"):
            in_views = True
            cur_view = None
            out.append(line)
            continue
        if indent == 0 and stripped and not stripped.startswith("#"):
            if in_views:
                _insert_if_pending()
            in_views = False
            cur_view = None
            out.append(line)
            continue

        if in_views and indent == 2 and stripped.startswith("- "):
            _insert_if_pending()
            cur_view = None
            if stripped.startswith("- name:"):
                cur_view = stripped[len("- name:"):].strip().strip("\"'")
            out.append(line)
            continue

        if in_views and indent == 4 and stripped.startswith("name:"):
            cur_view = stripped[len("name:"):].strip().strip("\"'")
            out.append(line)
            continue

        if in_views and indent == 4 and stripped.startswith("columnOrders:"):
            in_col_orders = True
            col_orders_indent = indent
            out.append(line)
            continue

        out.append(line)

    if in_views:
        _insert_if_pending()
    return "".join(out)

