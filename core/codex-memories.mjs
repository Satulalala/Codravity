import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { stripExtendedPathPrefix } from './fs-utils.mjs';

function validateRolloutBasename(basename) {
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
}

function resolveRolloutInDir(memoriesDir, basename) {
  validateRolloutBasename(basename);
  const rolloutDir = path.resolve(memoriesDir, 'rollout_summaries');
  const resolved = path.resolve(rolloutDir, basename);
  const parent = path.dirname(resolved);
  const inside = process.platform === 'win32'
    ? parent.toLowerCase() === rolloutDir.toLowerCase()
    : parent === rolloutDir;
  if (!inside) throw new Error('Invalid Codex memory path.');
  return resolved;
}

/**
 * Safely resolve a logical Codex memory key (`memory:summary`, `memory:v2:rollout:...`) to disk.
 */
export function resolveMemoryFilePath(codexHome, key) {
  const memoriesDir = path.resolve(codexHome, 'memories');
  const memoriesV2Dir = path.resolve(codexHome, 'memories_v2');
  if (key === 'memory:summary') return path.join(memoriesDir, 'memory_summary.md');
  if (key === 'memory:full') return path.join(memoriesDir, 'MEMORY.md');
  if (key === 'memory:v2:summary') return path.join(memoriesV2Dir, 'memory_summary.md');
  if (typeof key === 'string' && key.startsWith('memory:v2:rollout:')) {
    return resolveRolloutInDir(memoriesV2Dir, key.slice('memory:v2:rollout:'.length));
  }
  if (typeof key === 'string' && key.startsWith('memory:rollout:')) {
    return resolveRolloutInDir(memoriesDir, key.slice('memory:rollout:'.length));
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

/**
 * Parse frontmatter metadata and title (H1 with H2 fallback) from a Codex rollout summary file.
 */
export function parseRolloutSummaryMeta(content, filename, mtimeMs) {
  const lines = String(content ?? '').split(/\r?\n/).slice(0, 40);
  let threadId = null;
  let updatedAt = Math.floor(mtimeMs / 1000);
  let workspace = null;
  let gitBranch = null;
  let title = null;
  let fallbackH2 = null;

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
    } else if (!gitBranch && line.startsWith('git_branch:')) {
      const candidate = line.slice('git_branch:'.length).trim();
      if (candidate) gitBranch = candidate.slice(0, 200);
    } else if (!title && line.startsWith('# ')) {
      title = line.slice(2).trim().slice(0, 200);
    } else if (!fallbackH2 && line.startsWith('## ')) {
      const candidate = line.slice(3).trim().slice(0, 200);
      if (candidate && !/^preferences?|user profile|general tips$/i.test(candidate)) {
        fallbackH2 = candidate;
      }
    }
  }

  if (!title) title = fallbackH2;
  if (!title) {
    title = filename.replace(/^\d{4}-\d{2}-\d{2}T[\d-]+-[a-z0-9]+-/i, '').replace(/\.md$/i, '').replace(/_/g, ' ') || filename;
  }

  return { threadId, updatedAt, workspace, gitBranch, title };
}

function scanMemoryRoot(memoriesDir, { keyPrefix, titleSuffix = '', memoryLimit = 30 } = {}) {
  if (!existsSync(memoriesDir)) return { exists: false, memories: [] };

  const memories = [];
  const fixedEntries = [
    {
      key: `${keyPrefix}summary`,
      subtype: 'summary',
      file: 'memory_summary.md',
      title: `Codex 全局记忆摘要${titleSuffix} (memory_summary.md)`,
    },
    ...(keyPrefix === 'memory:'
      ? [{ key: 'memory:full', subtype: 'full', file: 'MEMORY.md', title: 'Codex 完整记忆档案 (MEMORY.md)' }]
      : []),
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
          key: `${keyPrefix}rollout:${file.name}`,
          kind: 'memory',
          subtype: 'rollout',
          title: meta.title,
          workspace: meta.workspace,
          threadId: meta.threadId,
          gitBranch: meta.gitBranch ?? null,
          updatedAt: meta.updatedAt,
          sizeBytes: Buffer.byteLength(content, 'utf8'),
          contentHash: sha256Hex(content),
        });
      } catch {
        // Skip unreadable rollout summary.
      }
    }
  }

  return { exists: true, memories };
}

/**
 * Discover Codex v2 (`memories_v2/`) and v1 (`memories/`) summaries under CODEX_HOME.
 */
export function discoverCodexMemories(codexHome, { memoryLimit = 30 } = {}) {
  const v1 = scanMemoryRoot(path.join(codexHome, 'memories'), { keyPrefix: 'memory:', memoryLimit });
  const v2 = scanMemoryRoot(path.join(codexHome, 'memories_v2'), { keyPrefix: 'memory:v2:', titleSuffix: ' v2', memoryLimit });
  const memories = [...v2.memories, ...v1.memories];
  return { available: memories.length > 0 || v1.exists || v2.exists, memories };
}

/**
 * Deduplicate memory entries by threadId, preferring memories_v2 over v1 and newer timestamps on ties.
 */
export function dedupeCodexMemories(memories) {
  const tierOf = item => (typeof item?.key === 'string' && item.key.startsWith('memory:v2:') ? 2 : 1);
  const byThread = new Map();

  for (const item of memories ?? []) {
    if (!item?.threadId) continue;
    const prev = byThread.get(item.threadId);
    if (!prev) {
      byThread.set(item.threadId, item);
      continue;
    }
    const nextTier = tierOf(item);
    const prevTier = tierOf(prev);
    if (nextTier > prevTier || (nextTier === prevTier && toEpochSeconds(item.updatedAt) > toEpochSeconds(prev.updatedAt))) {
      byThread.set(item.threadId, item);
    }
  }

  return (memories ?? [])
    .filter(item => !item?.threadId || byThread.get(item.threadId)?.key === item.key)
    .sort((a, b) => toEpochSeconds(b?.updatedAt) - toEpochSeconds(a?.updatedAt));
}
