import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { selectTurns, sessionMetadata } from './turns.mjs';
import { buildWorkspaceMatcher, normalizeWorkspaceKey, parseWorkspace, sameWorkspace } from './workspace.mjs';

const MAX_RULE_BYTES = 20000;
const MAX_SUMMARY_SECTION_BYTES = 10000;
const MAX_CONTEXT_DIGEST_CHARS = 6000;
const MAX_READ_ARCHIVE_CHARS = 16000;

export function resolveSyncPaths(options = {}) {
  const defaultPluginRoot = options.defaultPluginRoot ?? process.cwd();
  const dataDir = path.resolve(
    options.dataDir
      || process.env.CODEX_HISTORY_DATA_DIR
      || path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'codex-history'),
  );
  const pluginRoot = path.resolve(
    options.pluginRoot
      || process.env.CODEX_HISTORY_PLUGIN_ROOT
      || defaultPluginRoot,
  );
  const codexHome = path.resolve(
    options.codexHome
      || process.env.CODEX_HISTORY_CODEX_HOME
      || process.env.CODEX_HOME
      || path.join(os.homedir(), '.codex'),
  );
  return { dataDir, pluginRoot, codexHome };
}

export function writeFileAtomic(filePath, content) {
  const dir = path.dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  writeFileSync(tmpPath, content, 'utf8');
  renameSync(tmpPath, filePath);
}

export function stripExtendedPathPrefix(rawPath) {
  if (typeof rawPath !== 'string') return '';
  if (rawPath.startsWith('\\\\?\\UNC\\')) return `\\\\${rawPath.slice(8)}`;
  if (rawPath.startsWith('\\\\?\\')) return rawPath.slice(4);
  return rawPath;
}

export function resolveMemoryFilePath(codexHome, key) {
  const memoriesDir = path.resolve(codexHome, 'memories');
  if (key === 'memory:summary') return path.join(memoriesDir, 'memory_summary.md');
  if (key === 'memory:full') return path.join(memoriesDir, 'MEMORY.md');
  if (typeof key === 'string' && key.startsWith('memory:rollout:')) {
    const basename = key.slice('memory:rollout:'.length);
    if (
      !basename
      || basename.includes('/')
      || basename.includes('\\')
      || basename.includes('..')
      || basename.includes('\0')
      || !basename.endsWith('.md')
    ) {
      throw new Error('Invalid Codex memory key.');
    }
    const rolloutDir = path.resolve(memoriesDir, 'rollout_summaries');
    const resolved = path.resolve(rolloutDir, basename);
    const parent = path.dirname(resolved);
    const inside = process.platform === 'win32'
      ? parent.toLowerCase() === rolloutDir.toLowerCase()
      : parent === rolloutDir;
    if (!inside) throw new Error('Invalid Codex memory path.');
    return resolved;
  }
  throw new Error('Invalid Codex memory key.');
}

function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function toEpochSeconds(ts) {
  if (typeof ts !== 'number' || !Number.isFinite(ts)) return 0;
  return ts > 1e12 ? Math.floor(ts / 1000) : Math.floor(ts);
}

export function truncateUtf8ByLines(text, maxBytes) {
  const str = String(text ?? '');
  if (Buffer.byteLength(str, 'utf8') <= maxBytes) return str;
  if (maxBytes <= 0) return '';

  const lines = str.split(/\r?\n/);
  const kept = [];
  let usedBytes = 0;

  for (const line of lines) {
    const piece = kept.length === 0 ? line : `\n${line}`;
    const pieceBytes = Buffer.byteLength(piece, 'utf8');
    if (usedBytes + pieceBytes <= maxBytes) {
      kept.push(line);
      usedBytes += pieceBytes;
    } else {
      break;
    }
  }

  if (kept.length === 0 && lines[0]) {
    // Single huge line: trim code points safely within maxBytes.
    let acc = '';
    for (const ch of lines[0]) {
      if (Buffer.byteLength(acc + ch, 'utf8') > maxBytes) break;
      acc += ch;
    }
    return acc;
  }

  return kept.join('\n');
}

function extractExcerpt(content, maxChars = 360) {
  const lines = String(content ?? '')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line && !/^(thread_id|updated_at|rollout_path|cwd):/i.test(line));
  return lines.join(' ').slice(0, maxChars);
}

export function parseRolloutSummaryMeta(content, filename, mtimeMs) {
  const lines = String(content ?? '').split(/\r?\n/).slice(0, 30);
  let threadId = null;
  let updatedAt = Math.floor(mtimeMs / 1000);
  let workspace = null;
  let title = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!threadId && line.startsWith('thread_id:')) {
      const candidate = line.slice('thread_id:'.length).trim();
      if (/^[a-z0-9_-]{1,200}$/i.test(candidate)) threadId = candidate;
    } else if (line.startsWith('updated_at:')) {
      const parsed = Date.parse(line.slice('updated_at:'.length).trim());
      if (Number.isFinite(parsed)) updatedAt = Math.floor(parsed / 1000);
    } else if (!workspace && line.startsWith('cwd:')) {
      const stripped = stripExtendedPathPrefix(line.slice('cwd:'.length).trim());
      if (stripped && path.isAbsolute(stripped)) {
        try {
          workspace = path.resolve(stripped);
        } catch {
          workspace = null;
        }
      }
    } else if (!title && line.startsWith('# ')) {
      title = line.slice(2).trim().slice(0, 200);
    }
  }

  if (!title) {
    title = filename.replace(/^\d{4}-\d{2}-\d{2}T[\d-]+-[a-z0-9]+-/i, '').replace(/\.md$/i, '').replace(/_/g, ' ') || filename;
  }

  return { threadId, updatedAt, workspace, title };
}

export function loadSyncState(dataDir) {
  const statePath = path.join(dataDir, 'sync-state.json');
  const fallback = { version: 1, lastCheckedAt: null, lastSyncedAt: null, items: {} };
  if (!existsSync(statePath)) return fallback;
  try {
    const parsed = JSON.parse(readFileSync(statePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || typeof parsed.items !== 'object' || Array.isArray(parsed.items)) {
      return fallback;
    }
    return {
      version: 1,
      lastCheckedAt: parsed.lastCheckedAt ?? null,
      lastSyncedAt: parsed.lastSyncedAt ?? null,
      items: parsed.items,
    };
  } catch {
    return fallback;
  }
}

function saveSyncState(dataDir, state) {
  writeFileAtomic(path.join(dataDir, 'sync-state.json'), JSON.stringify(state, null, 2));
}

export function discoverCodexMemories(codexHome, { memoryLimit = 30 } = {}) {
  const memoriesDir = path.join(codexHome, 'memories');
  if (!existsSync(memoriesDir)) return { available: false, memories: [] };

  const memories = [];
  const fixedEntries = [
    { key: 'memory:summary', subtype: 'summary', file: 'memory_summary.md', title: 'Codex 全局记忆摘要 (memory_summary.md)' },
    { key: 'memory:full', subtype: 'full', file: 'MEMORY.md', title: 'Codex 完整记忆档案 (MEMORY.md)' },
  ];

  for (const entry of fixedEntries) {
    const fullPath = path.join(memoriesDir, entry.file);
    if (!existsSync(fullPath)) continue;
    try {
      const stat = statSync(fullPath);
      if (!stat.isFile()) continue;
      const content = readFileSync(fullPath, 'utf8');
      memories.push({
        key: entry.key,
        kind: 'memory',
        subtype: entry.subtype,
        title: entry.title,
        workspace: null,
        threadId: null,
        updatedAt: Math.floor(stat.mtimeMs / 1000),
        sizeBytes: Buffer.byteLength(content, 'utf8'),
        contentHash: sha256Hex(content),
      });
    } catch {
      // Skip unreadable file.
    }
  }

  const rolloutDir = path.join(memoriesDir, 'rollout_summaries');
  if (existsSync(rolloutDir)) {
    let files = [];
    try {
      files = readdirSync(rolloutDir, { withFileTypes: true })
        .filter(d => d.isFile() && d.name.endsWith('.md'))
        .map(d => {
          const fullPath = path.join(rolloutDir, d.name);
          const stat = statSync(fullPath);
          return { name: d.name, fullPath, mtimeMs: stat.mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs)
        .slice(0, memoryLimit);
    } catch {
      files = [];
    }

    for (const file of files) {
      try {
        const content = readFileSync(file.fullPath, 'utf8');
        const meta = parseRolloutSummaryMeta(content, file.name, file.mtimeMs);
        memories.push({
          key: `memory:rollout:${file.name}`,
          kind: 'memory',
          subtype: 'rollout',
          title: meta.title,
          workspace: meta.workspace,
          threadId: meta.threadId,
          updatedAt: meta.updatedAt,
          sizeBytes: Buffer.byteLength(content, 'utf8'),
          contentHash: sha256Hex(content),
        });
      } catch {
        // Skip unreadable rollout summary.
      }
    }
  }

  return { available: memories.length > 0 || existsSync(memoriesDir), memories };
}

function classifyItemStatus(item, prev) {
  if (!prev) return 'new';
  const prevTs = toEpochSeconds(prev.sourceUpdatedAt);
  const nextTs = toEpochSeconds(item.updatedAt);
  if (nextTs - prevTs > 1) return 'updated';
  if (item.kind === 'memory' && item.contentHash && prev.contentHash && item.contentHash !== prev.contentHash) {
    return 'updated';
  }
  return 'synced';
}

function safeArchiveFileName(key) {
  if (key === 'memory:summary') return 'memory_summary.md';
  if (key === 'memory:full') return 'MEMORY.md';
  if (key.startsWith('memory:rollout:')) return key.slice('memory:rollout:'.length);
  return `${key.replace(/[^a-z0-9._-]+/gi, '_')}.md`;
}

function formatIsoTime(epochSeconds) {
  if (!epochSeconds) return '未知';
  try {
    return new Date(toEpochSeconds(epochSeconds) * 1000).toISOString();
  } catch {
    return String(epochSeconds);
  }
}

function renderSessionMarkdown(meta, turnsResult) {
  const lines = [
    `# ${meta.title || `Codex 会话 ${meta.id}`}`,
    '',
    `- 会话 ID: \`${meta.id}\``,
    `- 工作目录: \`${meta.workspace || ''}\``,
    `- 更新时间: ${formatIsoTime(meta.updatedAt)}`,
  ];
  if (meta.gitBranch) lines.push(`- Git 分支: \`${meta.gitBranch}\``);
  if (turnsResult.summary?.filesChanged?.length) {
    lines.push(`- 改动文件 (${turnsResult.summary.filesChanged.length}): ${turnsResult.summary.filesChanged.map(f => `\`${f}\``).join(', ')}`);
  }
  if (turnsResult.summary?.commandCount) {
    lines.push(`- 执行命令: ${turnsResult.summary.commandCount} 次 (失败 ${turnsResult.summary.failedCommandCount} 次)`);
  }
  lines.push('');

  for (const turn of turnsResult.turns ?? []) {
    lines.push(`## 轮次 ${turn.id}`, '');
    for (const msg of turn.messages ?? []) {
      lines.push(`### ${msg.role === 'user' ? '用户' : 'Codex'}`, '', msg.text, '');
    }
    if (Array.isArray(turn.actions) && turn.actions.length > 0) {
      lines.push('### 执行动作', '');
      for (const action of turn.actions) {
        if (action.type === 'fileChange') {
          const files = (action.files ?? []).map(f => `${f.kind || 'edit'}:${f.path}`).join(', ');
          lines.push(`- [fileChange] ${files}`);
        } else if (action.type === 'commandExecution') {
          lines.push(`- [commandExecution] \`${action.command}\` (exit: ${action.exitCode ?? 'n/a'})`);
          if (action.outputExcerpt) lines.push(`  > ${action.outputExcerpt.replace(/\r?\n/g, ' ')}`);
        } else if (action.type === 'mcpToolCall') {
          lines.push(`- [mcpToolCall] ${action.server}.${action.tool} (${action.status})`);
        } else if (action.type === 'webSearch') {
          lines.push(`- [webSearch] ${action.query}`);
        }
      }
      lines.push('');
    }
  }
  return lines.join('\n');
}

function buildRuleMarkdown(items, dataDir, { scopeLabel, includeSummaryContent = true }) {
  const headerLines = [
    `# 已同步的 Codex 记忆与会话参考 (${scopeLabel})`,
    '',
    '> 注意：以下内容来自本机 Codex 历史记忆与会话同步，仅作上下文参考。请始终以当前用户指令和本地代码实际状态为准。',
    '',
  ];
  let budget = MAX_RULE_BYTES;
  const sections = [];

  const headerText = headerLines.join('\n');
  budget -= Buffer.byteLength(headerText, 'utf8');
  sections.push(headerText);

  const summaryItem = includeSummaryContent ? items.find(item => item.key === 'memory:summary') : null;
  if (summaryItem?.archivePath && existsSync(summaryItem.archivePath)) {
    try {
      const rawSummary = readFileSync(summaryItem.archivePath, 'utf8').trim();
      const summaryHeader = '## Codex 全局记忆摘要 (memory_summary.md)\n\n';
      const maxBodyBytes = Math.min(MAX_SUMMARY_SECTION_BYTES, Math.max(0, budget - Buffer.byteLength(summaryHeader, 'utf8') - 200));
      if (maxBodyBytes > 200) {
        const clippedSummary = truncateUtf8ByLines(rawSummary, maxBodyBytes);
        const block = `${summaryHeader}${clippedSummary}\n\n`;
        const blockBytes = Buffer.byteLength(block, 'utf8');
        if (blockBytes <= budget) {
          sections.push(block);
          budget -= blockBytes;
        }
      }
    } catch {
      // Ignore unreadable archive file.
    }
  }

  const rolloutItems = items
    .filter(item => item.kind === 'memory' && item.subtype === 'rollout')
    .sort((a, b) => (b.sourceUpdatedAt ?? 0) - (a.sourceUpdatedAt ?? 0));

  if (rolloutItems.length > 0 && budget > 300) {
    const title = '## 最近同步的 Codex 任务记忆\n\n';
    const titleBytes = Buffer.byteLength(title, 'utf8');
    if (titleBytes < budget) {
      sections.push(title);
      budget -= titleBytes;
      for (const item of rolloutItems.slice(0, 15)) {
        const entry = [
          `- **${item.title || item.key}** (${formatIsoTime(item.sourceUpdatedAt)})`,
          item.workspace ? `  - 目录: \`${item.workspace}\`` : null,
          item.summaryExcerpt ? `  - 摘要: ${item.summaryExcerpt.slice(0, 260)}` : null,
          item.archivePath ? `  - 归档: \`${item.archivePath}\`` : null,
        ].filter(Boolean).join('\n') + '\n';
        const entryBytes = Buffer.byteLength(entry, 'utf8');
        if (entryBytes > budget) break;
        sections.push(entry);
        budget -= entryBytes;
      }
      if (budget > 2) {
        sections.push('\n');
        budget -= 1;
      }
    }
  }

  const sessionItems = items
    .filter(item => item.kind === 'session')
    .sort((a, b) => (b.sourceUpdatedAt ?? 0) - (a.sourceUpdatedAt ?? 0));

  if (sessionItems.length > 0 && budget > 300) {
    const title = '## 最近同步的 Codex 会话记录\n\n';
    const titleBytes = Buffer.byteLength(title, 'utf8');
    if (titleBytes < budget) {
      sections.push(title);
      budget -= titleBytes;
      for (const item of sessionItems.slice(0, 15)) {
        const filesNote = item.filesChanged?.length ? `  - 改动文件: ${item.filesChanged.slice(0, 8).join(', ')}\n` : '';
        const entry = [
          `- **${item.title || item.threadId || item.key}** (\`${item.threadId || ''}\`, ${formatIsoTime(item.sourceUpdatedAt)})`,
          item.workspace ? `  - 目录: \`${item.workspace}\`` : null,
          filesNote ? filesNote.trimEnd() : null,
          item.summaryExcerpt ? `  - 摘要: ${item.summaryExcerpt.slice(0, 260)}` : null,
          item.archivePath ? `  - 归档: \`${item.archivePath}\`` : null,
        ].filter(Boolean).join('\n') + '\n';
        const entryBytes = Buffer.byteLength(entry, 'utf8');
        if (entryBytes > budget) break;
        sections.push(entry);
        budget -= entryBytes;
      }
    }
  }

  const footer = `\n<!-- synced-index: ${path.join(dataDir, 'synced-index.md')} -->\n`;
  if (Buffer.byteLength(footer, 'utf8') <= budget) sections.push(footer);

  return truncateUtf8ByLines(sections.join(''), MAX_RULE_BYTES);
}

function buildSyncedIndexMarkdown(state) {
  const allItems = Object.values(state.items ?? {}).sort((a, b) => (b.syncedAt ?? 0) - (a.syncedAt ?? 0));
  const lines = [
    '# Codex 已同步记忆与会话索引',
    '',
    `- 最近同步时间: ${formatIsoTime(state.lastSyncedAt)}`,
    `- 已同步条目总数: ${allItems.length}`,
    '',
  ];
  for (const item of allItems) {
    lines.push(`- [${item.kind === 'memory' ? '记忆' : '会话'}] **${item.title || item.key}** (\`${item.key}\`)`);
    if (item.workspace) lines.push(`  - 工作目录: \`${item.workspace}\``);
    lines.push(`  - 源更新时间: ${formatIsoTime(item.sourceUpdatedAt)} | 归档路径: \`${item.archivePath}\``);
  }
  return lines.join('\n');
}

function buildContextDigest(syncedItems) {
  const lines = [
    `# 本次已同步的 Codex 记忆与会话 (${syncedItems.length} 项)`,
    '',
  ];
  for (const item of syncedItems) {
    lines.push(`- **[${item.kind === 'memory' ? '记忆' : '会话'}] ${item.title || item.key}**`);
    if (item.workspace) lines.push(`  - 工作目录: ${item.workspace}`);
    if (item.filesChanged?.length) lines.push(`  - 改动文件: ${item.filesChanged.slice(0, 10).join(', ')}`);
    if (item.summaryExcerpt) lines.push(`  - 摘要: ${item.summaryExcerpt}`);
    if (item.archivePath) lines.push(`  - 归档文件: ${item.archivePath}`);
  }
  return lines.join('\n').slice(0, MAX_CONTEXT_DIGEST_CHARS);
}

export function createSyncService({
  codexRequest,
  paths,
  allowed,
  isAllowedCandidate,
  resolveGit,
}) {
  async function createScopeMatcher(workspaceInput, { includeWorktrees = true, includeSubdirs = false } = {}) {
    if (workspaceInput === undefined || workspaceInput === null || workspaceInput === '') {
      return null;
    }
    const workspace = parseWorkspace(workspaceInput);
    if (allowed && !sameWorkspace(workspace, allowed)) {
      throw new Error('Only the configured workspace can be queried.');
    }
    if (allowed) {
      return buildWorkspaceMatcher(workspace, { includeWorktrees: false, includeSubdirs: false });
    }
    const gitContext = includeWorktrees ? await resolveGit(workspace) : undefined;
    return buildWorkspaceMatcher(workspace, { includeWorktrees, includeSubdirs, gitContext });
  }

  async function checkUpdates({
    workspace: workspaceInput,
    includeWorktrees = true,
    includeSubdirs = false,
    archived = false,
    memoryLimit = 30,
    sessionLimit = 30,
  } = {}) {
    if (typeof includeWorktrees !== 'boolean' || typeof includeSubdirs !== 'boolean' || typeof archived !== 'boolean') {
      throw new Error('includeWorktrees, includeSubdirs, and archived must be booleans.');
    }
    if (!Number.isInteger(memoryLimit) || memoryLimit < 1 || memoryLimit > 100) {
      throw new Error('memoryLimit must be an integer between 1 and 100.');
    }
    if (!Number.isInteger(sessionLimit) || sessionLimit < 1 || sessionLimit > 100) {
      throw new Error('sessionLimit must be an integer between 1 and 100.');
    }

    const effectiveWorkspace = workspaceInput !== undefined && workspaceInput !== '' ? workspaceInput : (allowed ?? undefined);
    const matcher = await createScopeMatcher(effectiveWorkspace, { includeWorktrees, includeSubdirs });
    const state = loadSyncState(paths.dataDir);
    const { available: codexMemoriesAvailable, memories } = discoverCodexMemories(paths.codexHome, { memoryLimit });

    const filteredMemories = memories.filter(mem => {
      if (mem.subtype === 'summary' || mem.subtype === 'full') {
        return !allowed;
      }
      if (!isAllowedCandidate(mem.workspace)) return false;
      if (matcher) {
        if (!mem.workspace) return false;
        return matcher.matches(mem.workspace);
      }
      return true;
    });

    const sessionList = [];
    if (!matcher || !matcher.needsClientScan) {
      const result = await codexRequest('thread/list', {
        limit: Math.min(30, sessionLimit),
        sortKey: 'updated_at',
        archived,
        ...(matcher ? { cwd: matcher.workspace } : (allowed ? { cwd: allowed } : {})),
      });
      for (const thread of result.data ?? []) {
        if (!isAllowedCandidate(thread.cwd)) continue;
        if (matcher && !matcher.matches(thread.cwd)) continue;
        sessionList.push(thread);
      }
    } else {
      let cursor;
      for (let page = 0; page < 4 && sessionList.length < sessionLimit; page += 1) {
        const result = await codexRequest('thread/list', {
          limit: 30,
          sortKey: 'updated_at',
          archived,
          ...(cursor ? { cursor } : {}),
        });
        for (const thread of result.data ?? []) {
          if (!isAllowedCandidate(thread.cwd) || !matcher.matches(thread.cwd)) continue;
          sessionList.push(thread);
          if (sessionList.length >= sessionLimit) break;
        }
        if (!result.nextCursor) break;
        cursor = result.nextCursor;
      }
    }

    const allItems = [];
    const syncedKeys = {};
    const counts = {
      totalUpdates: 0,
      newMemories: 0,
      updatedMemories: 0,
      newSessions: 0,
      updatedSessions: 0,
      syncedTotal: 0,
    };

    for (const mem of filteredMemories) {
      const status = classifyItemStatus(mem, state.items[mem.key]);
      syncedKeys[mem.key] = status;
      allItems.push({ ...mem, status });
      if (status === 'new') counts.newMemories += 1;
      else if (status === 'updated') counts.updatedMemories += 1;
      else counts.syncedTotal += 1;
    }

    for (const thread of sessionList.slice(0, sessionLimit)) {
      const meta = sessionMetadata(thread);
      const key = `session:${meta.id}`;
      const sessionItem = {
        key,
        kind: 'session',
        subtype: 'session',
        title: meta.title || `Codex 会话 ${meta.id.slice(0, 8)}`,
        workspace: meta.workspace,
        threadId: meta.id,
        gitBranch: meta.gitBranch ?? null,
        updatedAt: meta.updatedAt ?? 0,
      };
      const status = classifyItemStatus(sessionItem, state.items[key]);
      syncedKeys[key] = status;
      allItems.push({ ...sessionItem, status });
      if (status === 'new') counts.newSessions += 1;
      else if (status === 'updated') counts.updatedSessions += 1;
      else counts.syncedTotal += 1;
    }

    counts.totalUpdates = counts.newMemories + counts.updatedMemories + counts.newSessions + counts.updatedSessions;
    allItems.sort((a, b) => {
      const rank = status => (status === 'new' ? 0 : status === 'updated' ? 1 : 2);
      return rank(a.status) - rank(b.status) || toEpochSeconds(b.updatedAt) - toEpochSeconds(a.updatedAt);
    });

    const updates = allItems.filter(item => item.status !== 'synced');

    return {
      checkedAt: Math.floor(Date.now() / 1000),
      lastSyncedAt: state.lastSyncedAt,
      hasUpdates: counts.totalUpdates > 0,
      counts,
      codexMemoriesAvailable,
      updates,
      allItems,
      syncedKeys,
    };
  }

  async function syncRecords({
    items,
    syncAllUpdates = false,
    workspace: workspaceInput,
    includeWorktrees = true,
    includeSubdirs = false,
    sessionDetail = 'summary',
    writeGlobalRule = true,
    writeWorkspaceRule = false,
  } = {}) {
    if (typeof syncAllUpdates !== 'boolean' || typeof writeGlobalRule !== 'boolean' || typeof writeWorkspaceRule !== 'boolean') {
      throw new Error('syncAllUpdates, writeGlobalRule, and writeWorkspaceRule must be booleans.');
    }
    if (sessionDetail !== 'summary' && sessionDetail !== 'full') {
      throw new Error('sessionDetail must be "summary" or "full".');
    }

    let targets;
    if (syncAllUpdates) {
      const status = await checkUpdates({
        workspace: workspaceInput,
        includeWorktrees,
        includeSubdirs,
      });
      targets = status.updates.slice(0, 100).map(item => ({
        key: item.key,
        kind: item.kind,
        threadId: item.threadId ?? undefined,
        workspace: item.workspace ?? undefined,
        ...(typeof item.updatedAt === 'number' ? { updatedAt: item.updatedAt } : {}),
      }));
    } else {
      if (!Array.isArray(items) || items.length === 0 || items.length > 100) {
        throw new Error('items must be a non-empty array of 1 to 100 entries unless syncAllUpdates is true.');
      }
      targets = items;
    }

    const listUpdatedAtById = new Map();
    const needsListTimestamps = targets.some(t => t?.kind === 'session' && typeof t?.updatedAt !== 'number');
    if (needsListTimestamps) {
      let cursor;
      for (let page = 0; page < 4; page += 1) {
        try {
          const listRes = await codexRequest('thread/list', {
            limit: 30,
            sortKey: 'updated_at',
            ...(allowed ? { cwd: allowed } : {}),
            ...(cursor ? { cursor } : {}),
          });
          for (const thread of listRes.data ?? []) {
            if (thread?.id && typeof thread.updatedAt === 'number') {
              listUpdatedAtById.set(thread.id, thread.updatedAt);
            }
          }
          if (!listRes.nextCursor) break;
          cursor = listRes.nextCursor;
        } catch {
          break;
        }
      }
    }

    const state = loadSyncState(paths.dataDir);
    const nowSec = Math.floor(Date.now() / 1000);
    const synced = [];
    const failed = [];
    const touchedWorkspaces = new Map();

    for (const target of targets) {
      const kind = target?.kind;
      const key = target?.key;
      try {
        if (kind === 'memory') {
          if (typeof key !== 'string') throw new Error('Invalid Codex memory key.');
          const srcPath = resolveMemoryFilePath(paths.codexHome, key);
          if (!existsSync(srcPath)) throw new Error(`Memory file not found: ${key}`);
          const content = readFileSync(srcPath, 'utf8');
          const stat = statSync(srcPath);
          const contentHash = sha256Hex(content);
          const subtype = key === 'memory:summary' ? 'summary' : key === 'memory:full' ? 'full' : 'rollout';
          let title = subtype === 'summary'
            ? 'Codex 全局记忆摘要 (memory_summary.md)'
            : subtype === 'full'
              ? 'Codex 完整记忆档案 (MEMORY.md)'
              : key.slice('memory:rollout:'.length);
          let updatedAt = Math.floor(stat.mtimeMs / 1000);
          let itemWorkspace = null;
          let threadId = null;

          if (subtype === 'rollout') {
            const meta = parseRolloutSummaryMeta(content, path.basename(srcPath), stat.mtimeMs);
            title = meta.title;
            updatedAt = meta.updatedAt;
            itemWorkspace = meta.workspace;
            threadId = meta.threadId;
          }

          if (allowed) {
            if (subtype !== 'rollout' || !itemWorkspace || !sameWorkspace(itemWorkspace, allowed)) {
              throw new Error('Only the configured workspace can be queried.');
            }
          }

          const archivePath = path.join(paths.dataDir, 'memories', safeArchiveFileName(key));
          writeFileAtomic(archivePath, content);

          const record = {
            key,
            kind: 'memory',
            subtype,
            title,
            workspace: itemWorkspace,
            threadId,
            sourceUpdatedAt: updatedAt,
            contentHash,
            syncedAt: nowSec,
            archivePath,
            summaryExcerpt: extractExcerpt(content, 360),
            filesChanged: [],
          };
          state.items[key] = record;
          synced.push(record);
          if (itemWorkspace) touchedWorkspaces.set(normalizeWorkspaceKey(itemWorkspace), itemWorkspace);
        } else if (kind === 'session') {
          const threadId = target.threadId || (typeof key === 'string' && key.startsWith('session:') ? key.slice('session:'.length) : '');
          if (!threadId || !/^[a-z0-9_-]{1,200}$/i.test(threadId)) {
            throw new Error('Invalid Codex session id.');
          }
          const canonicalKey = `session:${threadId}`;
          const { thread } = await codexRequest('thread/read', { threadId });
          if (!thread?.cwd || !isAllowedCandidate(thread.cwd)) {
            throw new Error('This session does not belong to the configured workspace.');
          }
          const turnsRes = await codexRequest('thread/turns/list', {
            threadId,
            limit: sessionDetail === 'full' ? 12 : 6,
            itemsView: 'full',
            sortDirection: 'desc',
          });
          const meta = sessionMetadata(thread);
          const sourceUpdatedAt = Math.max(
            toEpochSeconds(meta.updatedAt),
            toEpochSeconds(target.updatedAt),
            toEpochSeconds(listUpdatedAtById.get(threadId)),
          ) || nowSec;
          const turnsResult = selectTurns(turnsRes.data ?? [], { includeActions: true });
          const markdown = renderSessionMarkdown({ ...meta, updatedAt: sourceUpdatedAt }, turnsResult);
          const archivePath = path.join(paths.dataDir, 'sessions', `${threadId}.md`);
          writeFileAtomic(archivePath, markdown);

          const lastAssistant = [...(turnsResult.turns ?? [])]
            .reverse()
            .flatMap(t => [...(t.messages ?? [])].reverse())
            .find(m => m.role === 'assistant');
          const lastUser = [...(turnsResult.turns ?? [])]
            .reverse()
            .flatMap(t => [...(t.messages ?? [])].reverse())
            .find(m => m.role === 'user');
          const excerptSource = lastAssistant?.text || lastUser?.text || meta.title || '';

          const record = {
            key: canonicalKey,
            kind: 'session',
            subtype: 'session',
            title: meta.title || `Codex 会话 ${threadId.slice(0, 8)}`,
            workspace: meta.workspace,
            threadId,
            sourceUpdatedAt,
            contentHash: sha256Hex(markdown),
            syncedAt: nowSec,
            archivePath,
            summaryExcerpt: excerptSource.replace(/\s+/g, ' ').trim().slice(0, 360),
            filesChanged: turnsResult.summary?.filesChanged ?? [],
          };
          state.items[canonicalKey] = record;
          synced.push(record);
          if (meta.workspace) touchedWorkspaces.set(normalizeWorkspaceKey(meta.workspace), meta.workspace);
        } else {
          throw new Error(`Unsupported sync item kind: ${String(kind)}`);
        }
      } catch (error) {
        failed.push({ key: key ?? null, kind: kind ?? null, error: error.message });
      }
    }

    if (synced.length > 0) {
      state.lastCheckedAt = nowSec;
      state.lastSyncedAt = nowSec;
      saveSyncState(paths.dataDir, state);
      writeFileAtomic(path.join(paths.dataDir, 'synced-index.md'), buildSyncedIndexMarkdown(state));
    }

    let globalRulePath = null;
    if (writeGlobalRule && synced.length > 0) {
      const allRecords = Object.values(state.items);
      const ruleText = buildRuleMarkdown(allRecords, paths.dataDir, {
        scopeLabel: '全局插件规则',
        includeSummaryContent: true,
      });
      globalRulePath = path.join(paths.pluginRoot, 'rules', 'AGENTS.md');
      writeFileAtomic(globalRulePath, ruleText);
    }

    const workspaceRulePaths = [];
    if (writeWorkspaceRule && synced.length > 0) {
      const allRecords = Object.values(state.items);
      for (const [, wsPath] of touchedWorkspaces) {
        if (!existsSync(wsPath)) continue;
        const wsItems = allRecords.filter(item => item.workspace && sameWorkspace(item.workspace, wsPath));
        if (wsItems.length === 0) continue;
        const wsRulePath = path.join(wsPath, '.agents', 'rules', 'codex-history-memory.md');
        const wsRuleText = buildRuleMarkdown(wsItems, paths.dataDir, {
          scopeLabel: path.basename(wsPath),
          includeSummaryContent: false,
        });
        writeFileAtomic(wsRulePath, wsRuleText);
        workspaceRulePaths.push(wsRulePath);
      }
    }

    const updateStatus = await checkUpdates({
      workspace: workspaceInput,
      includeWorktrees,
      includeSubdirs,
    });

    return {
      syncedAt: nowSec,
      syncedCount: synced.length,
      failedCount: failed.length,
      synced,
      failed,
      globalRulePath,
      workspaceRulePaths,
      contextDigest: buildContextDigest(synced),
      updateStatus,
    };
  }

  async function readSyncedMemory({ key, workspace: workspaceInput, limit = 20 } = {}) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
      throw new Error('limit must be an integer between 1 and 50.');
    }
    const state = loadSyncState(paths.dataDir);
    const effectiveWorkspace = workspaceInput !== undefined && workspaceInput !== '' ? parseWorkspace(workspaceInput) : null;
    if (effectiveWorkspace && allowed && !sameWorkspace(effectiveWorkspace, allowed)) {
      throw new Error('Only the configured workspace can be queried.');
    }

    if (key !== undefined) {
      if (typeof key !== 'string' || !key) throw new Error('Invalid synced item key.');
      const record = state.items[key];
      if (!record) throw new Error(`Synced record not found: ${key}`);
      if (allowed && (!record.workspace || !sameWorkspace(record.workspace, allowed))) {
        throw new Error('Only the configured workspace can be queried.');
      }
      if (!record.archivePath || !existsSync(record.archivePath)) {
        throw new Error(`Synced archive file missing for ${key}`);
      }
      const raw = readFileSync(record.archivePath, 'utf8');
      return {
        record,
        content: raw.slice(0, MAX_READ_ARCHIVE_CHARS),
        truncated: raw.length > MAX_READ_ARCHIVE_CHARS,
      };
    }

    const items = Object.values(state.items)
      .filter(item => {
        if (allowed && (!item.workspace || !sameWorkspace(item.workspace, allowed))) return false;
        if (effectiveWorkspace && (!item.workspace || !sameWorkspace(item.workspace, effectiveWorkspace))) return false;
        return true;
      })
      .sort((a, b) => (b.syncedAt ?? 0) - (a.syncedAt ?? 0))
      .slice(0, limit);

    return {
      lastSyncedAt: state.lastSyncedAt,
      totalSynced: items.length,
      items,
    };
  }

  return {
    check_codex_updates: checkUpdates,
    sync_codex_records: syncRecords,
    read_synced_codex_memory: readSyncedMemory,
  };
}
