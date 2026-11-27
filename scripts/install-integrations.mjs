import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFileAtomic } from '../core/fs-utils.mjs';
import { installCodexHandoffSkill } from './install-codex-skill.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = path.resolve(__dirname, '..');

export const HOOK_NAME = 'codravity-tracker';
export const STALE_HOOK_NAMES = ['agent-sync-tracker'];

function buildHookSpec() {
  return {
    PostToolUse: [
      {
        matcher: 'edit_file|write_file|write_to_file|replace_file_content|multi_replace_file_content|run_command',
        hooks: [
          {
            type: 'command',
            command: 'node ./scripts/codravity-hook.mjs',
            timeout: 5,
          },
        ],
      },
    ],
    Stop: [
      {
        type: 'command',
        command: 'node ./scripts/codravity-hook.mjs',
        timeout: 5,
      },
    ],
  };
}

function readHooksConfigObject(hooksConfigPath) {
  if (!existsSync(hooksConfigPath)) return {};
  const raw = readFileSync(hooksConfigPath, 'utf8').trim();
  if (!raw) return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Existing ${hooksConfigPath} contains invalid JSON: ${error.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Existing ${hooksConfigPath} must contain a JSON object.`);
  }
  return parsed;
}

/**
 * Return true if standalone Codravity hooks are installed under geminiConfigDir/hooks.json.
 */
export function isAntigravityHookConfigured(geminiConfigDir = path.join(os.homedir(), '.gemini', 'config')) {
  const hooksConfigPath = path.join(geminiConfigDir, 'hooks.json');
  const hookScriptPath = path.join(geminiConfigDir, 'scripts', 'codravity-hook.mjs');
  if (!existsSync(hookScriptPath) || !existsSync(hooksConfigPath)) return false;

  try {
    const parsed = readHooksConfigObject(hooksConfigPath);
    const entry = parsed[HOOK_NAME];
    if (!entry || typeof entry !== 'object' || entry.enabled === false) return false;
    return Array.isArray(entry.PostToolUse) && entry.PostToolUse.length > 0
      && Array.isArray(entry.Stop) && entry.Stop.length > 0;
  } catch {
    return false;
  }
}

/**
 * Install standalone Antigravity lifecycle hooks (~/.gemini/config/hooks.json) and Codex agent-sync skill.
 */
export function installCodravityIntegrations({
  repoRoot = defaultRepoRoot,
  geminiConfigDir = path.join(os.homedir(), '.gemini', 'config'),
  codexSkillsDir = path.join(os.homedir(), '.agents', 'skills'),
  workspace = null,
} = {}) {
  const srcHook = path.join(repoRoot, 'scripts', 'antigravity-hook.mjs');
  if (!existsSync(srcHook)) {
    throw new Error(`Missing hook script source: ${srcHook}`);
  }

  const hookScriptPath = path.join(geminiConfigDir, 'scripts', 'codravity-hook.mjs');
  mkdirSync(path.dirname(hookScriptPath), { recursive: true });
  copyFileSync(srcHook, hookScriptPath);

  const hooksConfigPath = path.join(geminiConfigDir, 'hooks.json');
  const hooksConfig = readHooksConfigObject(hooksConfigPath);
  for (const staleKey of STALE_HOOK_NAMES) {
    delete hooksConfig[staleKey];
  }
  hooksConfig[HOOK_NAME] = buildHookSpec();
  writeFileAtomic(hooksConfigPath, JSON.stringify(hooksConfig, null, 2) + '\n');

  const skillResult = installCodexHandoffSkill({
    workspace,
    targetBaseDir: codexSkillsDir,
  });

  return {
    ok: true,
    hookScriptPath,
    hooksConfigPath,
    codexSkillPath: skillResult.dstSkill,
  };
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntry) {
  const res = installCodravityIntegrations();
  console.log(`Installed Codravity Antigravity hook: ${res.hooksConfigPath}`);
  console.log(`Installed Codravity hook script: ${res.hookScriptPath}`);
  console.log(`Installed Codex agent-sync skill: ${res.codexSkillPath}`);
}
