import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(desktopRoot, '..');
const stageRoot = path.join(desktopRoot, 'stage');
const rootPkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
const appVersion = rootPkg.version || '0.6.0';

const rootFiles = [
  'package.json',
  'codex-client.mjs',
  'workspace.mjs',
  'turns.mjs',
  'README.md',
  'README.zh-CN.md',
  'LICENSE',
  'assets/logo.svg',
  'codex-skills/agent-sync/SKILL.md',
  'scripts/antigravity-hook.mjs',
  'scripts/install-codex-skill.mjs',
  'scripts/install-integrations.mjs',
  'core/fs-utils.mjs',
  'core/codex-memories.mjs',
  'core/settings-store.mjs',
  'core/account-inspector.mjs',
  'core/update-checker.mjs',
  'core/antigravity-reader.mjs',
  'core/git-monitor.mjs',
  'core/attribution.mjs',
  'core/handoff-engine.mjs',
  'core/console-service.mjs',
];

const desktopFiles = [
  'main.mjs',
  'preload.cjs',
  'assets/icon.ico',
  'renderer/index.html',
  'renderer/styles.css',
  'renderer/app.js',
];

rmSync(stageRoot, { recursive: true, force: true });
mkdirSync(stageRoot, { recursive: true });

for (const rel of rootFiles) {
  const src = path.join(repoRoot, rel);
  if (!existsSync(src)) {
    throw new Error(`Missing required root file for desktop stage: ${src}`);
  }
  const dst = path.join(stageRoot, rel);
  mkdirSync(path.dirname(dst), { recursive: true });
  copyFileSync(src, dst);
}

for (const rel of desktopFiles) {
  const src = path.join(desktopRoot, rel);
  if (!existsSync(src)) {
    throw new Error(`Missing required desktop file for stage: ${src}`);
  }
  const dst = path.join(stageRoot, 'desktop', rel);
  mkdirSync(path.dirname(dst), { recursive: true });
  copyFileSync(src, dst);
}

const stagePackage = {
  name: 'codravity',
  productName: 'Codravity',
  version: appVersion,
  description: 'The bridge between Codex and Antigravity',
  author: 'Satulalala',
  license: 'MIT',
  type: 'module',
  main: 'desktop/main.mjs',
};

writeFileSync(path.join(stageRoot, 'package.json'), JSON.stringify(stagePackage, null, 2) + '\n', 'utf8');
console.log(`Staged ${rootFiles.length + desktopFiles.length} files (v${appVersion}) into ${stageRoot}`);
