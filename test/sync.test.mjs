import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createHistoryTools } from '../server.mjs';
import {
  discoverCodexMemories,
  parseRolloutSummaryMeta,
  resolveMemoryFilePath,
  stripExtendedPathPrefix,
  truncateUtf8ByLines,
} from '../sync.mjs';

function makeTempEnv() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'codex-history-sync-test-'));
  const codexHome = path.join(root, 'codex');
  const dataDir = path.join(root, 'data');
  const pluginRoot = path.join(root, 'plugin');
  const projectA = path.join(root, 'proj-a');
  const projectB = path.join(root, 'proj-b');
  mkdirSync(path.join(codexHome, 'memories', 'rollout_summaries'), { recursive: true });
  mkdirSync(pluginRoot, { recursive: true });
  mkdirSync(projectA, { recursive: true });
  mkdirSync(projectB, { recursive: true });
  return {
    root,
    codexHome,
    dataDir,
    pluginRoot,
    projectA,
    projectB,
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

test('stripExtendedPathPrefix and parseRolloutSummaryMeta handle Windows extended-length paths', () => {
  assert.equal(stripExtendedPathPrefix('\\\\?\\D:\\Desktop\\NULL'), 'D:\\Desktop\\NULL');
  assert.equal(stripExtendedPathPrefix('\\\\?\\UNC\\server\\share\\proj'), '\\\\server\\share\\proj');

  const sample = [
    'thread_id: 01a21303-752d-75c0-921b-8d340e56e40e',
    'updated_at: 2026-11-25T14:03:56+00:00',
    `cwd: \\\\?\\${process.platform === 'win32' ? 'D:\\Project\\Demo' : '/tmp/demo'}`,
    '',
    '# Diagnosed build failure and added retry logic',
  ].join('\n');

  const meta = parseRolloutSummaryMeta(sample, 'rollout.md', 1000);
  assert.equal(meta.threadId, '01a21303-752d-75c0-921b-8d340e56e40e');
  assert.equal(meta.title, 'Diagnosed build failure and added retry logic');
  assert.equal(meta.workspace, path.resolve(process.platform === 'win32' ? 'D:\\Project\\Demo' : '/tmp/demo'));
  assert.equal(meta.updatedAt, Math.floor(Date.parse('2026-11-25T14:03:56+00:00') / 1000));
});

test('resolveMemoryFilePath rejects path traversal and non-md keys', () => {
  const codexHome = path.resolve(os.tmpdir(), 'fake-codex-home');
  assert.ok(resolveMemoryFilePath(codexHome, 'memory:summary').endsWith('memory_summary.md'));
  assert.ok(resolveMemoryFilePath(codexHome, 'memory:full').endsWith('MEMORY.md'));
  assert.ok(resolveMemoryFilePath(codexHome, 'memory:rollout:ok-file.md').endsWith('ok-file.md'));

  assert.throws(() => resolveMemoryFilePath(codexHome, 'memory:rollout:../secret.md'), /Invalid Codex memory/);
  assert.throws(() => resolveMemoryFilePath(codexHome, 'memory:rollout:sub/a.md'), /Invalid Codex memory/);
  assert.throws(() => resolveMemoryFilePath(codexHome, 'memory:rollout:a.txt'), /Invalid Codex memory/);
  assert.throws(() => resolveMemoryFilePath(codexHome, 'memory:other'), /Invalid Codex memory/);
});

test('truncateUtf8ByLines enforces strict UTF-8 byte budget for multi-byte Chinese text', () => {
  const lines = Array.from({ length: 40 }, (_, i) => `- 第 ${i + 1} 条中文记忆内容与文件路径记录`).join('\n');
  const clipped = truncateUtf8ByLines(lines, 500);
  assert.ok(Buffer.byteLength(clipped, 'utf8') <= 500);
  assert.ok(clipped.length > 0);
});

test('check_codex_updates, sync_codex_records, and read_synced_codex_memory detect updates and batch-sync cleanly', async () => {
  const env = makeTempEnv();
  try {
    writeFileSync(path.join(env.codexHome, 'memories', 'memory_summary.md'), '# User Profile\n\nPrefers TypeScript and concise plans.\n', 'utf8');
    writeFileSync(path.join(env.codexHome, 'memories', 'MEMORY.md'), '# Full Memory\n\nLonger memory notes.\n', 'utf8');
    const rolloutFile = '2026-11-26T10-00-00-abc-fix_auth.md';
    writeFileSync(
      path.join(env.codexHome, 'memories', 'rollout_summaries', rolloutFile),
      [
        'thread_id: thread-1',
        'updated_at: 2026-11-26T10:00:00+00:00',
        `cwd: \\\\?\\${env.projectA}`,
        '',
        '# Fixed OAuth refresh race in Project A',
        'Updated token cache locking.',
      ].join('\n'),
      'utf8',
    );

    const nowSec = Math.floor(Date.now() / 1000);
    let sessionUpdatedAt = nowSec - 100;
    const codexRequest = async (method, params) => {
      if (method === 'thread/list') {
        return {
          data: [
            { id: 'thread-1', name: 'Fix auth', cwd: env.projectA, updatedAt: sessionUpdatedAt },
            { id: 'thread-2', name: 'Other proj', cwd: env.projectB, updatedAt: nowSec - 50 },
          ],
        };
      }
      if (method === 'thread/read') {
        const cwd = params.threadId === 'thread-1' ? env.projectA : env.projectB;
        return { thread: { id: params.threadId, name: 'Fix auth', cwd, updatedAt: sessionUpdatedAt } };
      }
      if (method === 'thread/turns/list') {
        return {
          data: [
            {
              id: 'turn-1',
              items: [
                { type: 'userMessage', content: [{ type: 'text', text: 'Please fix OAuth refresh' }] },
                { type: 'fileChange', status: 'completed', changes: [{ path: 'src/auth.ts', kind: { type: 'update', move_path: null } }] },
                { type: 'agentMessage', text: 'Fixed token refresh lock in src/auth.ts.' },
              ],
            },
          ],
        };
      }
      throw new Error(`Unexpected method: ${method}`);
    };

    const tools = createHistoryTools(codexRequest, {
      dataDir: env.dataDir,
      pluginRoot: env.pluginRoot,
      codexHome: env.codexHome,
      resolveGitContext: async ws => ({ gitRoot: ws, worktrees: [ws] }),
    });

    const discovered = discoverCodexMemories(env.codexHome);
    assert.equal(discovered.available, true);
    assert.equal(discovered.memories.length, 3);

    const check1 = await tools.check_codex_updates({});
    assert.equal(check1.hasUpdates, true);
    assert.equal(check1.counts.newMemories, 3);
    assert.equal(check1.counts.newSessions, 2);
    assert.equal(check1.counts.totalUpdates, 5);

    const syncRes = await tools.sync_codex_records({
      items: [
        { key: 'memory:summary', kind: 'memory' },
        { key: `memory:rollout:${rolloutFile}`, kind: 'memory' },
        { key: 'session:thread-1', kind: 'session', threadId: 'thread-1' },
      ],
      writeGlobalRule: true,
      writeWorkspaceRule: true,
    });

    assert.equal(syncRes.syncedCount, 3);
    assert.equal(syncRes.failedCount, 0);
    assert.ok(existsSync(syncRes.globalRulePath));
    assert.equal(syncRes.workspaceRulePaths.length, 1);
    assert.ok(existsSync(syncRes.workspaceRulePaths[0]));

    const globalRule = readFileSync(syncRes.globalRulePath, 'utf8');
    assert.ok(!globalRule.startsWith('---'));
    assert.ok(Buffer.byteLength(globalRule, 'utf8') <= 20000);
    assert.ok(globalRule.includes('Prefers TypeScript'));
    assert.ok(globalRule.includes('Fixed OAuth refresh race in Project A'));

    const wsRule = readFileSync(syncRes.workspaceRulePaths[0], 'utf8');
    assert.ok(Buffer.byteLength(wsRule, 'utf8') <= 20000);
    assert.ok(wsRule.includes('src/auth.ts'));

    // Re-check: synced items are now marked 'synced', leaving only MEMORY.md and thread-2 as 'new'
    const check2 = await tools.check_codex_updates({});
    assert.equal(check2.syncedKeys['memory:summary'], 'synced');
    assert.equal(check2.syncedKeys['session:thread-1'], 'synced');
    assert.equal(check2.counts.syncedTotal, 3);
    assert.equal(check2.counts.totalUpdates, 2);

    // Modify memory_summary.md and bump session timestamp -> both become 'updated'
    writeFileSync(path.join(env.codexHome, 'memories', 'memory_summary.md'), '# User Profile\n\nUpdated preference note.\n', 'utf8');
    sessionUpdatedAt = nowSec;
    const check3 = await tools.check_codex_updates({});
    assert.equal(check3.syncedKeys['memory:summary'], 'updated');
    assert.equal(check3.syncedKeys['session:thread-1'], 'updated');

    // syncAllUpdates syncs all remaining new & updated records in one call
    const syncAllRes = await tools.sync_codex_records({ syncAllUpdates: true, writeGlobalRule: true });
    assert.equal(syncAllRes.syncedCount, 4);
    assert.equal(syncAllRes.updateStatus.hasUpdates, false);
    assert.equal(syncAllRes.updateStatus.counts.totalUpdates, 0);

    // read_synced_codex_memory lists & reads archives
    const listSynced = await tools.read_synced_codex_memory({});
    assert.equal(listSynced.totalSynced, 5);
    const readArchive = await tools.read_synced_codex_memory({ key: 'session:thread-1' });
    assert.ok(readArchive.content.includes('Fixed token refresh lock'));
  } finally {
    env.cleanup();
  }
});

test('sync respects CODEX_HISTORY_WORKSPACE restriction and global rule stays under 20KB with huge inputs', async () => {
  const env = makeTempEnv();
  try {
    writeFileSync(path.join(env.codexHome, 'memories', 'memory_summary.md'), `${'# Summary\n'}${'中文规则内容测试条目\n'.repeat(1500)}`, 'utf8');
    writeFileSync(
      path.join(env.codexHome, 'memories', 'rollout_summaries', 'a.md'),
      `thread_id: thread-a\nupdated_at: 2026-11-26T10:00:00+00:00\ncwd: ${env.projectA}\n\n# Project A work\n`,
      'utf8',
    );
    writeFileSync(
      path.join(env.codexHome, 'memories', 'rollout_summaries', 'b.md'),
      `thread_id: thread-b\nupdated_at: 2026-11-26T10:00:00+00:00\ncwd: ${env.projectB}\n\n# Project B work\n`,
      'utf8',
    );

    const codexRequest = async () => ({
      data: [
        { id: 'thread-a', name: 'A', cwd: env.projectA, updatedAt: 100 },
        { id: 'thread-b', name: 'B', cwd: env.projectB, updatedAt: 100 },
      ],
    });

    const lockedTools = createHistoryTools(codexRequest, {
      allowedWorkspace: env.projectA,
      dataDir: env.dataDir,
      pluginRoot: env.pluginRoot,
      codexHome: env.codexHome,
    });

    const updates = await lockedTools.check_codex_updates({});
    assert.equal(updates.allItems.some(i => i.key === 'memory:summary'), false);
    assert.equal(updates.allItems.some(i => i.key === 'memory:rollout:b.md'), false);
    assert.equal(updates.allItems.some(i => i.key === 'memory:rollout:a.md'), true);

    const blockedSync = await lockedTools.sync_codex_records({
      items: [{ key: 'memory:summary', kind: 'memory' }],
    });
    assert.equal(blockedSync.syncedCount, 0);
    assert.equal(blockedSync.failedCount, 1);

    // Unlocked tools syncing huge memory_summary.md still keeps rules/AGENTS.md <= 20,000 bytes
    const unlockedTools = createHistoryTools(codexRequest, {
      dataDir: env.dataDir,
      pluginRoot: env.pluginRoot,
      codexHome: env.codexHome,
    });
    const res = await unlockedTools.sync_codex_records({
      items: [{ key: 'memory:summary', kind: 'memory' }],
      writeGlobalRule: true,
    });
    assert.equal(res.syncedCount, 1);
    const bytes = Buffer.byteLength(readFileSync(res.globalRulePath, 'utf8'), 'utf8');
    assert.ok(bytes > 0 && bytes <= 20000);
  } finally {
    env.cleanup();
  }
});

test('session sync stays synced even when thread/list updatedAt is newer than thread/read updatedAt', async () => {
  const env = makeTempEnv();
  try {
    let listUpdatedAt = 2000;
    const readUpdatedAt = 1000;

    const codexRequest = async method => {
      if (method === 'thread/list') {
        return { data: [{ id: 'thread-drift', name: 'Drifted timestamp', cwd: env.projectA, updatedAt: listUpdatedAt }] };
      }
      if (method === 'thread/read') {
        return { thread: { id: 'thread-drift', name: 'Drifted timestamp', cwd: env.projectA, updatedAt: readUpdatedAt } };
      }
      if (method === 'thread/turns/list') {
        return { data: [{ id: 't1', items: [{ type: 'agentMessage', text: 'Done.' }] }] };
      }
      throw new Error(`Unexpected method: ${method}`);
    };

    const tools = createHistoryTools(codexRequest, {
      dataDir: env.dataDir,
      pluginRoot: env.pluginRoot,
      codexHome: env.codexHome,
      resolveGitContext: async ws => ({ gitRoot: ws, worktrees: [ws] }),
    });

    // Explicit sync without updatedAt on item should still pick up thread/list timestamp (2000)
    const explicitSync = await tools.sync_codex_records({
      items: [{ key: 'session:thread-drift', kind: 'session', threadId: 'thread-drift' }],
      writeGlobalRule: false,
    });
    assert.equal(explicitSync.syncedCount, 1);
    assert.equal(explicitSync.updateStatus.hasUpdates, false);
    assert.equal(explicitSync.updateStatus.syncedKeys['session:thread-drift'], 'synced');

    // Genuine future bump in thread/list flips back to 'updated'
    listUpdatedAt = 2500;
    const recheck = await tools.check_codex_updates({});
    assert.equal(recheck.hasUpdates, true);
    assert.equal(recheck.syncedKeys['session:thread-drift'], 'updated');

    // syncAllUpdates clears it again cleanly
    const syncAll = await tools.sync_codex_records({ syncAllUpdates: true, writeGlobalRule: false });
    assert.equal(syncAll.syncedCount, 1);
    assert.equal(syncAll.updateStatus.hasUpdates, false);
    assert.equal(syncAll.updateStatus.syncedKeys['session:thread-drift'], 'synced');
  } finally {
    env.cleanup();
  }
});
