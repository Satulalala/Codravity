import assert from 'node:assert/strict';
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
import { createConsoleService } from '../core/console-service.mjs';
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
    });
    assert.equal(updated.theme, 'dark');
    assert.equal(updated.density, 'compact');
    assert.equal(updated.sessionLimit, 20);
    assert.equal(updated.maskAccountEmail, false);
    assert.equal(updated.updateAntigravityRule, false);

    // Invalid enum values fall back to defaults cleanly
    const normalized = saveSettings(root, { theme: 'neon', sessionLimit: 999 });
    assert.equal(normalized.theme, 'light');
    assert.equal(normalized.sessionLimit, 15);
    assert.equal(normalized.density, 'compact');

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
