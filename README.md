# obsidian-config

Version-controlled Obsidian vault configuration (`.obsidian/`), setup folder (`_/`), and the repo-local `ik-widgets` plugin (`ik-widgets/`) for syncing between vaults in both directions without tracking machine state, plugin bundles, attachments, or vault notes.

## Layout

- `portable.txt` — `.obsidian/` paths that belong on `main` (globs, `#` comments, and `!` exclusions).
- `obsidian/` — mirrored `.obsidian/` files: core JSON settings, CSS snippets, community plugin/theme `manifest.json` files, and portable plugin `data.json` settings.
- `setup-portable.txt` — `_/` paths (relative to `_/`) for portable setup: bases, dashboard embed snippets, graph presets, task queries, portable templates, `Vault health.md`, and per-vault settings seeds.
- `setup/` — mirrored `_/` files matching the active setup manifests.
- `ik-widgets/` — repo-local Obsidian plugin (plain JS, no build step). Installed directly into `<vault>/.obsidian/plugins/ik-widgets/` by `apply.sh` (including public extensions such as `extensions/herdr/` and any work-only extensions on a private overlay branch).
- `lib/manifest.py` — shared manifest, glob, keep-list, `.base` `cardOrders`, and destination-safety helpers used by `pull.sh` and `apply.sh`.
- `pull.sh` — copies matched files from `<vault>/.obsidian/` into `obsidian/` and `<vault>/_/` into `setup/` (stripping plugin UI `cardOrders` blocks from `.base` files), pruning files no longer listed. Never modifies the vault.
- `apply.sh` — copies `obsidian/` into `<vault>/.obsidian/`, installs `ik-widgets/` into `<vault>/.obsidian/plugins/ik-widgets/` (preserving vault `data.json` and `state/`), copies `setup/` into `<vault>/_/` (preserving vault `cardOrders` in `.base` files), and downloads community plugin and theme assets from GitHub. Never deletes existing files under `<vault>/_/` unless `--prune` is passed.
- `check-public.sh` — scans a directory tree against a private regex denylist (with an optional path-scoped allowlist). Exits 1 on any match; prints a warning and exits 0 when the private denylist is absent (as on `main`).
- `make-public.sh` (on the private overlay branch) — builds the public `main` tree from a clean private checkout minus all paths in the private exclude list, runs `check-public.sh`, and creates a single commit on local `main` with no private history.

## Two-branch model and work-only overlay

- **`main`** tracks the public remote and carries only reviewed, portable configuration and neutral settings seeds.
- **Private overlay branch** tracks a private remote and adds work-only overlay manifests (discovered automatically by `pull.sh` and `apply.sh`), work-only files under `setup/` and `ik-widgets/extensions/`, an optional `overlay/` directory for work-specific replacements of portable files (such as `Vault health.md` and settings seeds), the private exclude list, and the leak-check denylist.
- **History rule**: private branch history never merges into or reaches `main`. Publishing to `main` always runs `make-public.sh` from a clean private checkout, which strips every path in the private exclude list into a temporary worktree of `main`, runs `check-public.sh`, and commits one snapshot commit whose only parent is the previous `main`. `make-public.sh` never pushes automatically.

## What travels, what is per vault, and what never travels

- **Travels both ways (portable)**: `obsidian/` settings and community plugin/theme manifests, `ik-widgets/` (one-way repo -> vault on `apply.sh`), `_/bases/*.base` and `HOME-Blocks.md`, `_/graph_presets/*.md`, `_/tasks/queries.md`, portable `_/templates/`, and `_/Vault health.md`.
- **Work-only overlay (private branch only)**: work-only manifests, work-only plugin settings, work-only bases/templates/scripts, `overlay/` file replacements, and `ik-widgets/extensions/` work extensions.
- **Per vault (`_/settings/**` — always protected)**: seeded once in a target vault from the repo copy when absent, never overwritten by `apply.sh` afterwards (even with `--force`), and skipped by `pull.sh` unless `--include-settings` is passed.
- **Never travels**: `.base` `cardOrders` UI state (stripped on `pull.sh`, preserved on `apply.sh`), `ik-widgets` vault `data.json` and `state/`, widget state (`state.json`), logs (`*.log`), attachments, `.DS_Store`, and `.obsidian/` machine state or community plugin binaries.

## Per-vault keep list

When a vault customizes a tracked setup file (for example a `.base` file whose folder names differ), add its path pattern to `<vault>/_/.obsidian-config-keep` (untracked by this repo):

```text
# Paths relative to _/ (a leading _/ is also accepted)
bases/Tasks.base
bases/Projects.base
Vault health.md
```

Patterns in `_/.obsidian-config-keep` follow the same rules as `_/settings/**`:
- `apply.sh` seeds the file if absent, and never overwrites or prunes it once it exists.
- `pull.sh` skips the file so local vault edits are never pulled into the repo, and never prunes the repo's copy.

Untracked local git config entries (`git config --add obsidian.keep "bases/Tasks.base"`) are also respected and merged with `_/.obsidian-config-keep`.

## Configuration

Both `pull.sh` and `apply.sh` resolve the vault path in this order:

1. Positional `<vault-path>` argument
2. `OBSIDIAN_VAULT` environment variable
3. Local git config key `obsidian.vault` (untracked):

```bash
git config obsidian.vault "/path/to/your/vault"
```

## Usage

### Pull from a vault into the repo

```bash
# Preview what would change in the repo:
./pull.sh --dry-run

# Pull .obsidian/ and _/ (skips _/settings/** and keep-list paths):
./pull.sh

# Override the vault path:
./pull.sh "/path/to/your/vault"

# Explicitly refresh the repo's _/settings/ seed from the vault:
./pull.sh --include-settings
```

### Apply from the repo into a vault

```bash
# Preview changes (default whenever target already has .obsidian or _):
./apply.sh "/path/to/target-vault"

# Explicit dry run:
./apply.sh --dry-run "/path/to/target-vault"

# Apply to a fresh vault (or update an existing vault with --force):
./apply.sh --force "/path/to/target-vault"

# Also prune manifest-matched files in <target>/_/ that were removed from ./setup/
# (never deletes _/settings/**, keep-list paths, or unlisted files):
./apply.sh --force --prune "/path/to/target-vault"
```

`apply.sh` installs `./ik-widgets/` directly into `<target>/.obsidian/plugins/ik-widgets/` without looking it up in `community-plugins.json`. Community plugins or themes not listed in the official Obsidian registries or whose release downloads fail are reported under **Install by hand** at the end without aborting the run.

### First run on a new vault

1. **Check out `main` and preview/apply**:
   ```bash
   git checkout main
   ./apply.sh --dry-run "/path/to/vault"
   ./apply.sh --force "/path/to/vault"
   ```
   This copies `.obsidian/`, installs `ik-widgets/`, downloads community plugins and themes, copies portable setup into `_/`, and seeds neutral `_/settings/*.md` files.

2. **Fill in `_/settings/`** (open in Obsidian so wikilinks resolve):
   - `_/settings/Owner.md`: set `owner handle` and `owner words`.
   - `_/settings/Kinds.md`: verify each note kind points to the right `.base` file.
   - `_/settings/Tasks and projects.md`: check `tasks base`, template links, archive/skip folders, task headings, frontmatter keys, and `priority order`.
   - `_/settings/Daily and inbox.md` and `_/settings/Wiki.md`: verify dashboard, scratchpad, and wiki paths.

3. **Open `_/Vault health.md`** in Obsidian and confirm the `health` widget reports green.

### Publishing to `main` (from the private overlay branch)

```bash
# Preview the public file list and run the leak check without committing:
./make-public.sh --dry-run

# Build the public tree, verify check-public.sh passes, and commit to local main:
./make-public.sh -m "chore(public): publish portable setup"

# Review local main, then push manually:
git push public main
```
