# Codravity

> **The bridge between Codex and Antigravity.**

[简体中文](./README.zh-CN.md) · [Latest Release](https://github.com/Satulalala/Codravity/releases/latest)

**Codravity** is a local-first Windows desktop application (`Codravity.exe`) that bridges **Codex** and **Antigravity**. It attributes workspace changes to the Agent that created them, previews and writes structured bidirectional handoff files (`.agent-sync/handoff.md`), detects cross-worktree branch drift, checks for GitHub Release updates with native notifications, and wires up standalone Antigravity lifecycle hooks plus the Codex `agent-sync` skill with zero cloud upload.

---

## Download & Release

Download the latest prebuilt Windows binaries from [GitHub Releases](https://github.com/Satulalala/Codravity/releases/latest):

- `Codravity-0.6.0-win-x64-portable.exe` — Single-file portable Windows executable
- `Codravity-0.6.0-win-x64.zip` — Unpacked desktop archive (`Codravity.exe`)
- `SHA256SUMS.txt` — SHA-256 checksums for release verification

Double-click to launch, then open **设置 → 账号与连接 → 一键配置 / 修复 Hooks & Skill** (or run `npm run install:integrations` from source).

---

## Interface & Capabilities

### Workbench (工作台)

A quiet, gradient-free 3-column bridge designed for rapid, zero-jitter switching:

- **Top Workspace Context Header**: Shows the **同步日志** button (opening a fixed-size floating card modal for `交接预览`, `同步历史`, and `变更依据`), active workspace name & branch, last modifying Agent (`Antigravity` / `Codex` / `双端` / `手动`), and live sync status (`已同步` / `待同步` / `待确认` / `未同步`).
- **Left — Antigravity Recent Sessions**: Instant search across recent Antigravity conversations with quiet single-line metadata.
- **Center — Sync Bridge**:
  - Clickable `Antigravity ⇄ Codex` direction switcher and attributed Git change-group selector.
  - Stable changed-files list (3 rows by default with expand toggle) + optional handoff note box.
  - Cross-worktree branch/file drift warning before syncing to sibling Git worktrees.
  - Atomic `.agent-sync/handoff.md` + `.agent-sync/state.json` writer (SHA-256 deduplicated) and optional Antigravity rule bridge (`.agents/rules/codravity-handoff.md`).
- **Right — Codex Recent Sessions**: Symmetric recent thread list with instant search and on-demand turn detail loading via local `codex.exe app-server --listen stdio://`.

### Settings & Software Updates (设置与更新推送)

- **账号与连接**: Read-only inspection of local Codex CLI profile (masked email by default, plan, auth mode, model/reasoning from `~/.codex/config.toml`, CLI version, `agent-sync` Skill) and Antigravity hook telemetry (`~/.gemini/config/hooks.json`, discovered projects, local conversations, captured hook events). Never exposes raw tokens or API keys.
- **个性化与外观**: Persisted **Light / Dark / System** themes, **Comfortable / Compact** density, per-column session limit (`10` / `15` / `20` / `30`), and email masking toggle.
- **同步与工作区**: Persisted toggles for auto-updating Antigravity rules, skipping duplicate change fingerprints, auto-copying prompts after sync, and pinned workspace management.
- **关于与更新推送**: Automatically checks GitHub Releases on launch (toggleable), sends native desktop notifications + displays a subtle top-bar update pill when a newer release exists, lets you inspect release notes in a card modal, and downloads the latest installer directly to your Windows Downloads folder.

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

# Build Windows executables (portable .exe + win-unpacked)
npm --prefix desktop install
npm run build:exe

# Build full Release bundle (.exe + .zip + SHA256SUMS.txt)
npm run build:release
```

---

## Local Data & Integration Paths

- **Codravity Data Directory**: `~/.codravity` (override with `CODRAVITY_DATA_DIR`)
  - `settings.json` — persisted appearance, sync, and update preferences
  - `antigravity-events.jsonl` — events logged by standalone `PostToolUse` / `Stop` hooks
  - `console-projects.json` — manually pinned workspaces
- **Antigravity Hooks**: `~/.gemini/config/hooks.json` (`codravity-tracker`) -> `node ./scripts/codravity-hook.mjs`
- **Codex Skill**: `~/.agents/skills/agent-sync/SKILL.md`
- **Workspace Artifacts**: `<workspace>/.agent-sync/handoff.md`, `<workspace>/.agent-sync/state.json`, and `<workspace>/.agents/rules/codravity-handoff.md` (automatically ignored during Git attribution so syncing never loops).

---

## License

[MIT](./LICENSE)
