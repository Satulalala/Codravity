import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const GIT_CACHE_TTL_MS = 15000;
const GIT_CACHE_MAX_ENTRIES = 64;
const gitCache = new Map();

export function parseWorkspace(workspace) {
  if (typeof workspace !== 'string' || workspace.length > 4096 || workspace.includes('\0') || !path.isAbsolute(workspace)
      || (process.platform === 'win32' && !/^(?:[a-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/i.test(workspace))) {
    throw new Error('workspace must be an absolute local project path.');
  }
  return path.resolve(workspace);
}

export function normalizeWorkspaceKey(workspacePath) {
  const resolved = path.resolve(workspacePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function sameWorkspace(candidate, workspace) {
  if (typeof candidate !== 'string' || !path.isAbsolute(candidate)) return false;
  return normalizeWorkspaceKey(candidate) === normalizeWorkspaceKey(workspace);
}

export function isSubPath(candidate, parent) {
  if (typeof candidate !== 'string' || !path.isAbsolute(candidate)) return false;
  if (typeof parent !== 'string' || !path.isAbsolute(parent)) return false;
  const candidateKey = normalizeWorkspaceKey(candidate);
  const parentKey = normalizeWorkspaceKey(parent);
  if (candidateKey === parentKey) return false;
  const rel = path.relative(parentKey, candidateKey);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

export function parseGitWorktreePorcelain(stdout) {
  const worktrees = [];
  const seen = new Set();
  for (const line of String(stdout ?? '').split(/\r?\n/)) {
    if (!line.startsWith('worktree ')) continue;
    const rawPath = line.slice('worktree '.length).trim();
    if (!rawPath || !path.isAbsolute(rawPath)) continue;
    const resolved = path.resolve(rawPath);
    const key = normalizeWorkspaceKey(resolved);
    if (seen.has(key)) continue;
    seen.add(key);
    worktrees.push(resolved);
  }
  return worktrees;
}

export async function resolveGitContext(workspace) {
  const resolved = parseWorkspace(workspace);
  const key = normalizeWorkspaceKey(resolved);
  const cached = gitCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  let value = { gitRoot: null, worktrees: [] };
  try {
    const { stdout: topStdout } = await execFileAsync('git', ['-C', resolved, 'rev-parse', '--show-toplevel'], {
      timeout: 3000,
      windowsHide: true,
    });
    const topRaw = topStdout.trim();
    if (topRaw && path.isAbsolute(topRaw)) {
      const gitRoot = path.resolve(topRaw);
      let worktrees = [gitRoot];
      try {
        const { stdout: wtStdout } = await execFileAsync('git', ['-C', resolved, 'worktree', 'list', '--porcelain'], {
          timeout: 3000,
          windowsHide: true,
        });
        const parsed = parseGitWorktreePorcelain(wtStdout);
        if (parsed.length) worktrees = parsed;
      } catch {
        // Fallback to gitRoot alone when worktree list is unavailable.
      }
      value = { gitRoot, worktrees };
    }
  } catch {
    // Directory is missing, inaccessible, or not a git repository.
  }

  if (gitCache.size >= GIT_CACHE_MAX_ENTRIES) {
    const oldestKey = gitCache.keys().next().value;
    if (oldestKey !== undefined) gitCache.delete(oldestKey);
  }
  gitCache.set(key, { value, expiresAt: Date.now() + GIT_CACHE_TTL_MS });
  return value;
}

export function buildWorkspaceMatcher(workspace, { includeWorktrees = true, includeSubdirs = false, gitContext } = {}) {
  const resolved = parseWorkspace(workspace);
  const exactPaths = [resolved];
  const seenKeys = new Set([normalizeWorkspaceKey(resolved)]);

  if (includeWorktrees && gitContext) {
    const extraRoots = [gitContext.gitRoot, ...(gitContext.worktrees ?? [])].filter(Boolean);
    for (const root of extraRoots) {
      if (!path.isAbsolute(root)) continue;
      const normalized = path.resolve(root);
      const key = normalizeWorkspaceKey(normalized);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      exactPaths.push(normalized);
    }
  }

  const needsClientScan = includeSubdirs || exactPaths.length > 1;

  function matches(candidate) {
    if (typeof candidate !== 'string' || !path.isAbsolute(candidate)) return false;
    const candidateKey = normalizeWorkspaceKey(candidate);
    if (seenKeys.has(candidateKey)) return true;
    if (!includeSubdirs) return false;
    return exactPaths.some(root => isSubPath(candidate, root));
  }

  return { workspace: resolved, exactPaths, needsClientScan, matches };
}

export function findNearbyWorkspaces(threads, targetWorkspace, { allowedMatcher } = {}) {
  const resolvedTarget = parseWorkspace(targetWorkspace);
  const targetKey = normalizeWorkspaceKey(resolvedTarget);
  const targetBasename = path.basename(targetKey);
  const grouped = new Map();

  for (const thread of threads ?? []) {
    if (typeof thread?.cwd !== 'string' || !path.isAbsolute(thread.cwd)) continue;
    const candidate = path.resolve(thread.cwd);
    if (allowedMatcher && !allowedMatcher.matches(candidate)) continue;
    const key = normalizeWorkspaceKey(candidate);
    if (key === targetKey) continue;

    let relation = null;
    if (isSubPath(candidate, resolvedTarget)) relation = 'subdir';
    else if (isSubPath(resolvedTarget, candidate)) relation = 'parent';
    else if (targetBasename && path.basename(key) === targetBasename) relation = 'same_name';
    if (!relation) continue;

    const updatedAt = typeof thread.updatedAt === 'number' ? thread.updatedAt : 0;
    const existing = grouped.get(key);
    if (existing) {
      existing.sessionCount += 1;
      if (updatedAt > existing.latestUpdatedAt) existing.latestUpdatedAt = updatedAt;
    } else {
      grouped.set(key, {
        workspace: candidate,
        sessionCount: 1,
        latestUpdatedAt: updatedAt,
        relation,
      });
    }
  }

  return [...grouped.values()]
    .sort((a, b) => b.latestUpdatedAt - a.latestUpdatedAt || b.sessionCount - a.sessionCount)
    .slice(0, 5);
}
