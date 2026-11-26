import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const targetRoot = process.env.CODEX_HISTORY_INSTALL_DIR
  ? path.resolve(process.env.CODEX_HISTORY_INSTALL_DIR)
  : path.join(os.homedir(), '.gemini', 'config', 'plugins', 'codex-history');

const runtimeFiles = [
  'plugin.json',
  'mcp_config.json',
  'server.mjs',
  'codex-client.mjs',
  'workspace.mjs',
  'turns.mjs',
  'sync.mjs',
  'README.md',
  'assets/logo.svg',
  'ui/app.html',
  'skills/codex-history/SKILL.md',
];

for (const rel of runtimeFiles) {
  const src = path.join(repoRoot, rel);
  if (!existsSync(src)) {
    throw new Error(`Missing runtime file: ${src}. Did you run "npm run build:ui"?`);
  }
}

if (existsSync(path.join(targetRoot, 'test'))) {
  rmSync(path.join(targetRoot, 'test'), { recursive: true, force: true });
}
if (existsSync(path.join(targetRoot, 'node_modules'))) {
  rmSync(path.join(targetRoot, 'node_modules'), { recursive: true, force: true });
}

// Note: runtimeFiles intentionally excludes rules/AGENTS.md so any previously synced
// global memory rule inside targetRoot/rules/AGENTS.md is preserved across upgrades.
for (const rel of runtimeFiles) {
  const src = path.join(repoRoot, rel);
  const dst = path.join(targetRoot, rel);
  mkdirSync(path.dirname(dst), { recursive: true });
  copyFileSync(src, dst);
}

console.log(`Installed ${runtimeFiles.length} files to ${targetRoot}`);

const installedServer = path.join(targetRoot, 'server.mjs');
const smokeDataDir = path.join(os.tmpdir(), `codex-history-smoke-${process.pid}`);
const requests = [
  JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'install-smoke', version: '0.3.0' } },
  }),
  JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
  JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'resources/list', params: {} }),
  JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri: 'ui://codex-history/app.html' } }),
].join('\n') + '\n';

const smoke = spawnSync(
  process.execPath,
  [installedServer, `--data-dir=${smokeDataDir}`, `--plugin-root=${targetRoot}`],
  {
    input: requests,
    encoding: 'utf8',
    timeout: 10000,
  },
);

if (existsSync(smokeDataDir)) {
  rmSync(smokeDataDir, { recursive: true, force: true });
}

if (smoke.status !== 0) {
  throw new Error(`Smoke test failed (exit ${smoke.status}): ${smoke.stderr}`);
}

const responses = smoke.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line));
const initRes = responses.find(r => r.id === 1)?.result;
const toolsRes = responses.find(r => r.id === 2)?.result;
const resList = responses.find(r => r.id === 3)?.result;
const resRead = responses.find(r => r.id === 4)?.result;

if (!initRes?.capabilities?.resources || !initRes?.capabilities?.tools) {
  throw new Error(`Unexpected initialize capabilities: ${JSON.stringify(initRes)}`);
}
const toolNames = (toolsRes?.tools ?? []).map(t => t.name);
const expectedTools = [
  'list_codex_sessions',
  'read_codex_session',
  'read_codex_turn',
  'search_codex_sessions',
  'list_recent_codex_projects',
  'open_codex_history',
  'check_codex_updates',
  'sync_codex_records',
  'read_synced_codex_memory',
];
for (const name of expectedTools) {
  if (!toolNames.includes(name)) throw new Error(`Missing tool in smoke test: ${name}`);
}
const appContent = resRead?.contents?.[0];
if (!resList?.resources?.length || appContent?.mimeType !== 'text/html;profile=mcp-app' || !appContent?.text?.includes('Codex')) {
  throw new Error('Smoke test failed for ui://codex-history/app.html resource.');
}

console.log(`Smoke test passed: ${toolNames.length} tools and MCP App UI (${Buffer.byteLength(appContent.text, 'utf8')} bytes)`);

if (process.env.ANTIGRAVITY_CSRF_TOKEN) {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS || 'localhost:5387';
  try {
    const res = await fetch(`http://${addr}/exa.language_server_pb.LanguageServerService/RefreshMcpServers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-codeium-csrf-token': process.env.ANTIGRAVITY_CSRF_TOKEN,
      },
      body: JSON.stringify({ serverName: 'codex-history_sessions' }),
    });
    console.log(`RefreshMcpServers status: ${res.status}`);
  } catch (error) {
    console.warn(`RefreshMcpServers skipped/failed: ${error.message}`);
  }
}
