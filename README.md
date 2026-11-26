# Codex 会话历史 · Antigravity 插件

在 Antigravity 中搜索、浏览、自动检测更新并一键同步本机 Codex 记忆与会话历史，支持交互式会话浏览器（MCP App）、持久化归档、Antigravity 记忆规则同步以及基于当前 Git 工作区的交接核验。

## 安装与同步

需要 Node.js 22 或更新版本，以及支持 `thread/turns/list` 的 Codex CLI。

### 方式一：一键安装/同步为全局插件（推荐）

首次或修改源码后，在本目录运行：

```powershell
npm install
npm run build:ui
npm run install:global
```

脚本会将运行时文件同步到 `~/.gemini/config/plugins/codex-history/`（不含 `node_modules` 与测试文件，且会保留已同步的 `rules/AGENTS.md`），执行 stdio 自检，并在当前处于 Antigravity 环境时尝试刷新 MCP 服务 `codex-history_sessions`。

### 方式二：安装为项目内插件或仅接 MCP

- **项目插件**：将构建后的运行时文件放入目标项目的 `.agents/plugins/codex-history/`。
- **仅接 MCP 服务**：在 Antigravity 的 **Customizations → Installed → MCP Servers** 中加入：

```json
{
  "mcpServers": {
    "codex-history": {
      "command": "node",
      "args": ["/path/to/codex-history-antigravity/server.mjs"]
    }
  }
}
```

## 图形界面（MCP App）与一键批量同步

插件通过 `open_codex_history` 工具提供 `ui://codex-history/app.html` 交互界面，并注册了右侧辅助面板（`aux_pane`）与全局侧栏（`global`）入口（标题 **Codex History**）：

- **自动更新检测**：每次打开面板或点击「刷新」时自动比对本机 `$CODEX_HOME/memories`（`memory_summary.md`、`MEMORY.md`、`rollout_summaries/*.md`）与最近 Codex 会话；发现新记录或有更新的记录时，顶部立即弹出提醒条（**「批量选择同步」** / **「一键同步全部」**）。
- **同步中心（批量勾选）**：支持按「全部更新」「记忆」「会话」「已同步」筛选，提供「全选最新」「仅选记忆」「仅选会话」「全不选」批量操作；可选同步深度（摘要 / 详细 12 轮）和同步目标：
  - 持久化归档到插件数据目录（`${PLUGIN_DATA}/sync-state.json`、`memories/`、`sessions/`、`synced-index.md`）；
  - 写入 Antigravity 插件全局记忆规则 `rules/AGENTS.md`（自动控制在 20 KB UTF-8 以内，符合 Antigravity 24 KB 规则上限）；
  - 可选写入对应项目目录的 `.agents/rules/codex-history-memory.md`；
  - 在对话内视图中可选同步后立即附加上下文到当前对话。
- **会话浏览与续写**：支持按项目筛选、关键词搜索、预览轮次与改动/命令摘要、单轮展开、点击文件芯片在侧栏预览，以及一键「同步此会话」或「发送给 Antigravity 续写」。

## MCP 工具列表

- `list_codex_sessions`（只读）：列出项目最近会话，默认自动包含同仓库 Git worktree，支持 `includeSubdirs` 与 `nearbyWorkspaces` 相近目录提示。
- `read_codex_session`（只读）：读取会话最近轮次，设置 `includeActions: true` 可提取改动文件列表、命令状态/失败输出与整体 `summary`。
- `read_codex_turn`（只读）：按 `turnId` 精确读取单轮完整内容与文件 diff，支持 `charOffset` / `maxChars` 分页。
- `search_codex_sessions`（只读）：跨标题、对话内容、改动文件与执行命令进行关键词搜索。
- `list_recent_codex_projects`（只读）：跨项目按最近更新时间汇总 Codex 活跃项目（支持 `sinceDays`）。
- `open_codex_history`（只读）：打开交互式 Codex 会话浏览器 UI，同时返回最新更新检测结果 `updateStatus`。
- `check_codex_updates`（只读）：检测本地 Codex 记忆与近期会话中新增或有更新的条目。
- `sync_codex_records`（幂等写入）：批量同步指定条目或全部更新条目到本地归档、全局规则及可选项目规则。
- `read_synced_codex_memory`（只读）：查看已同步的索引记录或读取指定 `key` 的同步归档全文。

## 环境变量与参数

- `CODEX_HISTORY_WORKSPACE`：可选，将服务严格锁定到单个项目绝对路径。
- `CODEX_HISTORY_CODEX_BIN`：可选，手动指定 `codex` 可执行文件路径。
- `CODEX_HISTORY_DATA_DIR` / `--data-dir=<path>`：可选，自定义持久化同步数据目录（默认 `~/.gemini/antigravity/plugin_data/codex-history`）。
- `CODEX_HISTORY_PLUGIN_ROOT` / `--plugin-root=<path>`：可选，自定义插件根目录（用于写入 `rules/AGENTS.md`）。
- `CODEX_HISTORY_CODEX_HOME`：可选，覆盖 Codex 数据目录（默认读 `CODEX_HOME` 或 `~/.codex`）。
- `CODEX_HISTORY_IDLE_MS`：可选，Codex App Server 子进程空闲自动回收毫秒数（默认 `300000`，设为 `0` 禁用）。
- `CODEX_HISTORY_REQUEST_TIMEOUT_MS`：可选，单次请求超时毫秒数（默认 `30000`）。
- `CODEX_HISTORY_APP_HTML`：可选，自定义 UI HTML 文件路径（便于调试）。

## 验证

```powershell
npm test
```
