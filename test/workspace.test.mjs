import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { isMainModule } from '../server.mjs';
import {
  buildWorkspaceMatcher,
  findNearbyWorkspaces,
  isSubPath,
  parseGitWorktreePorcelain,
  sameWorkspace,
} from '../workspace.mjs';

const root = process.platform === 'win32' ? 'D:\\Repo\\App' : '/repo/app';
const wt = process.platform === 'win32' ? 'D:\\Repo\\App-wt' : '/repo/app-wt';
const sub = process.platform === 'win32' ? 'D:\\Repo\\App\\packages\\api' : '/repo/app/packages/api';
const other = process.platform === 'win32' ? 'D:\\Repo\\Other' : '/repo/other';

test('parseGitWorktreePorcelain extracts deduplicated worktree paths', () => {
  const sample = process.platform === 'win32'
    ? 'worktree D:/Repo/App\nHEAD abc\n\nworktree D:/Repo/App-wt\nHEAD def\n\nworktree d:/repo/app\n'
    : 'worktree /repo/app\nHEAD abc\n\nworktree /repo/app-wt\nHEAD def\n\nworktree /repo/app\n';
  assert.deepEqual(parseGitWorktreePorcelain(sample), [root, wt]);
});

test('buildWorkspaceMatcher matches worktrees and subdirs according to flags', () => {
  const gitContext = { gitRoot: root, worktrees: [root, wt] };
  const wtMatcher = buildWorkspaceMatcher(root, { includeWorktrees: true, includeSubdirs: false, gitContext });
  assert.equal(wtMatcher.needsClientScan, true);
  assert.equal(wtMatcher.matches(root), true);
  assert.equal(wtMatcher.matches(wt), true);
  assert.equal(wtMatcher.matches(sub), false);
  assert.equal(wtMatcher.matches(other), false);

  const subMatcher = buildWorkspaceMatcher(root, { includeWorktrees: false, includeSubdirs: true, gitContext });
  assert.equal(subMatcher.needsClientScan, true);
  assert.equal(subMatcher.matches(sub), true);
  assert.equal(subMatcher.matches(wt), false);

  const exactMatcher = buildWorkspaceMatcher(root, { includeWorktrees: true, includeSubdirs: false, gitContext: { gitRoot: root, worktrees: [root] } });
  assert.equal(exactMatcher.needsClientScan, false);
});

test('isSubPath and sameWorkspace enforce directory boundaries', () => {
  assert.equal(sameWorkspace(root, root), true);
  assert.equal(isSubPath(sub, root), true);
  assert.equal(isSubPath(root, root), false);
  const siblingPrefix = process.platform === 'win32' ? 'D:\\Repo\\App2' : '/repo/app2';
  assert.equal(isSubPath(siblingPrefix, root), false);
});

test('findNearbyWorkspaces discovers subdir, parent, and same-basename workspaces', () => {
  const sameBasename = process.platform === 'win32' ? 'E:\\Backup\\App' : '/backup/app';
  const parentDir = process.platform === 'win32' ? 'D:\\Repo' : '/repo';
  const threads = [
    { cwd: sub, updatedAt: 300 },
    { cwd: parentDir, updatedAt: 200 },
    { cwd: sameBasename, updatedAt: 100 },
    { cwd: other, updatedAt: 999 },
  ];
  const nearby = findNearbyWorkspaces(threads, root);
  assert.deepEqual(nearby.map(item => [item.workspace, item.relation]), [
    [sub, 'subdir'],
    [parentDir, 'parent'],
    [sameBasename, 'same_name'],
  ]);
});

test('isMainModule handles resolved paths and Windows casing cleanly', () => {
  const serverPath = path.resolve('server.mjs');
  const url = pathToFileURL(serverPath).href;
  assert.equal(isMainModule(url, serverPath), true);
  assert.equal(isMainModule(url, ''), false);
  if (process.platform === 'win32') {
    const toggledCase = serverPath[0].toLowerCase() + serverPath.slice(1);
    assert.equal(isMainModule(url, toggledCase), true);
  }
});
