import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { truncateUtf8ByLines, writeFileAtomic } from './fs-utils.mjs';

export const HANDOFF_DIR_NAME = '.agent-sync';
export const HANDOFF_FILE = 'handoff.md';
export const STATE_FILE = 'state.json';

const MAX_RULE_BYTES = 18000;

/**
 * Load persistent bidirectional handoff state from <workspace>/.agent-sync/state.json.
 */
export function loadHandoffState(workspace) {
  const statePath = path.join(workspace, HANDOFF_DIR_NAME, STATE_FILE);
  const fallback = { version: 1, lastByDirection: {}, history: [], lastWorkspaceSync: null };
  if (!existsSync(statePath)) return fallback;
  try {
    const parsed = JSON.parse(readFileSync(statePath, 'utf8'));
    return {
      version: 1,
      lastByDirection: parsed?.lastByDirection && typeof parsed.lastByDirection === 'object' ? parsed.lastByDirection : {},
      history: Array.isArray(parsed?.history) ? parsed.history : [],
      lastWorkspaceSync: parsed?.lastWorkspaceSync && typeof parsed.lastWorkspaceSync === 'object' ? parsed.lastWorkspaceSync : null,
    };
  } catch {
    return fallback;
  }
}

/**
 * Return recent handoff sync history entries for a workspace.
 */
export function readHandoffHistory(workspace) {
  const state = loadHandoffState(workspace);
  const handoffPath = path.join(workspace, HANDOFF_DIR_NAME, HANDOFF_FILE);
  return {
    handoffPath,
    handoffExists: existsSync(handoffPath),
    lastByDirection: state.lastByDirection,
    history: state.history,
    lastWorkspaceSync: state.lastWorkspaceSync,
  };
}

/**
 * Record the latest full-workspace snapshot in <workspace>/.agent-sync/state.json.
 */
export function recordWorkspaceSyncSnapshot(workspace, workspaceSnapshot) {
  if (!workspace || !workspaceSnapshot || typeof workspaceSnapshot !== 'object') return null;
  const targetDir = path.resolve(workspace);
  const statePath = path.join(targetDir, HANDOFF_DIR_NAME, STATE_FILE);
  const state = loadHandoffState(targetDir);
  state.lastWorkspaceSync = workspaceSnapshot;
  writeFileAtomic(statePath, JSON.stringify(state, null, 2));
  return workspaceSnapshot;
}

function formatCommandsSummary(commands) {
  if (!Array.isArray(commands) || commands.length === 0) return [];
  return commands.slice(-5).map(cmd => {
    if (typeof cmd === 'string') return `- \`${cmd}\``;
    const status = cmd.exitCode !== undefined && cmd.exitCode !== null ? `exit ${cmd.exitCode}` : (cmd.status || 'run');
    const excerpt = cmd.outputExcerpt ? ` — ${cmd.outputExcerpt.replace(/\s+/g, ' ').slice(0, 120)}` : '';
    return `- \`${cmd.command}\` (${status})${excerpt}`;
  });
}

/**
 * Render a structured .agent-sync/handoff.md document for Codex <-> Antigravity handoff.
 */
export function buildHandoffMarkdown({
  workspace,
  direction,
  sourceAgent,
  targetAgent,
  session,
  files = [],
  branch = null,
  worktreeStatus = null,
  reason = '',
  verified = [],
  todos = [],
  customNotes = '',
  changeFingerprint = '',
  syncedAt = new Date().toISOString(),
}) {
  const resolvedSource = sourceAgent || (direction === 'antigravity-to-codex' ? 'Antigravity' : 'Codex');
  const resolvedTarget = targetAgent || (direction === 'antigravity-to-codex' ? 'Codex' : 'Antigravity');
  const filePaths = files.map(f => (typeof f === 'string' ? f : f.relPath || f.path)).filter(Boolean);

  const lines = [
    `# Codravity Handoff (${resolvedSource} -> ${resolvedTarget})`,
    '',
    `- **同步方向**: \`${direction}\``,
    `- **来源 Agent**: ${resolvedSource}`,
    `- **目标 Agent**: ${resolvedTarget}`,
    `- **工作区**: \`${workspace}\``,
    branch ? `- **来源分支**: \`${branch}\`` : null,
    session ? `- **来源会话**: ${session.title || session.id} (\`${session.id}\`)` : '- **来源会话**: 手动确认变更',
    changeFingerprint ? `- **变更指纹**: \`${changeFingerprint}\`` : null,
    `- **同步时间**: ${syncedAt}`,
    '',
  ].filter(Boolean);

  if (worktreeStatus?.warning) {
    lines.push(
      '## 跨 Worktree / 分支状态提示',
      '',
      `> ${worktreeStatus.warning}`,
      '',
    );
  }

  lines.push('## 改动原因与目标 (Why)', '');
  lines.push(reason || session?.lastUserInput || session?.title || '请结合下方改动文件与会话上下文继续当前任务。');
  lines.push('');

  lines.push(`## 本次涉及文件 (${filePaths.length})`, '');
  if (filePaths.length > 0) {
    for (const fp of filePaths) lines.push(`- \`${fp}\``);
  } else {
    lines.push('- （当前工作区无未提交改动，本次为基于历史会话的交接同步）');
  }
  lines.push('');

  lines.push('## 来源摘要 (What Changed)', '');
  lines.push(session?.summaryExcerpt || '无额外摘要，请核对上述文件当前内容及 git diff。');
  lines.push('');

  lines.push('## 已验证情况 (Verification)', '');
  const verifiedLines = [
    ...(Array.isArray(verified) ? verified.map(v => `- ${v}`) : []),
    ...formatCommandsSummary(session?.commands),
  ];
  if (verifiedLines.length > 0) {
    lines.push(...verifiedLines);
  } else {
    lines.push('- 暂无自动化验证记录，接手后请先检查本地文件状态并运行对应测试。');
  }
  lines.push('');

  lines.push('## 未完成事项与接手建议 (Next / Todos)', '');
  if (Array.isArray(todos) && todos.length > 0) {
    for (const item of todos) lines.push(`- [ ] ${item}`);
  } else {
    lines.push('- [ ] 核对上述文件在当前工作区/分支的实际状态后再继续修改或验收。');
  }
  if (customNotes && customNotes.trim()) {
    lines.push('', '### 补充备注', '', customNotes.trim());
  }
  lines.push('');

  return lines.join('\n');
}

function buildAntigravityRuleBridge({ targetWorkspace, handoffPath, markdown, history }) {
  const header = [
    `# Codravity 双向交接 (${path.basename(targetWorkspace)})`,
    '',
    `> 最新交接文件已写入 \`${handoffPath}\`。接手前请先核对本地文件与 \`git status\`。`,
    '',
  ].join('\n');
  const recent = history.slice(0, 5).map(h =>
    `- **${h.direction}** (${h.syncedAt}) · ${h.sessionTitle || '手动交接'} · 文件 ${h.fileCount} 个 (\`${h.changeFingerprint}\`)`,
  ).join('\n');
  const body = `${header}## 最新交接内容\n\n${markdown}\n${recent ? `\n## 最近同步记录\n\n${recent}\n` : ''}`;
  return truncateUtf8ByLines(body, MAX_RULE_BYTES);
}

/**
 * Execute bidirectional handoff sync atomically with idempotency fingerprint checks.
 */
export function executeHandoffSync({
  workspace,
  targetWorkspace = null,
  direction,
  sourceAgent,
  session = null,
  files = [],
  branch = null,
  worktreeStatus = null,
  reason = '',
  verified = [],
  todos = [],
  customNotes = '',
  changeFingerprint = '',
  force = false,
  updateAntigravityRule = true,
  workspaceSnapshot = null,
} = {}) {
  if (!workspace) throw new Error('workspace is required.');
  if (direction !== 'codex-to-antigravity' && direction !== 'antigravity-to-codex') {
    throw new Error('direction must be "codex-to-antigravity" or "antigravity-to-codex".');
  }

  const targetDir = path.resolve(targetWorkspace || workspace);
  const handoffPath = path.join(targetDir, HANDOFF_DIR_NAME, HANDOFF_FILE);
  const statePath = path.join(targetDir, HANDOFF_DIR_NAME, STATE_FILE);
  const state = loadHandoffState(targetDir);
  const sessionId = session?.id || null;
  const prev = state.lastByDirection?.[direction];

  if (!force && changeFingerprint && prev && prev.changeFingerprint === changeFingerprint && prev.sessionId === sessionId && existsSync(handoffPath)) {
    return {
      synced: false,
      skippedDuplicate: true,
      handoffPath,
      antigravityRulePath: null,
      markdown: readFileSync(handoffPath, 'utf8'),
      historyEntry: prev,
    };
  }

  const syncedAt = new Date().toISOString();
  const markdown = buildHandoffMarkdown({
    workspace: targetDir,
    direction,
    sourceAgent,
    session,
    files,
    branch,
    worktreeStatus,
    reason,
    verified,
    todos,
    customNotes,
    changeFingerprint,
    syncedAt,
  });

  writeFileAtomic(handoffPath, markdown);

  const filePaths = files.map(f => (typeof f === 'string' ? f : f.relPath || f.path)).filter(Boolean);
  const historyEntry = {
    direction,
    sourceAgent: sourceAgent || (direction === 'antigravity-to-codex' ? 'Antigravity' : 'Codex'),
    sessionId,
    sessionTitle: session?.title || null,
    branch,
    fileCount: filePaths.length,
    files: filePaths.slice(0, 30),
    changeFingerprint,
    syncedAt,
    handoffPath,
  };

  state.lastByDirection[direction] = historyEntry;
  state.history = [historyEntry, ...state.history].slice(0, 50);
  if (workspaceSnapshot && typeof workspaceSnapshot === 'object') {
    state.lastWorkspaceSync = workspaceSnapshot;
  }
  writeFileAtomic(statePath, JSON.stringify(state, null, 2));

  let antigravityRulePath = null;
  if (direction === 'codex-to-antigravity' && updateAntigravityRule) {
    antigravityRulePath = path.join(targetDir, '.agents', 'rules', 'codravity-handoff.md');
    const ruleText = buildAntigravityRuleBridge({
      targetWorkspace: targetDir,
      handoffPath,
      markdown,
      history: state.history,
    });
    writeFileAtomic(antigravityRulePath, ruleText);
  }

  return {
    synced: true,
    skippedDuplicate: false,
    handoffPath,
    antigravityRulePath,
    markdown,
    historyEntry,
  };
}
