# Codravity

> **Codex 和 Antigravity 的桥梁。**

[English](./README.md) · [下载最新版本 (Releases)](https://github.com/Satulalala/Codravity/releases/latest) · [查看历史版本](https://github.com/Satulalala/Codravity/releases)

**Codravity** 是一款本地优先的 Windows 桌面应用（`Codravity.exe`），用于在 **OpenAI Codex** 与 **Google Antigravity** 之间建立低干扰、零抖动、实时同步的双向任务交接桥梁。它能够后台自动监控会话日志与工作区变动、自动归因修改来源、生成结构化 `.agent-sync/handoff.md` 交接文档、预警跨 Git worktree 分支漂移并支持 GitHub Release 自动更新推送，所有操作均在本地完成，不上传代码或凭据。

---

## 下载与快速开始

### 1. 下载桌面端安装包

前往 [GitHub Releases](https://github.com/Satulalala/Codravity/releases/latest) 下载最新的 Windows 发布产物（`v0.8.0`）：

| 文件 | 说明 |
| :--- | :--- |
| `Codravity-0.8.0-win-x64-portable.exe` | 单文件便携版 `.exe`（下载即用） |
| `Codravity-0.8.0-win-x64.zip` | 免安装绿色压缩包（解压后运行 `Codravity.exe`） |
| `SHA256SUMS.txt` | 发布产物 SHA-256 校验文件 |

### 2. 初次配置

1. 双击运行 `Codravity.exe`。
2. 打开 **设置 → 账号与连接 → 一键配置 / 修复 Hooks & Skill**（或源码目录执行 `npm run install:integrations`）：
   - 自动写入独立的 Antigravity `PostToolUse` / `Stop` Hook（`~/.gemini/config/hooks.json` 的 `codravity-tracker`）。
   - 自动安装 Codex `agent-sync` Skill（`~/.agents/skills/agent-sync/SKILL.md`）。
3. 回到 **工作台**，即可点击顶栏正中的 **一键同步** 或选择任意会话执行双向交接。

---

## 核心功能与界面说明

### 工作台（无渐变高对比度三栏协同界面）

- **顶栏正中双态「一键同步」& 实时同步进度条**：
  - **双态对比提示**：存在待同步工作区时，左侧按钮主区呈现雾面朱红实色高亮，并在右侧分区清晰展示待同步总数与来源统计（如 `3 待同步 · AGY 2 / Codex 2`）；全部已同步时自动收起红底高亮，**仅保留红色边框**作为克制提示。
  - **异步加速与实时进度**：通过日志文件 `mtimeMs + size` 缓存、文件内容哈希缓存、并发 Git 检视以及已同步干净仓库快速跳过（避免冗余 Turn RPC）大幅缩短耗时并防止页面卡顿；同步期间在顶栏下方悬浮展开实时进度条（`扫描 → 同步 → 完成` 与分端同步统计）。
  - **实时监控胶囊与工作区筛选**：实时显示动态监控开启状态，点击可随时暂停或恢复；支持下拉筛选项目或点击 `+` 固定任意本地目录。
- **工作区上下文状态栏 & 同步日志弹窗**：
  - 中栏顶部左侧提供 **「同步日志」** 按钮（点击以固定尺寸悬浮卡片弹窗展示 `交接预览`、`同步历史` 与 `变更依据`，避免页面跳动），紧邻当前工作区名称与 Git 分支，右侧实时显示 **上次改动端**（`Antigravity` / `Codex` / `双端` / `手动`）与 **同步状态**（`已同步` / `待同步` / `待确认` / `未同步`）。
- **左右官方品牌 Logo、待同步高亮与颜色区分**：
  - **左栏 · Antigravity（蓝色 `#2563EB`）** 与 **右栏 · Codex（黑色 `#111318`）**：顶部嵌入官方产品矢量 Logo 并在列头展示待同步数量（`X 待同步`）；所有存在未同步改动的会话工作区统一以 **暖琥珀色边框与 `待同步` 标签** 清晰标出，与当前 **蓝色 / 黑色选中态** 严格区隔；同步完成后基于 `.agent-sync/state.json` 记录的 `lastWorkspaceSync` 快照自动消除高亮，有新改动立即重新点亮。
- **动态实时监控（免频繁手动刷新）**：
  - 同时结合系统文件事件监听（工作区改动、`~/.codravity/antigravity-events.jsonl`、Antigravity `brain` 会话目录）与后台 `3 秒 / 5 秒 / 10 秒` 轻量级增量签名轮询，会话记录与日志变化自动刷新呈现，同时保持滚动条位置、文件展开状态与手写备注不被打断。
- **中栏 · 对称双向同步区**：
  - **左右对称双向同步按钮**：底部左侧面向 Antigravity 放置 **「● Antigravity 同步到 Codex →」**（蓝色主题同步），右侧面向 Codex 放置 **「← Codex 同步到 Antigravity ●」**（黑色主题同步），从哪边转到哪边一目了然。
  - 支持按归因来源切换 Git 变更分组、关联文件稳定折叠（默认 3 条）、跨 Git worktree 分支/文件差异预警、实时补充交接备注，以及 **复制提示**、**打开文件** 快捷操作。

### 设置页与更新推送

- **账号与连接**：纯本地只读展示 Codex 登录态（默认邮箱中间字符脱敏、订阅计划、认证模式、`~/.codex/config.toml` 默认模型与推理深度、CLI 版本、`agent-sync` Skill 状态）以及 Antigravity Hook 环境统计。
- **个性化与外观**：持久化切换无渐变 **浅色 / 深色 / 跟随系统** 主题、**舒适 / 紧凑** 界面密度、单侧会话加载条数（`10` / `15` / `20` / `30`）与账号邮箱脱敏开关。
- **同步与工作区**：
  - **实时动态监控会话与日志** 开关，以及 **动态监控检测间隔**（`3 秒` / `5 秒` / `10 秒`）。
  - 自动更新 Antigravity 规则（`.agents/rules/codravity-handoff.md`）、跳过重复变更指纹（SHA-256 去重）、同步后自动复制提示词开关，以及固定工作区目录管理。
- **关于与更新推送**：启动时静默检查 GitHub Releases（可开关），发现新版本时触发系统桌面通知并在顶部展示更新提示胶囊，支持弹窗查看发行说明、忽略指定版本或一键下载最新安装包到本机「下载」目录。

---

## 交接原理与防循环机制

1. **变更归因**：综合 `git status --porcelain=v1` / worktree 状态、Antigravity `PostToolUse` / `Stop` Hook 事件日志以及 Codex 轮次记录（`fileChange`），自动识别文件改动来自 Codex 还是 Antigravity。
2. **原子写入**：
   - 将结构化上下文（改动目的、涉及文件、变更摘要、验证记录、未完成待办与备注）原子写入 `<workspace>/.agent-sync/handoff.md` 与 `state.json`。
   - 从 Codex 同步到 Antigravity 且开启规则同步时，同步写入 `<workspace>/.agents/rules/codravity-handoff.md`。
3. **防自循环**：`.agent-sync/` 与 `.agents/rules/codravity-handoff.md` 路径均被 Hook 与 Git 归因逻辑自动忽略，双向交接不会互相触发死循环。

---

## 最近版本更新摘要

- **v0.8.0**：大幅优化一键批量同步性能（解析/哈希缓存、并发 Git 检视、干净仓库快速跳过与防卡顿让出）并新增悬浮实时进度条；新增左右双栏工作区 **「待同步」暖琥珀高亮与同步快照自动清零**、一键同步结果按来源（AGY / Codex）精准计数；全面升级为 **Antigravity 官方 Logo + 纯蓝 / Codex 官方 Logo + 纯黑** 品牌视觉并提升页面对比度；将 **「一键同步」** 置于顶栏正中，支持「有待同步时朱红实色高亮 + 来源计数、已同步时仅保留红框对比提示」双态切换。
- **v0.7.0**：新增顶部 **「一键同步全部」**（自动判断双端最新更新并批量同步所有近期 handoff 文档）、中栏左右对称同步按钮（**Antigravity 同步到 Codex →** / **← Codex 同步到 Antigravity**）、左右会话栏与设置页 Antigravity / Codex 产品 Logo，以及 **实时动态监控**（事件监听 + `3/5/10 秒` 零抖动自动追踪）。
- **v0.6.0**：全面去除冗余视觉渐变与频繁切换抖动，新增中栏上方工作区上下文状态栏（显示工作区名称、分支、上次改动端与同步状态）及固定尺寸悬浮「同步日志」弹窗，并加入 GitHub Release 自动更新检测与桌面通知。
- **v0.5.0**：项目正式更名为 **Codravity**（Codex 和 Antigravity 的桥梁），移除旧版插件机制并改为独立 Hooks + Skill，重构「工作台 / 设置」双视图桌面软件架构与自动化 Release 打包流程。

---

## 从源码构建与运行

环境要求：**Windows**、**Node.js >= 22**、**Git** 与本地已登录的 **Codex CLI**（根目录零外部运行时依赖）：

```powershell
# 运行单元测试
npm test

# 安装独立 Antigravity Hook 与 Codex agent-sync Skill
npm run install:integrations

# 开发模式启动 Electron 桌面端
npm run desktop

# 安装桌面打包依赖并构建 Windows 可执行文件
npm --prefix desktop install
npm run build:exe

# 一键打包完整 Release 产物（.exe + .zip + SHA256SUMS.txt）
npm run build:release
```

---

## 本地目录与隐私说明

- **Codravity 数据目录**：`~/.codravity`（可通过 `CODRAVITY_DATA_DIR` 覆盖）
  - `settings.json`：主题、密度、实时监控、同步行为与自动更新偏好
  - `antigravity-events.jsonl`：独立 `PostToolUse` / `Stop` Hook 记录的本地事件日志
  - `console-projects.json`：手动固定的项目工作区列表
- **Antigravity 全局 Hook**：`~/.gemini/config/hooks.json`（`codravity-tracker`）调用 `node ./scripts/codravity-hook.mjs`
- **Codex Skill**：`~/.agents/skills/agent-sync/SKILL.md`
- **隐私承诺**：所有会话解析、Git 检视与文档写入均纯本地运行，绝不上传源代码、对话记录、Token 或 API Key；界面中不会读取或展示任何明文密钥。

---

## 开源协议

[MIT](./LICENSE)
