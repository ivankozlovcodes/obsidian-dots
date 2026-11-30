# obsidian-config

Version-controlled Obsidian vault configuration (`.obsidian/`) without tracking machine state, plugin bundles, or theme stylesheets.

## Layout

- `portable.txt` — paths relative to `.obsidian` that belong on `main` (globs and `#` comments supported).
- `obsidian/` — mirrored configuration files matching the relative layout under `.obsidian/`:
  - core JSON settings (`app.json`, `appearance.json`, `hotkeys.json`, `graph.json`, etc.)
  - CSS snippets (`snippets/*.css`)
  - plugin and theme manifests (`plugins/*/manifest.json`, `themes/*/manifest.json`)
  - portable plugin `data.json` settings
- `pull.sh` — copies matched files from a vault's `.obsidian/` into `obsidian/` and prunes unmatched files. Never modifies the vault.
- `apply.sh` — copies `obsidian/` into a target vault's `.obsidian/` and downloads community plugin assets (`main.js`, `manifest.json`, optional `styles.css`) and theme stylesheets (`theme.css`) from GitHub using the official Obsidian community registries.

Machine/UI state (workspaces, bookmarks, caches, history, backups) and downloaded plugin/theme code are intentionally excluded.

## Configuration

Both scripts resolve the vault path in this order:

1. Positional `<vault-path>` argument
2. `OBSIDIAN_VAULT` environment variable
3. Local git config key `obsidian.vault` (untracked):

```bash
git config obsidian.vault "/path/to/your/vault"
```

## Usage

### Pull settings from a vault into the repo

```bash
./pull.sh
# or override the vault path:
./pull.sh "/path/to/your/vault"
```

`pull.sh` reads `portable.txt` (and `goog.txt` when present on an overlay branch), copies every matched file into `obsidian/`, and removes any file under `obsidian/` no longer listed.

### Apply settings to a vault

```bash
# Preview changes (default when target already has .obsidian):
./apply.sh "/path/to/target-vault"

# Explicit dry run:
./apply.sh --dry-run "/path/to/target-vault"

# Apply to a fresh vault (or overwrite an existing .obsidian with --force):
./apply.sh --force "/path/to/target-vault"
```

Plugins or themes that are not listed in the official Obsidian community registries (for example, local or unlisted plugins) or whose release downloads fail are reported under **Install by hand** at the end without aborting the run.

## Branch model

This repository supports a two-branch layout for separating public, portable configuration from private environment-specific overrides:

- **`main`** tracks the public remote and contains only portable settings listed in `portable.txt`.
- **Private overlay branch** (branched from `main`, tracking a private remote) adds a second manifest file (`goog.txt`) and environment-specific plugin settings commits on top of `main`.

Keep portable changes on `main` and rebase the overlay branch onto `main` as needed. Never push the overlay branch to the public remote; a local `.git/hooks/pre-push` hook can enforce this boundary automatically.
