import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { listAntigravitySessions, readHookEvents } from '../core/antigravity-reader.mjs';
import { attributeWorkspaceChanges, summarizeWorkspaceBridgeStatus } from '../core/attribution.mjs';
import {
  dedupeCodexMemories,
  discoverCodexMemories,
  parseRolloutSummaryMeta,
  resolveMemoryFilePath,
} from '../core/codex-memories.mjs';
import { checkCrossWorktreeStatus, inspectWorkspaceChanges } from '../core/git-monitor.mjs';
import { executeHandoffSync, readHandoffHistory } from '../core/handoff-engine.mjs';
import {
  HOOK_NAME,
  installCodravityIntegrations,
  isAntigravityHookConfigured,
} from '../scripts/install-integrations.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function runGit(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test User',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test User',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  });
}

test('memories_v2 discovery, path safety, H2 fallback, and v1/v2 deduplication work cleanly', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'codex-v2-mem-'));
  try {
    const codexHome = path.join(root, 'codex');
    const v1Rollout = path.join(codexHome, 'memories', 'rollout_summaries');
    const v2Rollout = path.join(codexHome, 'memories_v2', 'rollout_summaries');
    mkdirSync(v1Rollout, { recursive: true });
    mkdirSync(v2Rollout, { recursive: true });

    writeFileSync(path.join(codexHome, 'memories_v2', 'memory_summary.md'), 'v2\n\n## User Profile\n\nUses Electron.\n', 'utf8');
    writeFileSync(
      path.join(v1Rollout, 'r1.md'),
      'thread_id: shared-v1-v2\nupdated_at: 2026-11-20T10:00:00+00:00\ncwd: /tmp/demo\n\n# V1 Older Title\n',
      'utf8',
    );
    writeFileSync(
      path.join(v2Rollout, 'r2.md'),
      'thread_id: shared-v1-v2\nupdated_at: 2026-11-26T10:00:00+00:00\ncwd: /tmp/demo\ngit_branch: feat/sync\n\n## V2 Newer H2 Title\nDetail body.\n',
      'utf8',
    );

    assert.ok(resolveMemoryFilePath(codexHome, 'memory:v2:summary').endsWith(path.join('memories_v2', 'memory_summary.md')));
    assert.ok(resolveMemoryFilePath(codexHome, 'memory:v2:rollout:r2.md').endsWith(path.join('memories_v2', 'rollout_summaries', 'r2.md')));
    assert.throws(() => resolveMemoryFilePath(codexHome, 'memory:v2:rollout:../escape.md'), /Invalid Codex memory/);

    const meta = parseRolloutSummaryMeta(readFileSync(path.join(v2Rollout, 'r2.md'), 'utf8'), 'r2.md', 1000);
    assert.equal(meta.title, 'V2 Newer H2 Title');
    assert.equal(meta.gitBranch, 'feat/sync');

    const discovered = discoverCodexMemories(codexHome);
    assert.equal(discovered.available, true);
    assert.ok(discovered.memories.some(m => m.key === 'memory:v2:summary'));
    assert.ok(discovered.memories.some(m => m.key === 'memory:v2:rollout:r2.md'));

    const deduped = dedupeCodexMemories(discovered.memories);
    const titles = deduped.map(m => m.title);
    assert.ok(titles.includes('V2 Newer H2 Title'));
    assert.ok(!titles.includes('V1 Older Title'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('antigravity-hook.mjs logs PostToolUse & Stop events, outputs {}, and ignores .agent-sync and codravity rule paths', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'agy-hook-test-'));
  try {
    const dataDir = path.join(root, 'data');
    const hookScript = path.join(repoRoot, 'scripts', 'antigravity-hook.mjs');
    const editedSrc = path.join(root, 'repo', 'src', 'export.ts');
    const ignoredHandoff = path.join(root, 'repo', '.agent-sync', 'handoff.md');
    const ignoredRule = path.join(root, 'repo', '.agents', 'rules', 'codravity-handoff.md');

    const runHook = payload => spawnSync(process.execPath, [hookScript], {
      input: JSON.stringify(payload),
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, CODRAVITY_DATA_DIR: dataDir },
    });

    const res1 = runHook({
      hookEventName: 'PostToolUse',
      conversationId: 'conv-123',
      workspacePaths: [path.join(root, 'repo')],
      lastUserInput: 'Fix CSV export',
      toolCall: { name: 'edit_file', args: { Path: editedSrc } },
    });
    assert.equal(res1.status, 0);
    assert.equal(res1.stdout.trim(), '{}');

    // Ignored sync and rule files must not emit edit records
    for (const ignoredTarget of [ignoredHandoff, ignoredRule]) {
      const ignoredRes = runHook({
        hookEventName: 'PostToolUse',
        conversationId: 'conv-123',
        workspacePaths: [path.join(root, 'repo')],
        toolCall: { name: 'write_file', args: { Path: ignoredTarget } },
      });
      assert.equal(ignoredRes.status, 0);
      assert.equal(ignoredRes.stdout.trim(), '{}');
    }

    const res3 = runHook({
      hookEventName: 'Stop',
      conversationId: 'conv-123',
      workspacePaths: [path.join(root, 'repo')],
      lastUserInput: 'Fix CSV export',
      terminationReason: 'NO_TOOL_CALL',
    });
    assert.equal(res3.status, 0);

    const events = readHookEvents({ dataDir, workspace: path.join(root, 'repo') });
    assert.equal(events.length, 2);
    assert.deepEqual(events.map(e => e.hookEventName).sort(), ['PostToolUse', 'Stop']);

    const sessions = listAntigravitySessions({
      dataDir,
      brainDir: path.join(root, 'no-brain'),
      workspace: path.join(root, 'repo'),
    });
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].id, 'conv-123');
    assert.ok(sessions[0].filesChanged.some(f => f.endsWith(path.join('src', 'export.ts'))));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('installCodravityIntegrations merges standalone hooks.json cleanly, removes stale tracker, and installs agent-sync skill', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'codravity-install-'));
  try {
    const geminiConfigDir = path.join(root, 'gemini-config');
    const codexSkillsDir = path.join(root, 'codex-skills');
    mkdirSync(geminiConfigDir, { recursive: true });

    const existingHooks = {
      'user-custom-lint': {
        PostToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: './lint.sh' }] }],
      },
      'agent-sync-tracker': {
        Stop: [{ type: 'command', command: 'node ./old.mjs' }],
      },
    };
    writeFileSync(path.join(geminiConfigDir, 'hooks.json'), JSON.stringify(existingHooks, null, 2), 'utf8');

    assert.equal(isAntigravityHookConfigured(geminiConfigDir), false);

    const res = installCodravityIntegrations({ repoRoot, geminiConfigDir, codexSkillsDir });
    assert.equal(res.ok, true);
    assert.equal(isAntigravityHookConfigured(geminiConfigDir), true);
    assert.ok(existsSync(res.hookScriptPath));
    assert.ok(existsSync(res.codexSkillPath));

    const merged = JSON.parse(readFileSync(res.hooksConfigPath, 'utf8'));
    assert.ok(merged['user-custom-lint']);
    assert.equal(merged['agent-sync-tracker'], undefined);
    assert.ok(merged[HOOK_NAME]);
    assert.equal(merged[HOOK_NAME].PostToolUse[0].hooks[0].command, 'node ./scripts/codravity-hook.mjs');
    assert.equal(merged[HOOK_NAME].Stop[0].command, 'node ./scripts/codravity-hook.mjs');
    assert.ok(readFileSync(res.codexSkillPath, 'utf8').includes('Codravity'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('bidirectional handoff sync attributes Codex, Antigravity, ambiguous edits, prevents loops, and checks cross-worktree drift', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'bidir-sync-git-'));
  const mainRepo = path.join(root, 'main-repo');
  const featureWt = path.join(root, 'feature-wt');

  try {
    mkdirSync(path.join(mainRepo, 'src'), { recursive: true });
    writeFileSync(path.join(mainRepo, 'src', 'app.js'), 'console.log("init");\n', 'utf8');
    writeFileSync(path.join(mainRepo, 'src', 'manual.js'), 'console.log("manual");\n', 'utf8');
    writeFileSync(path.join(mainRepo, 'src', 'shared.js'), 'console.log("shared");\n', 'utf8');

    runGit(mainRepo, ['init', '-b', 'main']);
    runGit(mainRepo, ['add', '.']);
    runGit(mainRepo, ['commit', '-m', 'init']);

    runGit(mainRepo, ['worktree', 'add', '-b', 'feat/ui', featureWt]);

    // 1) Codex modifies src/app.js -> attribute codex-to-antigravity
    writeFileSync(path.join(mainRepo, 'src', 'app.js'), 'console.log("codex fix");\n', 'utf8');
    const gitState1 = await inspectWorkspaceChanges(mainRepo);
    assert.equal(gitState1.changedFiles.length, 1);

    const codexSessions = [{
      id: 'codex-thr-1',
      agent: 'codex',
      title: 'Fix app startup',
      updatedAt: Math.floor(Date.now() / 1000),
      lastUserInput: 'Fix startup crash',
      summaryExcerpt: 'Fixed startup sequence in src/app.js.',
      filesChanged: ['src/app.js'],
      commands: [{ command: 'npm test', exitCode: 0 }],
    }];

    const attr1 = attributeWorkspaceChanges({
      workspace: mainRepo,
      changedFiles: gitState1.changedFiles,
      codexSessions,
      antigravitySessions: [],
    });
    assert.equal(attr1.readyCount, 1);
    assert.equal(attr1.cards[0].direction, 'codex-to-antigravity');

    const sync1 = executeHandoffSync({
      workspace: mainRepo,
      direction: attr1.cards[0].direction,
      session: attr1.cards[0].session,
      files: attr1.cards[0].files,
      branch: gitState1.branch,
      changeFingerprint: attr1.cards[0].changeFingerprint,
      verified: ['npm test passed'],
      todos: ['Check UI layout in Antigravity'],
    });
    assert.equal(sync1.synced, true);
    assert.ok(existsSync(sync1.handoffPath));
    assert.ok(existsSync(sync1.antigravityRulePath));
    assert.ok(sync1.antigravityRulePath.endsWith(path.join('.agents', 'rules', 'codravity-handoff.md')));

    // Loop prevention: .agent-sync/ and .agents/rules/codravity-handoff.md must be excluded from git changes
    const gitAfterSync = await inspectWorkspaceChanges(mainRepo);
    assert.equal(gitAfterSync.changedFiles.length, 1);
    assert.equal(gitAfterSync.changedFiles[0].relPath, 'src/app.js');

    // Idempotency: syncing identical fingerprint again skips duplicate
    const syncDup = executeHandoffSync({
      workspace: mainRepo,
      direction: attr1.cards[0].direction,
      session: attr1.cards[0].session,
      files: attr1.cards[0].files,
      branch: gitState1.branch,
      changeFingerprint: attr1.cards[0].changeFingerprint,
    });
    assert.equal(syncDup.synced, false);
    assert.equal(syncDup.skippedDuplicate, true);

    // 2) Antigravity modifies src/manual.js + both modify src/shared.js + unattributed edit on new file
    writeFileSync(path.join(mainRepo, 'src', 'manual.js'), 'console.log("agy edit");\n', 'utf8');
    writeFileSync(path.join(mainRepo, 'src', 'shared.js'), 'console.log("both edited");\n', 'utf8');
    writeFileSync(path.join(mainRepo, 'src', 'untracked-human.js'), 'export const x = 1;\n', 'utf8');

    const gitState2 = await inspectWorkspaceChanges(mainRepo);
    const agySessions = [{
      id: 'agy-conv-1',
      agent: 'antigravity',
      title: 'Update manual & shared UI',
      updatedAt: Math.floor(Date.now() / 1000),
      lastUserInput: 'Polish manual.js',
      summaryExcerpt: 'Updated manual.js and shared.js.',
      filesChanged: [path.join(mainRepo, 'src', 'manual.js'), path.join(mainRepo, 'src', 'shared.js')],
    }];
    codexSessions[0].filesChanged.push('src/shared.js');

    const attr2 = attributeWorkspaceChanges({
      workspace: mainRepo,
      changedFiles: gitState2.changedFiles,
      codexSessions,
      antigravitySessions: agySessions,
      lastByDirection: readHandoffHistory(mainRepo).lastByDirection,
    });

    const agyCard = attr2.cards.find(c => c.attribution === 'antigravity');
    assert.ok(agyCard);
    assert.equal(agyCard.direction, 'antigravity-to-codex');
    assert.equal(attr2.cards.some(c => c.id === 'ambiguous:both'), true);
    assert.equal(attr2.cards.some(c => c.id === 'ambiguous:manual'), true);

    const sync2 = executeHandoffSync({
      workspace: mainRepo,
      direction: agyCard.direction,
      session: agyCard.session,
      files: agyCard.files,
      branch: gitState2.branch,
      changeFingerprint: agyCard.changeFingerprint,
    });
    assert.equal(sync2.synced, true);
    assert.ok(readFileSync(sync2.handoffPath, 'utf8').includes('Codravity Handoff (Antigravity -> Codex)'));

    // 3) Cross-worktree drift check: main (src/app.js modified) -> feat/ui (still has old src/app.js)
    const wtStatus = await checkCrossWorktreeStatus(mainRepo, featureWt, ['src/app.js', 'src/untracked-human.js']);
    assert.equal(wtStatus.isCrossWorktree, true);
    assert.equal(wtStatus.sameBranch, false);
    assert.equal(wtStatus.sourceBranch, 'main');
    assert.equal(wtStatus.targetBranch, 'feat/ui');
    assert.deepEqual(wtStatus.differingFiles, ['src/app.js']);
    assert.deepEqual(wtStatus.missingFiles, ['src/untracked-human.js']);
    assert.ok(wtStatus.warning.includes('跨 worktree 交接提示'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('summarizeWorkspaceBridgeStatus reports last modifying agent and sync status across dirty and clean states', () => {
  const dirtyAgy = summarizeWorkspaceBridgeStatus({
    gitState: { changedFiles: [{ relPath: 'a.js' }] },
    attribution: {
      readyCount: 1,
      ambiguousCount: 0,
      cards: [{ attribution: 'antigravity', status: 'ready', session: { updatedAt: 200 } }],
    },
    hookEvents: [{ timestampMs: 250000 }],
  });
  assert.equal(dirtyAgy.lastModifiedAgent, 'antigravity');
  assert.equal(dirtyAgy.lastModifiedBy, 'Antigravity');
  assert.equal(dirtyAgy.syncStatus, 'pending');
  assert.equal(dirtyAgy.syncStatusLabel, '待同步');

  const dirtySynced = summarizeWorkspaceBridgeStatus({
    gitState: { changedFiles: [{ relPath: 'a.js' }] },
    attribution: {
      readyCount: 0,
      ambiguousCount: 0,
      cards: [{ attribution: 'codex', status: 'synced', session: { updatedAt: 300 } }],
    },
  });
  assert.equal(dirtySynced.lastModifiedAgent, 'codex');
  assert.equal(dirtySynced.syncStatus, 'synced');
  assert.equal(dirtySynced.syncStatusLabel, '已同步');

  const dirtyAmbiguous = summarizeWorkspaceBridgeStatus({
    gitState: { changedFiles: [{ relPath: 'b.js' }] },
    attribution: {
      readyCount: 0,
      ambiguousCount: 1,
      cards: [{ id: 'ambiguous:both', attribution: 'ambiguous', status: 'pending_confirmation' }],
    },
  });
  assert.equal(dirtyAmbiguous.lastModifiedAgent, 'both');
  assert.equal(dirtyAmbiguous.syncStatus, 'needs_confirmation');
  assert.equal(dirtyAmbiguous.syncStatusLabel, '待确认');

  const cleanUnsynced = summarizeWorkspaceBridgeStatus({
    gitState: { changedFiles: [] },
    codexSessions: [{ updatedAt: 500 }],
    antigravitySessions: [{ updatedAt: 400 }],
    handoff: { handoffExists: false, history: [] },
  });
  assert.equal(cleanUnsynced.lastModifiedAgent, 'codex');
  assert.equal(cleanUnsynced.syncStatus, 'unsynced');
  assert.equal(cleanUnsynced.syncStatusLabel, '未同步');

  const cleanSynced = summarizeWorkspaceBridgeStatus({
    gitState: { changedFiles: [] },
    handoff: { handoffExists: true, history: [{ sourceAgent: 'Antigravity', syncedAt: '2026-11-28T04:00:00Z' }] },
  });
  assert.equal(cleanSynced.lastModifiedAgent, 'antigravity');
  assert.equal(cleanSynced.syncStatus, 'synced');
});
