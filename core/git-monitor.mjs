import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, watch } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { normalizeWorkspaceKey, parseWorkspace } from '../workspace.mjs';

const execFileAsync = promisify(execFile);

export const IGNORED_SYNC_PREFIXES = [
  '.agent-sync/',
  '.agents/rules/codravity-handoff.md',
  '.agents/rules/codex-history-memory.md',
  '.agents/skills/agent-sync/',
  '.git/',
  'node_modules/',
  'desktop/node_modules/',
  'dist/',
  'build/',
  '.cache/',
];

/**
 * Return true if a relative workspace path belongs to generated sync metadata or build/VCS internals.
 */
export function isIgnoredSyncPath(relPath) {
  if (typeof relPath !== 'string' || !relPath) return true;
  const normalized = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!normalized) return true;
  if (normalized === '.agent-sync' || normalized === '.agents/skills/agent-sync') return true;
  return IGNORED_SYNC_PREFIXES.some(prefix => normalized === prefix.replace(/\/$/, '') || normalized.startsWith(prefix));
}

const MAX_FILE_HASH_CACHE_ENTRIES = 4000;
const fileHashCache = new Map();

/**
 * Compute SHA-256 hex digest of a local file, or 'DELETED' / 'DIRECTORY' sentinel.
 */
export function hashFileContent(absPath) {
  if (!existsSync(absPath)) {
    fileHashCache.delete(absPath);
    return 'DELETED';
  }
  try {
    const stat = statSync(absPath);
    if (stat.isDirectory()) return 'DIRECTORY';
    if (stat.size > 5 * 1024 * 1024) return `LARGE:${stat.size}:${Math.floor(stat.mtimeMs)}`;
    const cached = fileHashCache.get(absPath);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return cached.hash;
    }
    const hash = createHash('sha256').update(readFileSync(absPath)).digest('hex');
    if (fileHashCache.size >= MAX_FILE_HASH_CACHE_ENTRIES) {
      const oldestKey = fileHashCache.keys().next().value;
      if (oldestKey !== undefined) fileHashCache.delete(oldestKey);
    }
    fileHashCache.set(absPath, { mtimeMs: stat.mtimeMs, size: stat.size, hash });
    return hash;
  } catch {
    return 'UNREADABLE';
  }
}

async function runHiddenGit(workspace, args) {
  const { stdout } = await execFileAsync('git', ['-C', workspace, ...args], {
    timeout: 4000,
    windowsHide: true,
    maxBuffer: 2 * 1024 * 1024,
  });
  return stdout;
}

function parseWorktreeDetails(porcelain) {
  const entries = [];
  let current = null;
  for (const rawLine of String(porcelain ?? '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      if (current?.workspace) entries.push(current);
      current = null;
      continue;
    }
    if (line.startsWith('worktree ')) {
      if (current?.workspace) entries.push(current);
      const ws = path.resolve(line.slice('worktree '.length).trim());
      current = { workspace: ws, branch: null, head: null, detached: false };
    } else if (current && line.startsWith('HEAD ')) {
      current.head = line.slice('HEAD '.length).trim();
    } else if (current && line.startsWith('branch ')) {
      current.branch = line.slice('branch '.length).trim().replace(/^refs\/heads\//, '');
    } else if (current && line === 'detached') {
      current.detached = true;
    }
  }
  if (current?.workspace) entries.push(current);
  return entries;
}

function parsePorcelainStatus(stdout, workspace, { skipHash = false, fastHashThreshold = 150 } = {}) {
  const entries = [];
  for (const rawLine of String(stdout ?? '').split(/\r?\n/)) {
    if (!rawLine || rawLine.length < 4) continue;
    const statusCode = rawLine.slice(0, 2);
    let relPath = rawLine.slice(3).trim();
    const renameIdx = relPath.indexOf(' -> ');
    if (renameIdx >= 0) relPath = relPath.slice(renameIdx + 4).trim();
    if (relPath.startsWith('"') && relPath.endsWith('"')) {
      relPath = relPath.slice(1, -1);
    }
    relPath = relPath.replace(/\\/g, '/');
    if (isIgnoredSyncPath(relPath)) continue;
    entries.push({
      relPath,
      absPath: path.resolve(workspace, relPath),
      gitStatus: statusCode.trim() || 'M',
    });
  }

  const useStatFingerprint = !skipHash && entries.length > fastHashThreshold;
  return entries.map(entry => {
    let mtimeMs = 0;
    let stat = null;
    try {
      if (existsSync(entry.absPath)) {
        stat = statSync(entry.absPath);
        mtimeMs = stat.mtimeMs;
      }
    } catch {
      // Ignore stat error.
    }

    let sha256 = '';
    if (!skipHash) {
      if (!stat) sha256 = 'DELETED';
      else if (stat.isDirectory()) sha256 = 'DIRECTORY';
      else if (useStatFingerprint) sha256 = `STAT:${stat.size}:${Math.floor(stat.mtimeMs)}`;
      else sha256 = hashFileContent(entry.absPath);
    }

    return {
      relPath: entry.relPath,
      absPath: entry.absPath,
      gitStatus: entry.gitStatus,
      sha256,
      mtimeMs,
    };
  });
}

/**
 * Inspect Git status, branch, sibling worktrees, file fingerprints, and diff stats silently (windowsHide: true).
 */
export async function inspectWorkspaceChanges(workspaceInput, { lightweight = false, skipHash = false } = {}) {
  const workspace = parseWorkspace(workspaceInput);
  if (!existsSync(workspace)) {
    return {
      workspace,
      exists: false,
      isGitRepo: false,
      gitRoot: null,
      branch: null,
      worktrees: [],
      changedFiles: [],
      diffStat: '',
      recentCommits: [],
      changeFingerprint: 'missing',
    };
  }

  let isGitRepo = false;
  let gitRoot = null;
  let branch = null;
  let worktrees = [];
  let changedFiles = [];
  let diffStat = '';
  let recentCommits = [];

  try {
    const top = (await runHiddenGit(workspace, ['rev-parse', '--show-toplevel'])).trim();
    if (top) {
      isGitRepo = true;
      gitRoot = path.resolve(top);
    }
  } catch {
    isGitRepo = false;
  }

  if (isGitRepo) {
    const [branchRes, wtRes, statusRes, diffRes, logRes] = await Promise.all([
      runHiddenGit(workspace, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => ''),
      runHiddenGit(workspace, ['worktree', 'list', '--porcelain']).catch(() => null),
      runHiddenGit(workspace, ['status', '--porcelain=v1', '-uall']).catch(() => ''),
      lightweight ? Promise.resolve('') : runHiddenGit(workspace, ['diff', '--stat']).catch(() => ''),
      lightweight ? Promise.resolve('') : runHiddenGit(workspace, ['log', '-n', '5', '--oneline']).catch(() => ''),
    ]);

    branch = branchRes.trim() || null;
    worktrees = wtRes !== null
      ? parseWorktreeDetails(wtRes)
      : [{ workspace, branch, head: null, detached: false }];
    changedFiles = parsePorcelainStatus(statusRes, workspace, { skipHash });
    diffStat = diffRes.trim();
    recentCommits = logRes
      ? logRes.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
      : [];
  }

  const fpSource = changedFiles
    .slice()
    .sort((a, b) => a.relPath.localeCompare(b.relPath))
    .map(f => `${f.relPath}:${f.gitStatus}:${f.sha256}`)
    .join('\n');
  const changeFingerprint = fpSource
    ? createHash('sha256').update(fpSource).digest('hex').slice(0, 16)
    : `clean:${branch || 'nogit'}`;

  return {
    workspace,
    exists: true,
    isGitRepo,
    gitRoot,
    branch,
    worktrees,
    changedFiles,
    diffStat,
    recentCommits,
    changeFingerprint,
  };
}

/**
 * Compare changed files between a source worktree and a target worktree, detecting branch drift.
 */
export async function checkCrossWorktreeStatus(sourceWorkspace, targetWorkspace, relPaths = []) {
  const srcInfo = await inspectWorkspaceChanges(sourceWorkspace);
  const dstInfo = await inspectWorkspaceChanges(targetWorkspace);
  const isCrossWorktree = normalizeWorkspaceKey(srcInfo.workspace) !== normalizeWorkspaceKey(dstInfo.workspace);
  const sameBranch = Boolean(srcInfo.branch && dstInfo.branch && srcInfo.branch === dstInfo.branch);

  const matchingFiles = [];
  const differingFiles = [];
  const missingFiles = [];

  for (const rel of relPaths) {
    if (isIgnoredSyncPath(rel)) continue;
    const srcFile = path.resolve(srcInfo.workspace, rel);
    const dstFile = path.resolve(dstInfo.workspace, rel);
    const srcHash = hashFileContent(srcFile);
    if (!existsSync(dstFile)) {
      missingFiles.push(rel);
      continue;
    }
    const dstHash = hashFileContent(dstFile);
    if (srcHash === dstHash) matchingFiles.push(rel);
    else differingFiles.push(rel);
  }

  let warning = null;
  if (isCrossWorktree && !sameBranch) {
    warning = `跨 worktree 交接提示：源分支为 ${srcInfo.branch || '未知'}，目标端当前分支为 ${dstInfo.branch || '未知'}；目标工作区有 ${missingFiles.length} 个文件缺失、${differingFiles.length} 个文件内容不同，请勿将源分支改动直接当成目标端当前状态。`;
  }

  return {
    isCrossWorktree,
    sameBranch,
    sourceWorkspace: srcInfo.workspace,
    targetWorkspace: dstInfo.workspace,
    sourceBranch: srcInfo.branch,
    targetBranch: dstInfo.branch,
    matchingFiles,
    differingFiles,
    missingFiles,
    warning,
  };
}

/**
 * Debounced recursive filesystem watcher across active project directories, ignoring sync artifacts.
 */
export function createWorkspaceWatcher(onChange, { debounceMs = 500 } = {}) {
  const watchers = new Map();
  const timers = new Map();

  function trigger(workspace, filename) {
    if (filename && isIgnoredSyncPath(String(filename))) return;
    const key = normalizeWorkspaceKey(workspace);
    const prev = timers.get(key);
    if (prev) clearTimeout(prev);
    const timer = setTimeout(() => {
      timers.delete(key);
      onChange({ workspace, filename: filename ? String(filename) : null });
    }, debounceMs);
    timer.unref?.();
    timers.set(key, timer);
  }

  function setWorkspaces(workspacePaths) {
    const wanted = new Map();
    for (const raw of workspacePaths ?? []) {
      if (typeof raw !== 'string' || !existsSync(raw)) continue;
      const resolved = path.resolve(raw);
      wanted.set(normalizeWorkspaceKey(resolved), resolved);
    }

    for (const [key, entry] of watchers.entries()) {
      if (!wanted.has(key)) {
        entry.watcher.close();
        watchers.delete(key);
      }
    }

    for (const [key, ws] of wanted.entries()) {
      if (watchers.has(key)) continue;
      try {
        const w = watch(ws, { recursive: true }, (_eventType, filename) => trigger(ws, filename));
        w.on('error', () => {});
        watchers.set(key, { workspace: ws, watcher: w });
      } catch {
        // Ignore directories that cannot be watched recursively.
      }
    }
  }

  function close() {
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    for (const entry of watchers.values()) {
      try {
        entry.watcher.close();
      } catch {
        // Ignore close errors.
      }
    }
    watchers.clear();
  }

  return { setWorkspaces, close };
}
