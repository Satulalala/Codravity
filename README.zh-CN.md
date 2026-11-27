# Codravity

> **Codex 和 Antigravity 的桥梁。**

[English](./README.md) · [下载最新版本 (Releases)](https://github.com/Satulalala/codex-history-antigravity/releases/latest)

**Codravity** 是一款本地优先的 Windows 桌面应用（`Codravity.exe`），用于在 **Codex** 与 **Antigravity** 之间建立低干扰、清晰可控的双向任务交接桥梁。它能够自动归因工作区修改来源、生成结构化 `.agent-sync/handoff.md` 交接文档、预警跨 Git worktree 分支漂移，并通过独立 Hook 与 Skill 衔接两端上下文，全程纯本地运行。

---

## 下载与安装（Release）

可直接前往 [GitHub Releases](https://github.com/Satulalala/codex-history-antigravity/releases/latest) 下载打包好的 Windows 发布产物：

- `Codravity-0.5.0-win-x64-portable.exe`：单文件便携版 `.exe`（下载即用）
- `Codravity-0.5.0-win-x64.zip`：免安装绿色压缩包（解压后运行 `Codravity.exe`）
- `SHA256SUMS.txt`：发布产物 SHA-256 校验文件

首次打开后，点击顶部 **设置 → 账号与连接 → 一键配置 / 修复 Hooks & Skill**（或从源码执行 `npm run install:integrations`）即可启用自动追踪与交接引导。

---

## 界面与核心功能

### 工作台（三栏对称交接桥）

- **左栏 · Antigravity 近期会话**：支持关键词筛选，展示简洁的会话标题、关联项目、改动文件数与时间。
- **中栏 · 同步区（Sync Bridge）**：
  - 直观切换 `Antigravity ⇄ Codex` 同步方向；当前工作区有未提交变更时，按归因来源分组切换。
  - 关联文件默认折叠展示前 4 条（支持展开全部），支持实时附加交接备注与待办。
  - 跨 Git worktree 交接前自动比对目标分支和文件哈希，存在分歧时提前预警。
  - 原子化写入 `<workspace>/.agent-sync/handoff.md` 与 `state.json`（基于 SHA-256 指纹去重），并按配置更新 `<workspace>/.agents/rules/codravity-handoff.md`。
  - 下方标签页提供 **交接预览**、**同步历史** 与 **变更依据**（Git 指纹 + Hook 事件）。
- **右栏 · Codex 近期会话**：通过本地 `codex.exe app-server --listen stdio://` 实时拉取近期会话列表，点击按需懒加载对话详情。

### 设置页（完整桌面软件体验）

- **账号与连接**：纯本地只读读取 Codex 登录信息（默认邮箱脱敏显示、订阅计划、认证模式、默认模型与推理深度、CLI 版本、`agent-sync` Skill 状态）以及 Antigravity Hook 环境统计，不读取或展示明文密钥/Token。
- **个性化与外观**：支持持久化 **浅色 / 深色 / 跟随系统** 主题、**舒适 / 紧凑** 界面密度、单侧近期会话显示条数（`10` / `15` / `20` / `30`）与邮箱脱敏开关。
- **同步与工作区**：支持自动更新 Antigravity 规则、跳过重复变更指纹、同步后自动复制提示词、固定工作区目录管理以及一键打开 `~/.codravity` 数据目录。

---

## 从源码构建与运行

环境要求：**Windows**、**Node.js >= 22**、**Git** 与本地已登录的 **Codex CLI**（根目录零外部运行时依赖）：

```powershell
# 运行单元测试
npm test

# 配置独立 Antigravity Hook 与 Codex agent-sync Skill
npm run install:integrations

# 开发模式启动桌面端
npm run desktop

# 安装桌面打包依赖并构建 .exe
npm --prefix desktop install
npm run build:exe

# 一键打包完整 Release 产物（.exe + .zip + SHA256SUMS.txt）
npm run build:release
```

---

## 本地目录与文件说明

- **Codravity 本地数据目录**：`~/.codravity`（可通过 `CODRAVITY_DATA_DIR` 自定义）
  - `settings.json`：主题、密度与同步偏好配置
  - `antigravity-events.jsonl`：独立 `PostToolUse` / `Stop` Hook 写入的事件日志
  - `console-projects.json`：手动固定的工作区目录列表
- **Antigravity 全局 Hook**：`~/.gemini/config/hooks.json`（`codravity-tracker`）调用 `node ./scripts/codravity-hook.mjs`
- **Codex Skill**：`~/.agents/skills/agent-sync/SKILL.md`
- **工作区交接产物**：`<workspace>/.agent-sync/handoff.md`、`state.json` 及 `<workspace>/.agents/rules/codravity-handoff.md`（均已加入忽略列表，不会触发自循环）。

---

## 开源协议

[MIT](./LICENSE)
