# Codravity

> **The bridge between Codex and Antigravity.**

[简体中文](./README.zh-CN.md) · [Latest Release](https://github.com/Satulalala/codex-history-antigravity/releases/latest)

**Codravity** is a local-first Windows desktop application (`Codravity.exe`) that bridges **Codex** and **Antigravity**. It attributes workspace changes to the Agent that created them, previews and writes structured bidirectional handoff files (`.agent-sync/handoff.md`), detects cross-worktree branch drift, and sets up standalone Antigravity lifecycle hooks plus the Codex `agent-sync` skill with zero cloud upload.

---

## Download & Release

Download the latest prebuilt Windows binaries from [GitHub Releases](https://github.com/Satulalala/codex-history-antigravity/releases/latest):

- `Codravity-0.5.0-win-x64-portable.exe` — Single-file portable Windows executable
- `Codravity-0.5.0-win-x64.zip` — Unpacked desktop archive (`Codravity.exe`)
- `SHA256SUMS.txt` — SHA-256 checksums for release verification

Double-click to launch, then open **设置 → 账号与连接 → 一键配置 / 修复 Hooks & Skill** (or run `npm run install:integrations` from source).

---

## Interface & Capabilities

### Workbench (工作台)

A calm, low-density 3-column bridge designed around active handoffs:

- **Left — Antigravity Recent Sessions**: Instant search across recent Antigravity conversations with workspace, file count, and timestamp metadata.
- **Center — Sync Bridge**:
  - Clickable `Antigravity ⇄ Codex` direction switcher and attributed Git change-group selector.
  - Collapsible changed-files list (showing 4 files by default) + optional handoff note box.
  - Cross-worktree branch/file drift warning before syncing to sibling Git worktrees.
  - Atomic `.agent-sync/handoff.md` + `.agent-sync/state.json` writer (SHA-256 deduplicated) and optional Antigravity rule bridge (`.agents/rules/codravity-handoff.md`).
  - Secondary tabs for **交接预览**, **同步历史**, and **变更依据**.
- **Right — Codex Recent Sessions**: Symmetric recent thread list with instant search and on-demand turn detail loading via local `codex.exe app-server --listen stdio://`.

### Settings (设置)

- **账号与连接**: Read-only inspection of local Codex CLI profile (masked email by default, plan, auth mode, default model & reasoning effort from `~/.codex/config.toml`, CLI version, `agent-sync` Skill status) and Antigravity hook telemetry (`~/.gemini/config/hooks.json`, discovered projects, local conversations, captured hook events). Never exposes raw tokens or API keys.
- **个性化与外观**: Persisted **Light / Dark / System** themes, **Comfortable / Compact** density, per-column session limit (`10` / `15` / `20` / `30`), and email masking toggle.
- **同步与工作区**: Persisted toggles for auto-updating Antigravity rules, skipping duplicate change fingerprints, auto-copying handoff prompts after sync, plus pinned workspace management and `~/.codravity` data folder access.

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
  - `settings.json` — persisted appearance & sync preferences
  - `antigravity-events.jsonl` — events logged by standalone `PostToolUse` / `Stop` hooks
  - `console-projects.json` — manually pinned workspaces
- **Antigravity Hooks**: `~/.gemini/config/hooks.json` (`codravity-tracker`) -> `node ./scripts/codravity-hook.mjs`
- **Codex Skill**: `~/.agents/skills/agent-sync/SKILL.md`
- **Workspace Artifacts**: `<workspace>/.agent-sync/handoff.md`, `<workspace>/.agent-sync/state.json`, and `<workspace>/.agents/rules/codravity-handoff.md` (automatically ignored during Git attribution so syncing never loops).

---

## License

[MIT](./LICENSE)
