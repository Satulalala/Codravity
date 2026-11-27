import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const srcSkill = path.join(repoRoot, 'codex-skills', 'agent-sync', 'SKILL.md');

function parseArgs(argv) {
  let workspace = null;
  for (const arg of argv) {
    if (arg.startsWith('--workspace=')) workspace = arg.slice('--workspace='.length);
  }
  return { workspace };
}

export function installCodexHandoffSkill({ workspace = null, targetBaseDir = null } = {}) {
  if (!existsSync(srcSkill)) {
    throw new Error(`Missing source skill: ${srcSkill}`);
  }
  const baseDir = targetBaseDir
    ? path.resolve(targetBaseDir)
    : (workspace ? path.join(path.resolve(workspace), '.agents', 'skills') : path.join(os.homedir(), '.agents', 'skills'));
  const dstSkill = path.join(baseDir, 'agent-sync', 'SKILL.md');
  mkdirSync(path.dirname(dstSkill), { recursive: true });
  copyFileSync(srcSkill, dstSkill);
  const content = readFileSync(dstSkill, 'utf8');
  if (!content.includes('name: agent-sync')) {
    throw new Error('Installed SKILL.md validation failed.');
  }
  return { dstSkill, bytes: Buffer.byteLength(content, 'utf8') };
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntry) {
  const { workspace } = parseArgs(process.argv.slice(2));
  const res = installCodexHandoffSkill({ workspace });
  console.log(`Installed Codex agent-sync skill to ${res.dstSkill} (${res.bytes} bytes)`);
}
