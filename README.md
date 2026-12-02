# Codravity

> **The bridge between Codex and Antigravity.**

[简体中文](./README.zh-CN.md) · [Latest Release](https://github.com/Satulalala/Codravity/releases/latest) · [All Releases](https://github.com/Satulalala/Codravity/releases)

**Codravity** is a local-first Windows desktop application (`Codravity.exe`) that bridges **OpenAI Codex** and **Google Antigravity**. It continuously monitors sessions and workspace activity without manual refreshing, attributes local code changes to the Agent that made them, writes structured bidirectional handoff documents (`.agent-sync/handoff.md`), warns on cross-worktree branch drift, and checks for GitHub Release updates — all locally with zero cloud upload.

---

## Download & Quick Start

### 1. Download Binary Release

Download the latest prebuilt Windows binaries (`v0.8.0`) from [GitHub Releases](https://github.com/Satulalala/Codravity/releases/latest):

| File | Description |
| :--- | :--- |
| `Codravity-0.8.0-win-x64-portable.exe` | Single-file portable Windows executable |
| `Codravity-0.8.0-win-x64.zip` | Unpacked desktop archive (`Codravity.exe`) |
| `SHA256SUMS.txt` | SHA-256 checksums for release verification |

### 2. First-Time Setup

1. Launch `Codravity.exe`.
2. Open **设置 → 账号与连接 → 一键配置 / 修复 Hooks & Skill** (or run `npm run install:integrations` from source).
   - Writes standalone `PostToolUse` & `Stop` hooks to `~/.gemini/config/hooks.json` (`codravity-tracker`).
   - Installs the Codex `agent-sync` skill to `~/.agents/skills/agent-sync/SKILL.md`.
3. Return to **工作台** and click the centered **一键同步** button or pick any session to hand off in either direction.

---

## Features & Interface

### Workbench (工作台)

A crisp, gradient-free, high-contrast 3-column layout engineered for fast cross-agent handoffs:

- **Centered Two-State 「一键同步」 & Live Sync Progress Bar**:
  - **Two-State Contrast**: Centered cleanly in the header — highlights the action block in solid matte signal red alongside live per-agent counts (`X 待同步 · AGY Y / Codex Z`) whenever workspaces need syncing, and drops the solid fill to keep only a clean red outline border once everything is synced.
  - **Fast Batch Sync & Streaming Progress**: Combines `mtimeMs + size` parse/hook caches, file-hash caching, parallel Git inspection, fast-skip of already-synced clean repos (no redundant Turn RPCs), and event-loop yielding so the UI never freezes, while showing real-time `scanning → syncing → done` progress and agent counts in a floating zero-shift progress bar.
  - **Live Monitor Pill & Workspace Filter**: Displays live background monitoring status; filter sessions by discovered project or click `+` to pin any local directory.
- **Workspace Context Header & Sync Log Modal**:
  - Shows active workspace name & Git branch, last modifying Agent (`Antigravity` / `Codex` / `双端` / `手动`), and live sync state (`已同步` / `待同步` / `待确认` / `未同步`).
  - Click **同步日志** to inspect **交接预览** (`handoff.md` preview), **同步历史** (per-direction sync history), and **变更依据** (Git fingerprint & Hook telemetry) inside a fixed-size floating modal without shifting page layout.
- **Official Brand Logos, Pending Highlights & Blue/Black Color Coding**:
  - **Left — Antigravity (Blue `#2563EB`)** & **Right — Codex (Black `#111318`)**: Official SVG brand logos in both session headers and Settings → Accounts, paired with per-column pending counts (`X 待同步`) and warm-amber row highlights (`待同步`) cleanly separated from active Blue/Black selection states.
  - Records workspace sync snapshots (`lastWorkspaceSync`) in `.agent-sync/state.json` so pending highlights clear accurately after batch sync and re-trigger immediately on new edits.
- **Dynamic Real-Time Monitoring**:
  - Polls lightweight session/workspace signatures every `3s` (configurable `3s` / `5s` / `10s`) **and** listens to OS filesystem events across active workspaces, `~/.codravity/antigravity-events.jsonl`, and `~/.gemini/antigravity/brain` so new logs and edits appear without clicking Refresh — preserving scroll position, expanded file lists, and unsaved notes.
- **Center Symmetric Sync Bridge**:
  - **Symmetric Left/Right Direction Buttons**: Places **`Antigravity 同步到 Codex →`** (Antigravity Blue) on the left and **`← Codex 同步到 Antigravity`** (Codex Black) on the right so transfer direction is clear at a glance.
  - Attributed Git change-group selector, collapsible changed-files list (3 rows by default), cross-worktree branch/file difference warning, and optional live handoff note box.
  - Quiet utility actions for one-click prompt copy (`复制提示`) and opening `handoff.md` (`打开文件`).

### Settings & Updates (设置与更新推送)

- **账号与连接 (Accounts & Connections)**: Local read-only inspection of Codex CLI sign-in status (masked email by default, plan, auth mode, model/reasoning from `~/.codex/config.toml`, CLI version, `agent-sync` Skill) and Antigravity Hook telemetry.
- **个性化与外观 (Appearance)**: Flat **浅色 / 深色 / 跟随系统 (Light / Dark / System)** themes, **舒适 / 紧凑 (Comfortable / Compact)** layout density, per-column session limit (`10` / `15` / `20` / `30`), and email masking toggle.
- **同步与工作区 (Sync & Workspaces)**:
  - Live Monitor enable toggle and detection interval selector (`3 秒` / `5 秒` / `10 秒`).
  - Toggles for auto-updating Antigravity rules (`.agents/rules/codravity-handoff.md`), SHA-256 duplicate fingerprint deduplication, and auto-copying handoff prompts after sync.
  - Pinned workspace directory management and one-click access to `~/.codravity`.
- **关于与更新推送 (About & Software Updates)**: Automatically checks GitHub Releases on launch (toggleable), triggers native Windows notifications + top-bar update pill, previews release notes in a modal, and downloads installer assets directly to your Windows `Downloads` folder.

---

## How Handoff & Loop Prevention Work

1. **Change Attribution**: Combines `git status --porcelain=v1` / worktree status with Antigravity `PostToolUse` & `Stop` hook events and Codex thread turns (`fileChange`) to determine who edited which files.
2. **Atomic Handoff Output**:
   - Writes `<workspace>/.agent-sync/handoff.md` (Why, Changed Files, Summary, Verification, Todos/Notes) and updates `<workspace>/.agent-sync/state.json`.
   - When syncing `codex-to-antigravity` with rule updates enabled, also updates `<workspace>/.agents/rules/codravity-handoff.md`.
3. **Self-Loop Prevention**: All paths under `.agent-sync/` and `.agents/rules/codravity-handoff.md` are automatically ignored by both `antigravity-hook.mjs` and Git change attribution.

---

## Recent Releases

- **v0.8.0**: Greatly accelerated **一键同步** (parse/hash caching, concurrent Git checks, clean synced repo fast-skip, and UI-non-blocking event-loop yielding) with a floating real-time progress bar; added warm-amber pending-sync workspace highlights, per-agent sync counts (`AGY` / `Codex`), and `lastWorkspaceSync` snapshot clearing; upgraded branding to **official Antigravity SVG + Blue (`#2563EB`)** and **official Codex SVG + Black (`#111318`)** with higher surface/border contrast; moved **「一键同步」** dead-center with a two-state highlight (solid red block when pending sync, clean red outline when synced).
- **v0.7.0**: Added **一键同步全部** batch sync across recent workspaces, symmetric left/right sync direction buttons (**Antigravity 同步到 Codex →** / **← Codex 同步到 Antigravity**), Antigravity & Codex product logos in session headers and Accounts view, and **实时动态监控** (filesystem watchers + configurable `3s`/`5s`/`10s` zero-jitter live refresh).
- **v0.6.0**: Redesigned minimalist zero-gradient, zero-jitter UI; added Workspace Context Header (`last modifying Agent` + `sync status`); moved preview/history/evidence into a fixed-size Sync Log card modal; added GitHub Release update checker with native notifications and direct download.
- **v0.5.0**: Renamed project to **Codravity** ("The bridge between Codex and Antigravity"), replaced the legacy plugin with standalone `~/.gemini/config/hooks.json` + `~/.agents/skills/agent-sync`, introduced the Workbench + Settings Electron desktop app, and added automated Windows Release packaging.

---

## Build & Run from Source

Requires **Windows**, **Node.js >= 22**, **Git**, and local **Codex CLI** (zero external runtime dependencies at root):

```powershell
# Run unit tests
npm test

# Install standalone Antigravity hooks & Codex agent-sync skill
npm run install:integrations

# Launch Electron desktop app in development
npm run desktop

# Install desktop packaging dependencies & build Windows executables
npm --prefix desktop install
npm run build:exe

# Build full Release bundle (.exe + .zip + SHA256SUMS.txt)
npm run build:release
```

---

## Local Paths & Privacy

- **Codravity Data Directory**: `~/.codravity` (override via `CODRAVITY_DATA_DIR`)
  - `settings.json` — theme, density, live monitor, sync, and update preferences
  - `antigravity-events.jsonl` — local hook telemetry written by standalone hooks
  - `console-projects.json` — manually pinned workspaces
- **Antigravity Global Hook**: `~/.gemini/config/hooks.json` (`codravity-tracker`) -> `node ./scripts/codravity-hook.mjs`
- **Codex Skill**: `~/.agents/skills/agent-sync/SKILL.md`
- **Privacy Guarantee**: All session parsing, Git inspection, and handoff writes run 100% locally. No source code, prompts, tokens, or API keys are ever uploaded; `auth.json` tokens and API keys are never exposed in the UI.

---

## License

[MIT](./LICENSE)
