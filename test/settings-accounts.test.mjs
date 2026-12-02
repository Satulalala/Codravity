import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  inspectAntigravityAccount,
  inspectCodexAccount,
  maskEmail,
  parseCodexConfigToml,
} from '../core/account-inspector.mjs';
import { parseAntigravityTranscript } from '../core/antigravity-reader.mjs';
import { createConsoleService } from '../core/console-service.mjs';
import { readHandoffHistory } from '../core/handoff-engine.mjs';
import { DEFAULT_SETTINGS, loadSettings, resetSettings, saveSettings } from '../core/settings-store.mjs';

function makeFakeJwt(claims) {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${header}.${payload}.sig`;
}

test('settings-store persists, normalizes invalid enums, and resets defaults', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'codravity-settings-'));
  try {
    const initial = loadSettings(root);
    assert.deepEqual(initial, DEFAULT_SETTINGS);

    const updated = saveSettings(root, {
      theme: 'dark',
      density: 'compact',
      sessionLimit: 20,
      maskAccountEmail: false,
      updateAntigravityRule: false,
      liveMonitorEnabled: false,
      liveMonitorIntervalSec: 5,
    });
    assert.equal(updated.theme, 'dark');
    assert.equal(updated.density, 'compact');
    assert.equal(updated.sessionLimit, 20);
    assert.equal(updated.maskAccountEmail, false);
    assert.equal(updated.updateAntigravityRule, false);
    assert.equal(updated.liveMonitorEnabled, false);
    assert.equal(updated.liveMonitorIntervalSec, 5);

    // Invalid enum values fall back to defaults cleanly
    const normalized = saveSettings(root, { theme: 'neon', sessionLimit: 999, liveMonitorIntervalSec: 999 });
    assert.equal(normalized.theme, 'light');
    assert.equal(normalized.sessionLimit, 15);
    assert.equal(normalized.liveMonitorIntervalSec, 3);
    assert.equal(normalized.density, 'compact');
    assert.equal(normalized.liveMonitorEnabled, false);

    const afterReset = resetSettings(root);
    assert.deepEqual(afterReset, DEFAULT_SETTINGS);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('account-inspector masks emails, parses config.toml, and never exposes raw tokens or API keys', () => {
  assert.equal(maskEmail('alice@example.com'), 'al***@example.com');
  assert.equal(maskEmail('a@b.com'), 'a***@b.com');
  assert.equal(maskEmail('invalid'), null);

  const parsedToml = parseCodexConfigToml([
    'model = "gpt-6.2-sol"',
    'model_reasoning_effort = "high"',
    'service_tier = "priority"',
    '[plugins."sample"]',
    'model = "should-ignore-section"',
  ].join('\n'));
  assert.deepEqual(parsedToml, {
    model: 'gpt-6.2-sol',
    reasoningEffort: 'high',
    serviceTier: 'priority',
  });

  const root = mkdtempSync(path.join(os.tmpdir(), 'codravity-acc-'));
  try {
    const codexHome = path.join(root, 'codex');
    const geminiConfigDir = path.join(root, 'gemini-config');
    const brainDir = path.join(root, 'brain');
    const dataDir = path.join(root, 'data');
    mkdirSync(codexHome, { recursive: true });
    mkdirSync(geminiConfigDir, { recursive: true });
    mkdirSync(path.join(brainDir, 'conv-1'), { recursive: true });
    mkdirSync(path.join(brainDir, 'tempmediaStorage'), { recursive: true });
    mkdirSync(dataDir, { recursive: true });

    const secretAccess = 'SECRET_ACCESS_TOKEN_SHOULD_NOT_LEAK';
    const secretApiKey = 'sk-secret-api-key-never-expose';
    const fakeIdToken = makeFakeJwt({
      name: 'Ada Lovelace',
      email: 'ada.lovelace@example.com',
      'https://api.openai.com/auth': { chatgpt_plan_type: 'plus' },
    });

    writeFileSync(path.join(codexHome, 'auth.json'), JSON.stringify({
      auth_mode: 'chatgpt',
      OPENAI_API_KEY: secretApiKey,
      last_refresh: '2026-11-27T01:00:00Z',
      tokens: {
        id_token: fakeIdToken,
        access_token: secretAccess,
      },
    }), 'utf8');
    writeFileSync(path.join(codexHome, 'config.toml'), 'model = "gpt-6.2-sol"\nmodel_reasoning_effort = "high"\n', 'utf8');
    writeFileSync(path.join(codexHome, 'version.json'), JSON.stringify({ latest_version: '0.146.0' }), 'utf8');

    const codexInfo = inspectCodexAccount({
      codexHome,
      codexConnected: true,
      codexSkillInstalled: true,
    });
    assert.equal(codexInfo.signedIn, true);
    assert.equal(codexInfo.name, 'Ada Lovelace');
    assert.equal(codexInfo.email, 'ada.lovelace@example.com');
    assert.equal(codexInfo.maskedEmail, 'ad***@example.com');
    assert.equal(codexInfo.plan, 'plus');
    assert.equal(codexInfo.model, 'gpt-6.2-sol');
    assert.equal(codexInfo.cliVersion, '0.146.0');
    assert.equal(codexInfo.hasApiKey, true);

    const serialized = JSON.stringify(codexInfo);
    assert.equal(serialized.includes(secretAccess), false);
    assert.equal(serialized.includes(secretApiKey), false);
    assert.equal(serialized.includes(fakeIdToken), false);

    writeFileSync(path.join(geminiConfigDir, 'config.json'), JSON.stringify({
      userSettings: { themeMode: 'THEME_MODE_INHERIT' },
      plugins: { one: {} },
    }), 'utf8');
    writeFileSync(path.join(dataDir, 'antigravity-events.jsonl'), '{"hookEventName":"Stop"}\n{"hookEventName":"PostToolUse"}\n', 'utf8');

    const agyInfo = inspectAntigravityAccount({
      geminiConfigDir,
      brainDir,
      dataDir,
      antigravityHookInstalled: true,
      projectCount: 3,
    });
    assert.equal(agyInfo.hookInstalled, true);
    assert.equal(agyInfo.projectCount, 3);
    assert.equal(agyInfo.brainSessionCount, 1);
    assert.equal(agyInfo.hookEventCount, 2);
    assert.equal(agyInfo.pluginsCount, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('console-service settings integrate with listRecentSessions and runSync', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'codravity-svc-'));
  try {
    const dataDir = path.join(root, 'data');
    const ws = path.join(root, 'repo');
    mkdirSync(ws, { recursive: true });
    writeFileSync(path.join(ws, 'app.js'), 'console.log(1);\n', 'utf8');

    const service = createConsoleService({
      dataDir,
      geminiConfigDir: path.join(root, 'gemini'),
      brainDir: path.join(root, 'brain'),
      codexHome: path.join(root, 'codex'),
      codexRequest: async method => {
        if (method === 'thread/list') {
          return {
            data: [{ id: 'thr-1', title: 'Recent Codex task', cwd: ws, updatedAt: 1700000100 }],
          };
        }
        return { data: [] };
      },
    });

    service.updateSettings({ updateAntigravityRule: false, skipDuplicateFingerprint: false, sessionLimit: 10 });
    assert.equal(service.getSettings().sessionLimit, 10);

    const recent = await service.listRecentSessions();
    assert.equal(recent.codexSessions.length, 1);
    assert.equal(recent.codexSessions[0].workspaceName, 'repo');

    const syncRes1 = await service.runSync({
      workspace: ws,
      direction: 'codex-to-antigravity',
      files: ['app.js'],
      changeFingerprint: 'fp-1',
    });
    assert.equal(syncRes1.synced, true);
    assert.equal(syncRes1.antigravityRulePath, null);

    // Since skipDuplicateFingerprint is false, same fingerprint runs again without skipping
    const syncRes2 = await service.runSync({
      workspace: ws,
      direction: 'codex-to-antigravity',
      files: ['app.js'],
      changeFingerprint: 'fp-1',
    });
    assert.equal(syncRes2.synced, true);
    assert.equal(syncRes2.skippedDuplicate, false);
    assert.ok(readFileSync(syncRes2.handoffPath, 'utf8').includes('Codravity Handoff'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function initTempGitRepo(dir, initialFiles) {
  mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, windowsHide: true });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, windowsHide: true });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir, windowsHide: true });
  for (const [rel, content] of Object.entries(initialFiles)) {
    const abs = path.join(dir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  execFileSync('git', ['add', '.'], { cwd: dir, windowsHide: true });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, windowsHide: true });
}

test('console-service syncAllRecent syncs both Antigravity and Codex updated workspaces and deduplicates on repeat', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'codravity-syncall-'));
  try {
    const dataDir = path.join(root, 'data');
    const brainDir = path.join(root, 'brain');
    const geminiConfigDir = path.join(root, 'gemini');
    const codexHome = path.join(root, 'codex');
    const wsAgy = path.join(root, 'repo-agy');
    const wsCodex = path.join(root, 'repo-codex');
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(brainDir, { recursive: true });
    mkdirSync(geminiConfigDir, { recursive: true });
    mkdirSync(codexHome, { recursive: true });

    initTempGitRepo(wsAgy, { 'src/agy.js': 'export const v = 1;\n' });
    initTempGitRepo(wsCodex, { 'src/codex.js': 'export const v = 1;\n' });

    // Antigravity edits wsAgy (logged via hook event)
    writeFileSync(path.join(wsAgy, 'src', 'agy.js'), 'export const v = 2;\n', 'utf8');
    const hookTs = Date.now();
    writeFileSync(
      path.join(dataDir, 'antigravity-events.jsonl'),
      JSON.stringify({
        timestampMs: hookTs,
        hookEventName: 'PostToolUse',
        conversationId: 'agy-conv-1',
        workspaceRoots: [wsAgy],
        editedFiles: [path.join(wsAgy, 'src', 'agy.js')],
        lastUserInput: 'Update agy module',
      }) + '\n',
      'utf8',
    );

    // Codex edits wsCodex (tracked via thread turns)
    writeFileSync(path.join(wsCodex, 'src', 'codex.js'), 'export const v = 2;\n', 'utf8');

    const service = createConsoleService({
      dataDir,
      brainDir,
      geminiConfigDir,
      codexHome,
      codexRequest: async (method, params) => {
        if (method === 'thread/list') {
          return {
            data: [{
              id: 'thr-codex-1',
              title: 'Update codex module',
              cwd: wsCodex,
              updatedAt: Math.floor(Date.now() / 1000),
            }],
          };
        }
        if (method === 'thread/turns/list' && params?.threadId === 'thr-codex-1') {
          return {
            data: [{
              id: 'turn-1',
              items: [
                { type: 'userMessage', content: [{ type: 'text', text: 'Update codex module' }] },
                { type: 'fileChange', changes: [{ path: path.join(wsCodex, 'src', 'codex.js') }] },
                { type: 'agentMessage', text: 'Updated codex.js to v2.' },
              ],
            }],
          };
        }
        return { data: [] };
      },
    });
    service.addProject(wsAgy);

    const first = await service.syncAllRecent();
    assert.equal(first.ok, true);
    assert.equal(first.totalChecked, 2);
    assert.equal(first.syncedCount, 2);
    assert.equal(first.skippedDuplicateCount, 0);

    const agyHist = readHandoffHistory(wsAgy);
    const codexHist = readHandoffHistory(wsCodex);
    assert.equal(agyHist.history[0]?.direction, 'antigravity-to-codex');
    assert.equal(codexHist.history[0]?.direction, 'codex-to-antigravity');

    const second = await service.syncAllRecent();
    assert.equal(second.ok, true);
    assert.equal(second.syncedCount, 0);
    assert.equal(second.skippedDuplicateCount, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('console-service getLiveSnapshot detects new hook and session log activity via updated signatures', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'codravity-live-'));
  try {
    const dataDir = path.join(root, 'data');
    const brainDir = path.join(root, 'brain');
    const ws = path.join(root, 'repo-live');
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(brainDir, { recursive: true });
    initTempGitRepo(ws, { 'index.js': 'console.log(1);\n' });

    let codexUpdatedAt = 1700000100;
    let codexTitle = 'Initial Codex session';
    const service = createConsoleService({
      dataDir,
      brainDir,
      geminiConfigDir: path.join(root, 'gemini'),
      codexHome: path.join(root, 'codex'),
      codexRequest: async method => {
        if (method === 'thread/list') {
          return { data: [{ id: 'thr-live', title: codexTitle, cwd: ws, updatedAt: codexUpdatedAt }] };
        }
        return { data: [] };
      },
    });
    service.addProject(ws);

    const snap1 = await service.getLiveSnapshot({ inspectedWorkspace: ws });
    assert.equal(snap1.codexSessions.length, 1);
    assert.equal(snap1.antigravitySessions.length, 0);

    // Simulate new Antigravity hook log & Codex thread update + workspace file edit
    writeFileSync(path.join(ws, 'index.js'), 'console.log(2);\n', 'utf8');
    writeFileSync(
      path.join(dataDir, 'antigravity-events.jsonl'),
      JSON.stringify({
        timestampMs: Date.now(),
        hookEventName: 'Stop',
        conversationId: 'agy-live-1',
        workspaceRoots: [ws],
        editedFiles: [path.join(ws, 'index.js')],
        lastUserInput: 'Live edited index.js',
      }) + '\n',
      'utf8',
    );
    codexUpdatedAt = 1700000999;
    codexTitle = 'Updated Codex session';

    const snap2 = await service.getLiveSnapshot({ inspectedWorkspace: ws });
    assert.notEqual(snap2.codexSignature, snap1.codexSignature);
    assert.notEqual(snap2.projectSignature, snap1.projectSignature);
    assert.equal(snap2.projectDetail.hookEvents.length, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('syncAllRecent streams scanning->syncing->done progress and fast-skips turn RPCs for clean synced workspaces', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'codravity-fastskip-'));
  try {
    const dataDir = path.join(root, 'data');
    const brainDir = path.join(root, 'brain');
    const wsClean = path.join(root, 'repo-clean');
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(brainDir, { recursive: true });
    initTempGitRepo(wsClean, { 'main.js': 'console.log("clean");\n' });

    let turnsRpcCount = 0;
    const service = createConsoleService({
      dataDir,
      brainDir,
      geminiConfigDir: path.join(root, 'gemini'),
      codexHome: path.join(root, 'codex'),
      codexRequest: async (method, params) => {
        if (method === 'thread/list') {
          return {
            data: [{
              id: 'thr-clean-1',
              title: 'Completed clean session',
              cwd: wsClean,
              updatedAt: 1700001234,
            }],
          };
        }
        if (method === 'thread/turns/list' && params?.threadId === 'thr-clean-1') {
          turnsRpcCount += 1;
          return {
            data: [{
              id: 'turn-1',
              items: [
                { type: 'userMessage', content: [{ type: 'text', text: 'Completed clean session' }] },
                { type: 'agentMessage', text: 'All done cleanly.' },
              ],
            }],
          };
        }
        return { data: [] };
      },
    });

    const events1 = [];
    const res1 = await service.syncAllRecent({ onProgress: ev => events1.push(ev) });
    assert.equal(res1.syncedCount, 1);
    assert.equal(turnsRpcCount, 1);
    assert.equal(events1[0]?.phase, 'scanning');
    assert.ok(events1.some(e => e.phase === 'syncing' && e.workspaceName === 'repo-clean'));
    assert.equal(events1[events1.length - 1]?.phase, 'done');
    assert.equal(events1[events1.length - 1]?.percent, 100);

    turnsRpcCount = 0;
    const events2 = [];
    const res2 = await service.syncAllRecent({ onProgress: ev => events2.push(ev) });
    assert.equal(res2.syncedCount, 0);
    assert.equal(res2.skippedDuplicateCount, 1);
    assert.equal(turnsRpcCount, 0);
    assert.equal(events2[events2.length - 1]?.percent, 100);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('parseAntigravityTranscript caches parses and invalidates cleanly when file updates', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'codravity-tcache-'));
  try {
    const logPath = path.join(root, 'conv-cache-1', '.system_generated', 'logs', 'transcript_full.jsonl');
    mkdirSync(path.dirname(logPath), { recursive: true });
    writeFileSync(
      logPath,
      JSON.stringify({ type: 'USER_INPUT', content: '<USER_REQUEST>Initial title</USER_REQUEST>' }) + '\n',
      'utf8',
    );

    const parsed1 = parseAntigravityTranscript(logPath);
    assert.equal(parsed1.title, 'Initial title');
    // Mutating returned array does not corrupt cached entry
    parsed1.filesChanged.push('C:/mutated.js');
    const parsedHit = parseAntigravityTranscript(logPath);
    assert.equal(parsedHit.filesChanged.length, 0);

    writeFileSync(
      logPath,
      [
        JSON.stringify({ type: 'USER_INPUT', content: '<USER_REQUEST>Updated title v2</USER_REQUEST>' }),
        JSON.stringify({ type: 'PLANNER_RESPONSE', content: 'Summary updated v2' }),
      ].join('\n') + '\n',
      'utf8',
    );
    const parsed2 = parseAntigravityTranscript(logPath);
    assert.equal(parsed2.title, 'Updated title v2');
    assert.equal(parsed2.summaryExcerpt, 'Summary updated v2');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('listRecentSessions marks unsynced dirty workspaces and syncAllRecent returns syncedByAgent counts', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'codravity-pending-'));
  try {
    const dataDir = path.join(root, 'data');
    const brainDir = path.join(root, 'brain');
    const geminiConfigDir = path.join(root, 'gemini');
    const wsAgy = path.join(root, 'pending-agy');
    const wsCodex = path.join(root, 'pending-codex');
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(brainDir, { recursive: true });
    mkdirSync(geminiConfigDir, { recursive: true });

    initTempGitRepo(wsAgy, { 'a.js': 'export const a = 1;\n' });
    initTempGitRepo(wsCodex, { 'b.js': 'export const b = 1;\n' });

    writeFileSync(path.join(wsAgy, 'a.js'), 'export const a = 2;\n', 'utf8');
    writeFileSync(path.join(wsCodex, 'b.js'), 'export const b = 2;\n', 'utf8');

    writeFileSync(
      path.join(dataDir, 'antigravity-events.jsonl'),
      JSON.stringify({
        timestampMs: Date.now(),
        hookEventName: 'Stop',
        conversationId: 'agy-p-1',
        workspacePaths: [wsAgy],
        editedFiles: [path.join(wsAgy, 'a.js')],
        lastUserInput: 'Edit a.js from Antigravity',
      }) + '\n',
      'utf8',
    );

    const service = createConsoleService({
      dataDir,
      brainDir,
      geminiConfigDir,
      codexHome: path.join(root, 'codex'),
      codexRequest: async (method, params) => {
        if (method === 'thread/list') {
          return {
            data: [{
              id: 'thr-p-1',
              title: 'Edit b.js from Codex',
              cwd: wsCodex,
              updatedAt: Math.floor(Date.now() / 1000),
            }],
          };
        }
        if (method === 'thread/turns/list' && params?.threadId === 'thr-p-1') {
          return {
            data: [{
              id: 'turn-1',
              items: [
                { type: 'userMessage', content: [{ type: 'text', text: 'Edit b.js from Codex' }] },
                { type: 'fileChange', changes: [{ path: path.join(wsCodex, 'b.js') }] },
                { type: 'agentMessage', text: 'Updated b.js' },
              ],
            }],
          };
        }
        return { data: [] };
      },
    });
    service.addProject(wsAgy);

    const before = await service.listRecentSessions();
    assert.equal(before.pendingSyncSummary.totalPending, 2);
    assert.equal(before.pendingSyncSummary.antigravityCount, 1);
    assert.equal(before.pendingSyncSummary.codexCount, 1);
    assert.equal(before.antigravitySessions[0]?.needsSync, true);
    assert.equal(before.codexSessions[0]?.needsSync, true);

    const syncRes = await service.syncAllRecent();
    assert.equal(syncRes.syncedCount, 2);
    assert.deepEqual(syncRes.syncedByAgent, { antigravity: 1, codex: 1 });

    const after = await service.listRecentSessions();
    assert.equal(after.pendingSyncSummary.totalPending, 0);
    assert.equal(after.pendingSyncSummary.antigravityCount, 0);
    assert.equal(after.pendingSyncSummary.codexCount, 0);
    assert.equal(after.antigravitySessions[0]?.needsSync, false);
    assert.equal(after.codexSessions[0]?.needsSync, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('syncAllRecent clears pending highlights even when workspace has extra unattributed or >30 dirty files, then re-triggers on new edits', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'codravity-extra-dirty-'));
  try {
    const dataDir = path.join(root, 'data');
    const brainDir = path.join(root, 'brain');
    const geminiConfigDir = path.join(root, 'gemini');
    const ws = path.join(root, 'repo-extra');
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(brainDir, { recursive: true });
    mkdirSync(geminiConfigDir, { recursive: true });

    initTempGitRepo(ws, { 'tracked.js': 'export const v = 1;\n' });
    // Session only touched tracked.js, while 5 extra unattributed/untracked files exist in git status
    writeFileSync(path.join(ws, 'tracked.js'), 'export const v = 2;\n', 'utf8');
    for (let i = 1; i <= 5; i += 1) {
      writeFileSync(path.join(ws, `untracked-${i}.txt`), `note ${i}\n`, 'utf8');
    }

    const service = createConsoleService({
      dataDir,
      brainDir,
      geminiConfigDir,
      codexHome: path.join(root, 'codex'),
      codexRequest: async (method, params) => {
        if (method === 'thread/list') {
          return {
            data: [{
              id: 'thr-extra-1',
              title: 'Edit tracked.js',
              cwd: ws,
              updatedAt: Math.floor(Date.now() / 1000),
            }],
          };
        }
        if (method === 'thread/turns/list' && params?.threadId === 'thr-extra-1') {
          return {
            data: [{
              id: 'turn-1',
              items: [
                { type: 'userMessage', content: [{ type: 'text', text: 'Edit tracked.js' }] },
                { type: 'fileChange', changes: [{ path: path.join(ws, 'tracked.js') }] },
                { type: 'agentMessage', text: 'Updated tracked.js' },
              ],
            }],
          };
        }
        return { data: [] };
      },
    });

    const before = await service.listRecentSessions();
    assert.equal(before.pendingSyncSummary.totalPending, 1);
    assert.equal(before.codexSessions[0]?.needsSync, true);

    const syncRes = await service.syncAllRecent();
    assert.equal(syncRes.syncedCount, 1);

    const afterSync = await service.listRecentSessions();
    assert.equal(afterSync.pendingSyncSummary.totalPending, 0);
    assert.equal(afterSync.pendingSyncSummary.codexCount, 0);
    assert.equal(afterSync.codexSessions[0]?.needsSync, false);

    // Repeating sync when a stale duplicate occurs should still keep snapshot synced cleanly
    const repeatRes = await service.syncAllRecent();
    assert.equal(repeatRes.skippedDuplicateCount, 1);
    const afterRepeat = await service.listRecentSessions();
    assert.equal(afterRepeat.pendingSyncSummary.totalPending, 0);

    // Creating a new edit immediately lights up pending highlight again
    writeFileSync(path.join(ws, 'new-edit.txt'), 'brand new change\n', 'utf8');
    const afterEdit = await service.listRecentSessions();
    assert.equal(afterEdit.pendingSyncSummary.totalPending, 1);
    assert.equal(afterEdit.codexSessions[0]?.needsSync, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
