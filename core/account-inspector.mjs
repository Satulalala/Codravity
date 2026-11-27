import { existsSync, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { codexCommand } from '../codex-client.mjs';

/**
 * Mask an email address for safe UI display (e.g. "alice@example.com" -> "al***@example.com").
 */
export function maskEmail(email) {
  if (typeof email !== 'string') return null;
  const trimmed = email.trim();
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 0 || atIndex === trimmed.length - 1) return null;
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  const visibleCount = local.length <= 2 ? 1 : 2;
  return `${local.slice(0, visibleCount)}***@${domain}`;
}

/**
 * Extract top-level non-secret model preferences from ~/.codex/config.toml.
 */
export function parseCodexConfigToml(rawText) {
  const result = {
    model: null,
    reasoningEffort: null,
    serviceTier: null,
  };
  if (typeof rawText !== 'string' || !rawText.trim()) return result;

  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('[')) break; // Stop before table sections.

    const match = line.match(/^([a-zA-Z0-9_]+)\s*=\s*"([^"]*)"/);
    if (!match) continue;
    const [, key, value] = match;
    if (key === 'model') result.model = value || null;
    else if (key === 'model_reasoning_effort') result.reasoningEffort = value || null;
    else if (key === 'service_tier') result.serviceTier = value || null;
  }
  return result;
}

function decodeJwtClaimsUnsafe(jwtToken) {
  if (typeof jwtToken !== 'string') return null;
  const parts = jwtToken.split('.');
  if (parts.length < 2 || !parts[1]) return null;
  try {
    const json = Buffer.from(parts[1], 'base64url').toString('utf8');
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Inspect local Codex CLI & auth metadata strictly read-only without exposing secrets or raw tokens.
 */
export function inspectCodexAccount({
  codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex'),
  codexConnected = false,
  codexError = null,
  codexSkillInstalled = false,
  codexSkillPath = null,
} = {}) {
  let signedIn = false;
  let authMode = null;
  let lastRefresh = null;
  let hasApiKey = false;
  let name = null;
  let email = null;
  let plan = null;

  const authPath = path.join(codexHome, 'auth.json');
  if (existsSync(authPath)) {
    try {
      const auth = JSON.parse(readFileSync(authPath, 'utf8'));
      authMode = typeof auth?.auth_mode === 'string' ? auth.auth_mode : null;
      lastRefresh = typeof auth?.last_refresh === 'string' ? auth.last_refresh : null;
      hasApiKey = Boolean(auth?.OPENAI_API_KEY);
      const claims = decodeJwtClaimsUnsafe(auth?.tokens?.id_token);
      if (claims) {
        name = typeof claims.name === 'string' ? claims.name : null;
        email = typeof claims.email === 'string' ? claims.email : null;
        const authClaim = claims['https://api.openai.com/auth'];
        plan = typeof authClaim?.chatgpt_plan_type === 'string' ? authClaim.chatgpt_plan_type : null;
      }
      signedIn = Boolean(claims || hasApiKey || auth?.tokens);
    } catch {
      // Ignore malformed auth.json.
    }
  }

  let cfg = { model: null, reasoningEffort: null, serviceTier: null };
  const configPath = path.join(codexHome, 'config.toml');
  if (existsSync(configPath)) {
    try {
      cfg = parseCodexConfigToml(readFileSync(configPath, 'utf8'));
    } catch {
      // Ignore unreadable config.toml.
    }
  }

  let cliVersion = null;
  const versionPath = path.join(codexHome, 'version.json');
  if (existsSync(versionPath)) {
    try {
      const ver = JSON.parse(readFileSync(versionPath, 'utf8'));
      cliVersion = typeof ver?.latest_version === 'string' ? ver.latest_version : null;
    } catch {
      // Ignore unreadable version.json.
    }
  }

  let executablePath = null;
  try {
    executablePath = codexCommand()[0] || null;
  } catch {
    executablePath = null;
  }

  return {
    connected: Boolean(codexConnected),
    error: codexError || null,
    signedIn,
    authMode,
    name,
    email,
    maskedEmail: maskEmail(email),
    plan,
    lastRefresh,
    hasApiKey,
    model: cfg.model,
    reasoningEffort: cfg.reasoningEffort,
    serviceTier: cfg.serviceTier,
    cliVersion,
    executablePath,
    skillInstalled: Boolean(codexSkillInstalled),
    skillPath: codexSkillPath || null,
    codexHome,
  };
}

/**
 * Inspect local Antigravity configuration, brain conversations, and Codravity hook status.
 */
export function inspectAntigravityAccount({
  geminiConfigDir = path.join(os.homedir(), '.gemini', 'config'),
  brainDir = path.join(os.homedir(), '.gemini', 'antigravity', 'brain'),
  dataDir = process.env.CODRAVITY_DATA_DIR || path.join(os.homedir(), '.codravity'),
  antigravityHookInstalled = false,
  hookConfigPath = null,
  hookScriptPath = null,
  projectCount = 0,
} = {}) {
  let themeMode = null;
  let pluginsCount = 0;

  const configPath = path.join(geminiConfigDir, 'config.json');
  if (existsSync(configPath)) {
    try {
      const parsed = JSON.parse(readFileSync(configPath, 'utf8'));
      themeMode = typeof parsed?.userSettings?.themeMode === 'string' ? parsed.userSettings.themeMode : null;
      if (parsed?.plugins && typeof parsed.plugins === 'object') {
        pluginsCount = Object.keys(parsed.plugins).length;
      }
    } catch {
      // Ignore malformed config.json.
    }
  }

  let brainSessionCount = 0;
  if (existsSync(brainDir)) {
    try {
      brainSessionCount = readdirSync(brainDir, { withFileTypes: true })
        .filter(d => d.isDirectory() && d.name !== 'tempmediaStorage').length;
    } catch {
      brainSessionCount = 0;
    }
  }

  let hookEventCount = 0;
  const eventsPath = path.join(dataDir, 'antigravity-events.jsonl');
  if (existsSync(eventsPath)) {
    try {
      hookEventCount = readFileSync(eventsPath, 'utf8').split(/\r?\n/).filter(Boolean).length;
    } catch {
      hookEventCount = 0;
    }
  }

  return {
    hookInstalled: Boolean(antigravityHookInstalled),
    hookConfigPath: hookConfigPath || path.join(geminiConfigDir, 'hooks.json'),
    hookScriptPath: hookScriptPath || path.join(geminiConfigDir, 'scripts', 'codravity-hook.mjs'),
    projectCount,
    brainSessionCount,
    hookEventCount,
    themeMode,
    pluginsCount,
    geminiConfigDir,
  };
}

/**
 * Return read-only Codex and Antigravity local account & integration status.
 */
export function inspectAccounts(options = {}) {
  return {
    codex: inspectCodexAccount(options),
    antigravity: inspectAntigravityAccount(options),
  };
}
