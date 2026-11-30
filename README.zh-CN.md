# Codravity

> **Codex 和 Antigravity 的桥梁。**

[English](./README.md) · [下载最新版本 (Releases)](https://github.com/Satulalala/Codravity/releases/latest)

**Codravity** 是一款本地优先的 Windows 桌面应用（`Codravity.exe`），用于在 **Codex** 与 **Antigravity** 之间建立低干扰、零抖动、有审美的双向任务交接桥梁。它能够自动归因工作区修改来源、生成结构化 `.agent-sync/handoff.md` 交接文档、预警跨 Git worktree 分支漂移、支持 GitHub Release 自动更新推送与本地下载，并通过独立 Hook 与 Skill 衔接两端上下文。

---

## 下载与安装（Release）

可直接前往 [GitHub Releases](https://github.com/Satulalala/Codravity/releases/latest) 下载打包好的 Windows 发布产物：

- `Codravity-0.7.0-win-x64-portable.exe`：单文件便携版 `.exe`（下载即用）
- `Codravity-0.7.0-win-x64.zip`：免安装绿色压缩包（解压后运行 `Codravity.exe`）
- `SHA256SUMS.txt`：发布产物 SHA-256 校验文件

首次打开后，点击顶部 **设置 → 账号与连接 → 一键配置 / 修复 Hooks & Skill**（或从源码执行 `npm run install:integrations`）即可启用自动追踪与交接引导。

---

## 界面与核心功能

### 工作台（极简轻量三栏交互）

- **顶部一键同步与实时监控**：工作台右上工具栏新增 **「一键同步全部」** 按钮，无论最近是 Antigravity 还是 Codex 更新了内容，都可批量自动识别方向并同步所有近期工作区的 `handoff.md` 文档；紧邻的 **「实时监控」** 胶囊支持以 `3 秒 / 5 秒 / 10 秒` 间隔及文件事件动态追踪会话与日志变化，无需频繁点击刷新。
- **工作区上下文状态栏**：位于中间同步区上方，左侧提供 **「同步日志」** 按钮（以固定尺寸悬浮卡片弹窗展示 `交接预览`、`同步历史` 与 `变更依据`，切换无抖动），紧邻当前工作区名称与分支，右侧实时显示 **上次改动端**（`Antigravity` / `Codex` / `双端` / `手动`）与 **同步状态**（`已同步` / `待同步` / `待确认` / `未同步`）。
- **左右栏产品 Logo 与近期会话**：左栏（Antigravity）与右栏（Codex）顶部均带有各自清晰扁平的产品 Logo 标识，支持即时筛选与零抖动增量更新。
- **中栏 · 对称双向同步区**：底部采用左右对称的双向操作按钮——左侧 **「Antigravity 同步到 Codex →」** 面向 Antigravity，右侧 **「← Codex 同步到 Antigravity」** 面向 Codex，清晰直观；同时支持按归因来源切换变更分组、关联文件稳定折叠（默认 3 条）、跨 worktree 分支差异预警及备注实时写入。

### 设置页与更新推送

- **账号与连接**：纯本地只读展示 Codex 登录信息（默认邮箱脱敏显示、订阅计划、认证模式、默认模型与推理深度、CLI 版本、`agent-sync` Skill 状态）以及 Antigravity Hook 环境统计，不读取或展示明文密钥/Token。
- **个性化与外观**：支持持久化 **浅色 / 深色 / 跟随系统** 主题、**舒适 / 紧凑** 界面密度、单侧近期会话条数（`10` / `15` / `20` / `30`）与邮箱脱敏开关。
- **同步与工作区**：支持自动更新 Antigravity 规则、跳过重复变更指纹、同步后自动复制提示词、固定工作区目录管理以及一键打开 `~/.codravity` 数据目录。
- **自动更新推送与一键下载**：启动时静默检查 GitHub Releases（可在「设置 → 关于 Codravity」开关），发现新版本时触发桌面系统通知并在顶部显示版本提醒胶囊，支持弹窗查看更新日志、忽略该版本或直接将更新包下载到本机「下载」目录。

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
  - `settings.json`：主题、密度、同步与自动检查更新配置
  - `antigravity-events.jsonl`：独立 `PostToolUse` / `Stop` Hook 写入的事件日志
  - `console-projects.json`：手动固定的工作区目录列表
- **Antigravity 全局 Hook**：`~/.gemini/config/hooks.json`（`codravity-tracker`）调用 `node ./scripts/codravity-hook.mjs`
- **Codex Skill**：`~/.agents/skills/agent-sync/SKILL.md`
- **工作区交接产物**：`<workspace>/.agent-sync/handoff.md`、`state.json` 及 `<workspace>/.agents/rules/codravity-handoff.md`（均已加入忽略列表，不会触发自循环）。

---

## 开源协议

[MIT](./LICENSE)
