# ik/widgets — `herdr` extension

Public extension loaded automatically by `ik-widgets/main.js` from `extensions/herdr/index.js`.

## What it provides

- **Agent sessions & launcher (`W.agents`)**: integrates with `hc` and `Herdr.app` for live session listing, terminal inspection, pane focusing, and launching vault notes in Herdr tabs via a configured launcher script (for example `_/scripts/open-in-herdr.js`).
- **Widget**: `notification-center` (`widgets/notification-center.js`), combining waiting agent sessions (when enabled), blocked or review-pending tasks, due todos, and unread agent comment replies.
- **Settings section ("Agent sessions")**: enable switch, launcher script picker, optional `agentName` filter, `agentLabel` text, `promptPrefix`, `model` default, and `models` override choices, local `agentCommand` argv (with `{prompt}` and optional `{model}`), optional `agentBinaries` lookup paths, and per-machine `machines` argv maps. Migrates legacy `workTools.enabled` and `workTools.launcherScript` once automatically when `agents` is absent.
