import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from './fs-utils.mjs';

const VALID_THEMES = new Set(['light', 'dark', 'system']);
const VALID_DENSITIES = new Set(['comfortable', 'compact']);
const VALID_LIMITS = new Set([10, 15, 20, 30]);
const VALID_MONITOR_INTERVALS = new Set([3, 5, 10]);

export const DEFAULT_SETTINGS = Object.freeze({
  version: 1,
  theme: 'light',
  density: 'comfortable',
  sessionLimit: 15,
  maskAccountEmail: true,
  updateAntigravityRule: true,
  skipDuplicateFingerprint: true,
  autoCopyPromptAfterSync: false,
  autoCheckUpdates: true,
  liveMonitorEnabled: true,
  liveMonitorIntervalSec: 3,
  dismissedUpdateVersion: null,
});

function normalizeDismissedVersion(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().slice(0, 40);
  return trimmed || null;
}

/**
 * Validate and normalize user personalization settings against supported values.
 */
export function normalizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const sessionLimitNum = Number(src.sessionLimit);
  const monitorIntervalNum = Number(src.liveMonitorIntervalSec);
  return {
    version: 1,
    theme: VALID_THEMES.has(src.theme) ? src.theme : DEFAULT_SETTINGS.theme,
    density: VALID_DENSITIES.has(src.density) ? src.density : DEFAULT_SETTINGS.density,
    sessionLimit: VALID_LIMITS.has(sessionLimitNum) ? sessionLimitNum : DEFAULT_SETTINGS.sessionLimit,
    maskAccountEmail: typeof src.maskAccountEmail === 'boolean' ? src.maskAccountEmail : DEFAULT_SETTINGS.maskAccountEmail,
    updateAntigravityRule: typeof src.updateAntigravityRule === 'boolean' ? src.updateAntigravityRule : DEFAULT_SETTINGS.updateAntigravityRule,
    skipDuplicateFingerprint: typeof src.skipDuplicateFingerprint === 'boolean' ? src.skipDuplicateFingerprint : DEFAULT_SETTINGS.skipDuplicateFingerprint,
    autoCopyPromptAfterSync: typeof src.autoCopyPromptAfterSync === 'boolean' ? src.autoCopyPromptAfterSync : DEFAULT_SETTINGS.autoCopyPromptAfterSync,
    autoCheckUpdates: typeof src.autoCheckUpdates === 'boolean' ? src.autoCheckUpdates : DEFAULT_SETTINGS.autoCheckUpdates,
    liveMonitorEnabled: typeof src.liveMonitorEnabled === 'boolean' ? src.liveMonitorEnabled : DEFAULT_SETTINGS.liveMonitorEnabled,
    liveMonitorIntervalSec: VALID_MONITOR_INTERVALS.has(monitorIntervalNum) ? monitorIntervalNum : DEFAULT_SETTINGS.liveMonitorIntervalSec,
    dismissedUpdateVersion: src.dismissedUpdateVersion === null
      ? null
      : (src.dismissedUpdateVersion !== undefined ? normalizeDismissedVersion(src.dismissedUpdateVersion) : DEFAULT_SETTINGS.dismissedUpdateVersion),
  };
}

/**
 * Load persisted Codravity settings from <dataDir>/settings.json.
 */
export function loadSettings(dataDir) {
  const filePath = path.join(dataDir, 'settings.json');
  if (!existsSync(filePath)) return { ...DEFAULT_SETTINGS };
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    return normalizeSettings(parsed);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/**
 * Merge and atomically persist a settings patch to <dataDir>/settings.json.
 */
export function saveSettings(dataDir, patch) {
  const current = loadSettings(dataDir);
  const next = normalizeSettings({ ...current, ...(patch && typeof patch === 'object' ? patch : {}) });
  writeFileAtomic(path.join(dataDir, 'settings.json'), JSON.stringify(next, null, 2) + '\n');
  return next;
}

/**
 * Reset settings back to DEFAULT_SETTINGS and persist atomically.
 */
export function resetSettings(dataDir) {
  const next = { ...DEFAULT_SETTINGS };
  writeFileAtomic(path.join(dataDir, 'settings.json'), JSON.stringify(next, null, 2) + '\n');
  return next;
}
