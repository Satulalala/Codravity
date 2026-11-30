import { existsSync, readFileSync, watch } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectCodex } from '../codex-client.mjs';
import { installCodravityIntegrations, isAntigravityHookConfigured } from '../scripts/install-integrations.mjs';
import { inspectAccounts } from './account-inspector.mjs';
import { writeFileAtomic } from './fs-utils.mjs';
import { loadSettings, resetSettings, saveSettings } from './settings-store.mjs';
import { selectTurns, sessionMetadata } from '../turns.mjs';
import { buildWorkspaceMatcher, normalizeWorkspaceKey, parseWorkspace, resolveGitContext } from '../workspace.mjs';
import { discoverAntigravityProjects, listAntigravitySessions, readHookEvents } from './antigravity-reader.mjs';
import { attributeWorkspaceChanges, summarizeWorkspaceBridgeStatus } from './attribution.mjs';
import { checkCrossWorktreeStatus, createWorkspaceWatcher, inspectWorkspaceChanges } from './git-monitor.mjs';
import { buildHandoffMarkdown, executeHandoffSync, readHandoffHistory } from './handoff-engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..');

function loadCustomProjects(filePath) {
  if (!existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed?.projects) ? parsed.projects : [];
  } catch {
    return [];
  }
}

function saveCustomProjects(filePath, projects) {
  writeFileAtomic(filePath, JSON.stringify({ version: 1, projects }, null, 2));
}

/**
 * Create the shared Desktop & CLI console service orchestrating Codex, Antigravity, Git, and Handoff Sync.
 */
export function createConsoleService(options = {}) {
  const repoRoot = options.repoRoot || DEFAULT_REPO_ROOT;
  const dataDir = path.resolve(
    options.dataDir
      || process.env.CODRAVITY_DATA_DIR
      || path.join(os.homedir(), '.codravity'),
  );
  const geminiConfigDir = options.geminiConfigDir || path.join(os.homedir(), '.gemini', 'config');
  const brainDir = options.brainDir || path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
  const codexSkillsDir = options.codexSkillsDir || path.join(os.homedir(), '.agents', 'skills');
  const codexHome = options.codexHome || process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const customProjectsPath = path.join(dataDir, 'console-projects.json');

  let codexClient = null;
  let codexError = null;
  let watcher = null;
  const extraWatchers = [];
  const extraTimers = new Set();

  async function codexRequest(method, params) {
    if (options.codexRequest) return options.codexRequest(method, params);
    if (!codexClient || codexClient.closed) {
      codexClient = connectCodex({ idleTimeoutMs: 120000 });
    }
    try {
      const res = await codexClient.request(method, params);
      codexError = null;
      return res;
    } catch (error) {
      codexError = error.message;
      throw error;
    }
  }

  async function fetchCodexRecentThreads({ limit = 40 } = {}) {
    try {
      const res = await codexRequest('thread/list', { limit, sortKey: 'updated_at', archived: false });
      return Array.isArray(res?.data) ? res.data : [];
    } catch {
      return [];
    }
  }

  function extractTurnDetails(turnsData, fallbackTitle = '') {
    const selected = selectTurns(turnsData ?? [], { includeActions: true });
    const lastAssistant = [...(selected.turns ?? [])]
      .reverse()
      .flatMap(t => [...(t.messages ?? [])].reverse())
      .find(m => m.role === 'assistant');
    const firstUser = (selected.turns ?? [])
      .flatMap(t => t.messages ?? [])
      .find(m => m.role === 'user');
    const commands = (selected.turns ?? [])
      .flatMap(t => t.actions ?? [])
      .filter(a => a.type === 'commandExecution');
    return {
      lastUserInput: firstUser?.text?.slice(0, 260) || fallbackTitle || '',
      summaryExcerpt: lastAssistant?.text?.replace(/\s+/g, ' ').slice(0, 420) || '',
      filesChanged: selected.summary?.filesChanged ?? [],
      commands: commands.slice(-6),
    };
  }

  async function loadCodexSessionDetail(threadId) {
    if (!threadId) throw new Error('threadId is required.');
    const turnsRes = await codexRequest('thread/turns/list', {
      threadId,
      limit: 6,
      itemsView: 'full',
      sortDirection: 'desc',
    });
    return {
      threadId,
      ...extractTurnDetails(turnsRes?.data ?? []),
      detailLoaded: true,
    };
  }

  async function fetchCodexSessionsForWorkspace(workspace, gitContext, { limit = 10, detailCount = 5 } = {}) {
    const threads = await fetchCodexRecentThreads({ limit: 60 });
    const matcher = buildWorkspaceMatcher(workspace, { includeWorktrees: true, includeSubdirs: false, gitContext });
    const matched = threads.filter(t => t?.cwd && matcher.matches(t.cwd)).slice(0, limit);

    const detailed = [];
    for (let i = 0; i < matched.length; i += 1) {
      const thread = matched[i];
      const meta = sessionMetadata(thread);
      const sessionWs = meta.workspace || thread.cwd || workspace;
      const workspaceName = sessionWs ? path.basename(sessionWs) : '';
      if (i < detailCount) {
        try {
          const turnsRes = await codexRequest('thread/turns/list', {
            threadId: thread.id,
            limit: 6,
            itemsView: 'full',
            sortDirection: 'desc',
          });
          detailed.push({
            ...meta,
            agent: 'codex',
            workspace: sessionWs,
            workspaceName,
            detailLoaded: true,
            ...extractTurnDetails(turnsRes?.data ?? [], meta.title),
          });
          continue;
        } catch {
          // Fall back to lightweight metadata.
        }
      }
      detailed.push({
        ...meta,
        agent: 'codex',
        workspace: sessionWs,
        workspaceName,
        detailLoaded: false,
        lastUserInput: meta.title || '',
        summaryExcerpt: '',
        filesChanged: [],
        commands: [],
      });
    }
    return detailed;
  }

  function attachWorkspaceToAgySessions(sessions, knownWorkspaces) {
    const matchers = knownWorkspaces.map(ws => ({
      workspace: ws,
      name: path.basename(ws),
      matcher: buildWorkspaceMatcher(ws, { includeWorktrees: false, includeSubdirs: true }),
    }));

    return sessions.map(s => {
      let resolvedWs = s.workspace || null;
      if (!resolvedWs && Array.isArray(s.filesChanged) && s.filesChanged.length > 0) {
        for (const m of matchers) {
          if (s.filesChanged.some(fp => m.matcher.matches(fp))) {
            resolvedWs = m.workspace;
            break;
          }
        }
      }
      return {
        ...s,
        workspace: resolvedWs,
        workspaceName: resolvedWs ? path.basename(resolvedWs) : '',
      };
    });
  }

  async function listRecentSessions({ workspace = null, limit = null } = {}) {
    const settings = loadSettings(dataDir);
    const effectiveLimit = limit || settings.sessionLimit || 15;
    const normalizedWs = workspace ? parseWorkspace(workspace) : null;
    const gitContext = normalizedWs
      ? (options.resolveGitContext ? await options.resolveGitContext(normalizedWs) : await resolveGitContext(normalizedWs))
      : null;

    const agyProjects = discoverAntigravityProjects({ geminiConfigDir });
    const custom = loadCustomProjects(customProjectsPath);
    const codexThreads = await fetchCodexRecentThreads({ limit: 60 });

    const knownSet = new Map();
    for (const p of [...custom, ...agyProjects]) {
      if (p?.workspace && existsSync(p.workspace)) {
        knownSet.set(normalizeWorkspaceKey(p.workspace), path.resolve(p.workspace));
      }
    }
    for (const t of codexThreads) {
      if (t?.cwd && path.isAbsolute(t.cwd) && existsSync(t.cwd)) {
        knownSet.set(normalizeWorkspaceKey(t.cwd), path.resolve(t.cwd));
      }
    }
    const knownWorkspaces = [...knownSet.values()];

    const rawAgy = listAntigravitySessions({
      dataDir,
      brainDir,
      workspace: normalizedWs,
      gitContext,
      limit: effectiveLimit,
    });
    const antigravitySessions = attachWorkspaceToAgySessions(rawAgy, knownWorkspaces);

    let codexSessions;
    if (normalizedWs) {
      codexSessions = await fetchCodexSessionsForWorkspace(normalizedWs, gitContext, {
        limit: effectiveLimit,
        detailCount: 3,
      });
    } else {
      codexSessions = codexThreads.slice(0, effectiveLimit).map(thread => {
        const meta = sessionMetadata(thread);
        const sessionWs = meta.workspace || thread.cwd || null;
        return {
          ...meta,
          agent: 'codex',
          workspace: sessionWs,
          workspaceName: sessionWs ? path.basename(sessionWs) : '',
          detailLoaded: false,
          lastUserInput: meta.title || '',
          summaryExcerpt: '',
          filesChanged: [],
          commands: [],
        };
      });
    }

    return {
      workspace: normalizedWs,
      antigravitySessions,
      codexSessions,
      env: getEnvironmentStatus(),
    };
  }

  function getEnvironmentStatus() {
    const hookConfigPath = path.join(geminiConfigDir, 'hooks.json');
    const hookScriptPath = path.join(geminiConfigDir, 'scripts', 'codravity-hook.mjs');
    const codexSkillPath = path.join(codexSkillsDir, 'agent-sync', 'SKILL.md');

    return {
      codexConnected: !codexError,
      codexError,
      antigravityHookInstalled: isAntigravityHookConfigured(geminiConfigDir),
      codexSkillInstalled: existsSync(codexSkillPath),
      paths: {
        hookConfigPath,
        hookScriptPath,
        codexSkillPath,
        dataDir,
      },
    };
  }

  async function installIntegrations() {
    const res = installCodravityIntegrations({
      repoRoot,
      geminiConfigDir,
      codexSkillsDir,
    });
    return {
      ...res,
      status: getEnvironmentStatus(),
    };
  }

  async function listProjects() {
    const agyProjects = discoverAntigravityProjects({ geminiConfigDir });
    const codexThreads = await fetchCodexRecentThreads({ limit: 50 });
    const custom = loadCustomProjects(customProjectsPath);
    const agySessionsAll = listAntigravitySessions({ dataDir, brainDir, limit: 40 });

    const byKey = new Map();
    const ensure = (wsPath, extra = {}) => {
      if (!wsPath || !path.isAbsolute(wsPath) || !existsSync(wsPath)) return null;
      const resolved = path.resolve(wsPath);
      const key = normalizeWorkspaceKey(resolved);
      let entry = byKey.get(key);
      if (!entry) {
        entry = {
          workspace: resolved,
          name: extra.name || path.basename(resolved),
          pinned: Boolean(extra.pinned),
          codexSessionCount: 0,
          antigravitySessionCount: 0,
          latestActivityAt: 0,
        };
        byKey.set(key, entry);
      }
      if (extra.pinned) entry.pinned = true;
      return entry;
    };

    for (const p of custom) ensure(p.workspace, { name: p.name, pinned: true });
    for (const p of agyProjects) ensure(p.workspace, { name: p.name });
    for (const t of codexThreads) {
      const entry = ensure(t.cwd);
      if (entry) {
        entry.codexSessionCount += 1;
        if ((t.updatedAt || 0) > entry.latestActivityAt) entry.latestActivityAt = t.updatedAt || 0;
      }
    }
    for (const s of agySessionsAll) {
      let targetWs = s.workspace;
      if (!targetWs && Array.isArray(s.filesChanged) && s.filesChanged.length > 0) {
        for (const p of byKey.values()) {
          const matcher = buildWorkspaceMatcher(p.workspace, { includeWorktrees: false, includeSubdirs: true });
          if (s.filesChanged.some(fp => matcher.matches(fp))) {
            targetWs = p.workspace;
            break;
          }
        }
      }
      if (!targetWs) continue;
      const entry = ensure(targetWs);
      if (entry) {
        entry.antigravitySessionCount += 1;
        if ((s.updatedAt || 0) > entry.latestActivityAt) entry.latestActivityAt = s.updatedAt || 0;
      }
    }

    const enriched = await Promise.all([...byKey.values()].map(async item => {
      const gitInfo = await inspectWorkspaceChanges(item.workspace);
      const handoff = readHandoffHistory(item.workspace);
      const latestSyncTs = handoff.history[0]?.syncedAt ? Math.floor(Date.parse(handoff.history[0].syncedAt) / 1000) : null;
      return {
        ...item,
        branch: gitInfo.branch,
        isGitRepo: gitInfo.isGitRepo,
        worktreeCount: gitInfo.worktrees.length,
        changedFileCount: gitInfo.changedFiles.length,
        lastSyncedAt: latestSyncTs,
      };
    }));

    enriched.sort((a, b) =>
      (b.changedFileCount > 0 ? 1 : 0) - (a.changedFileCount > 0 ? 1 : 0)
      || (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0)
      || (b.latestActivityAt || 0) - (a.latestActivityAt || 0)
      || a.name.localeCompare(b.name),
    );

    if (watcher) {
      watcher.setWorkspaces(enriched.map(p => p.workspace));
    }

    return { projects: enriched, env: getEnvironmentStatus() };
  }

  function addProject(workspaceInput) {
    const resolved = parseWorkspace(workspaceInput);
    if (!existsSync(resolved)) throw new Error(`Directory does not exist: ${resolved}`);
    const list = loadCustomProjects(customProjectsPath);
    const key = normalizeWorkspaceKey(resolved);
    if (!list.some(p => normalizeWorkspaceKey(p.workspace) === key)) {
      list.push({ workspace: resolved, name: path.basename(resolved), addedAt: new Date().toISOString() });
      saveCustomProjects(customProjectsPath, list);
    }
    return { workspace: resolved, name: path.basename(resolved) };
  }

  function removeProject(workspaceInput) {
    const resolved = parseWorkspace(workspaceInput);
    const key = normalizeWorkspaceKey(resolved);
    const list = loadCustomProjects(customProjectsPath).filter(p => normalizeWorkspaceKey(p.workspace) !== key);
    saveCustomProjects(customProjectsPath, list);
    return { removed: resolved };
  }

  async function inspectProject(workspaceInput) {
    const workspace = parseWorkspace(workspaceInput);
    const gitContext = options.resolveGitContext ? await options.resolveGitContext(workspace) : await resolveGitContext(workspace);
    const [gitState, codexSessions] = await Promise.all([
      inspectWorkspaceChanges(workspace),
      fetchCodexSessionsForWorkspace(workspace, gitContext, { limit: 12 }),
    ]);
    const antigravitySessions = listAntigravitySessions({ dataDir, brainDir, workspace, gitContext, limit: 12 });
    const hookEvents = readHookEvents({ dataDir, workspace, gitContext, limit: 100 });
    const handoff = readHandoffHistory(workspace);

    const attribution = attributeWorkspaceChanges({
      workspace,
      changedFiles: gitState.changedFiles,
      codexSessions,
      antigravitySessions,
      hookEvents,
      lastByDirection: handoff.lastByDirection,
    });

    const workspaceSummary = summarizeWorkspaceBridgeStatus({
      gitState,
      attribution,
      codexSessions,
      antigravitySessions,
      hookEvents,
      handoff,
    });

    return {
      workspace,
      name: path.basename(workspace),
      gitState,
      codexSessions,
      antigravitySessions,
      hookEvents: hookEvents.slice(0, 20),
      attribution,
      workspaceSummary,
      handoff,
      env: getEnvironmentStatus(),
    };
  }

  async function resolveSyncInput(payload) {
    const workspace = parseWorkspace(payload.workspace);
    const targetWorkspace = payload.targetWorkspace ? parseWorkspace(payload.targetWorkspace) : workspace;
    const gitState = await inspectWorkspaceChanges(workspace);
    const relPaths = (payload.files || []).map(f => (typeof f === 'string' ? f : f.relPath || f.path)).filter(Boolean);
    const worktreeStatus = normalizeWorkspaceKey(workspace) !== normalizeWorkspaceKey(targetWorkspace)
      ? await checkCrossWorktreeStatus(workspace, targetWorkspace, relPaths)
      : null;

    return {
      workspace,
      targetWorkspace,
      direction: payload.direction,
      sourceAgent: payload.sourceAgent,
      session: payload.session || null,
      files: payload.files || [],
      branch: gitState.branch,
      worktreeStatus,
      reason: payload.reason || '',
      verified: payload.verified || [],
      todos: payload.todos || [],
      customNotes: payload.customNotes || '',
      changeFingerprint: payload.changeFingerprint || gitState.changeFingerprint,
      force: Boolean(payload.force),
    };
  }

  async function previewSync(payload) {
    const resolved = await resolveSyncInput(payload);
    return {
      ...resolved,
      markdown: buildHandoffMarkdown(resolved),
    };
  }

  function getSettings() {
    return loadSettings(dataDir);
  }

  function updateSettings(patch) {
    return saveSettings(dataDir, patch);
  }

  function resetUserSettings() {
    return resetSettings(dataDir);
  }

  function getCustomProjects() {
    return loadCustomProjects(customProjectsPath);
  }

  async function getAccountsInfo() {
    const env = getEnvironmentStatus();
    const projectCount = discoverAntigravityProjects({ geminiConfigDir }).length;
    return inspectAccounts({
      codexHome,
      geminiConfigDir,
      brainDir,
      dataDir,
      codexConnected: env.codexConnected,
      codexError: env.codexError,
      codexSkillInstalled: env.codexSkillInstalled,
      codexSkillPath: env.paths.codexSkillPath,
      antigravityHookInstalled: env.antigravityHookInstalled,
      hookConfigPath: env.paths.hookConfigPath,
      hookScriptPath: env.paths.hookScriptPath,
      projectCount,
    });
  }

  function buildLatestSessionFallback(detail) {
    const agy = detail.antigravitySessions?.[0] || null;
    const codex = detail.codexSessions?.[0] || null;
    const hook = detail.hookEvents?.[0] || null;
    const hookTs = hook?.timestampMs ? Math.floor(hook.timestampMs / 1000) : 0;
    const agyTs = Math.max(agy?.updatedAt || 0, hookTs);
    const codexTs = codex?.updatedAt || 0;

    if (!agy && !codex && !hook) return null;

    if (agyTs >= codexTs && (agy || hook)) {
      const session = agy || {
        id: hook.conversationId || 'hook-session',
        agent: 'antigravity',
        title: (hook.lastUserInput || '').replace(/\s+/g, ' ').trim().slice(0, 140) || 'Antigravity Hook 记录',
        updatedAt: hookTs,
        filesChanged: hook.editedFiles || [],
        commands: hook.commandLine ? [hook.commandLine] : [],
      };
      return {
        direction: 'antigravity-to-codex',
        sourceAgent: 'Antigravity',
        session,
      };
    }

    if (codex) {
      return {
        direction: 'codex-to-antigravity',
        sourceAgent: 'Codex',
        session: codex,
      };
    }

    return null;
  }

  function buildBatchJobsForDetail(detail) {
    const cards = detail.attribution?.cards || [];
    const attributedCards = cards
      .filter(c => c.attribution === 'antigravity' || c.attribution === 'codex')
      .sort((a, b) => (a.session?.updatedAt || 0) - (b.session?.updatedAt || 0));

    if (attributedCards.length > 0) {
      return attributedCards.map(card => ({
        direction: card.direction,
        sourceAgent: card.direction === 'antigravity-to-codex' ? 'Antigravity' : 'Codex',
        session: card.session || null,
        files: card.files || [],
        changeFingerprint: card.changeFingerprint,
        reason: card.session?.lastUserInput || card.session?.title || '',
      }));
    }

    const ambCard = cards.find(c => c.status === 'pending_confirmation');
    if (ambCard) {
      const lastAgent = detail.workspaceSummary?.lastModifiedAgent;
      let picked = null;
      if (lastAgent === 'antigravity') {
        picked = {
          direction: 'antigravity-to-codex',
          sourceAgent: 'Antigravity',
          session: detail.antigravitySessions?.[0] || null,
        };
      } else if (lastAgent === 'codex') {
        picked = {
          direction: 'codex-to-antigravity',
          sourceAgent: 'Codex',
          session: detail.codexSessions?.[0] || null,
        };
      } else {
        picked = buildLatestSessionFallback(detail);
      }

      if (!picked) return [];
      return [{
        direction: picked.direction,
        sourceAgent: picked.sourceAgent,
        session: picked.session,
        files: ambCard.files || [],
        changeFingerprint: ambCard.changeFingerprint,
        reason: picked.session?.lastUserInput || picked.session?.title || '',
      }];
    }

    const latest = buildLatestSessionFallback(detail);
    if (!latest) return [];
    return [{
      direction: latest.direction,
      sourceAgent: latest.sourceAgent,
      session: latest.session,
      files: (latest.session?.filesChanged || []).map(fp => ({ relPath: fp, gitStatus: 'M' })),
      changeFingerprint: `session:${latest.session.id}:${latest.session.updatedAt || 0}`,
      reason: latest.session?.lastUserInput || latest.session?.title || '',
    }];
  }

  /**
   * Sync the latest handoff state across recent active workspaces regardless of which Agent updated them.
   */
  async function syncAllRecent({ workspace = null, limit = 15, force = false } = {}) {
    const settings = loadSettings(dataDir);
    let candidates = [];
    if (workspace) {
      candidates = [parseWorkspace(workspace)];
    } else {
      const { projects } = await listProjects();
      const cap = Math.max(1, Number(limit) || 15);
      candidates = projects
        .filter(p => p.changedFileCount > 0 || p.codexSessionCount > 0 || p.antigravitySessionCount > 0)
        .slice(0, cap)
        .map(p => p.workspace);
    }

    let syncedCount = 0;
    let skippedDuplicateCount = 0;
    let skippedUnattributedCount = 0;
    let errorCount = 0;
    const results = [];

    for (const ws of candidates) {
      try {
        const detail = await inspectProject(ws);
        const jobs = buildBatchJobsForDetail(detail);
        if (jobs.length === 0) {
          skippedUnattributedCount += 1;
          results.push({ workspace: ws, name: detail.name, status: 'skipped_unattributed' });
          continue;
        }

        for (const job of jobs) {
          const res = executeHandoffSync({
            workspace: ws,
            targetWorkspace: ws,
            direction: job.direction,
            sourceAgent: job.sourceAgent,
            session: job.session,
            files: job.files,
            branch: detail.gitState.branch,
            reason: job.reason,
            changeFingerprint: job.changeFingerprint,
            force: Boolean(force) || !settings.skipDuplicateFingerprint,
            updateAntigravityRule: settings.updateAntigravityRule,
          });
          if (res.skippedDuplicate) {
            skippedDuplicateCount += 1;
          } else {
            syncedCount += 1;
          }
          results.push({
            workspace: ws,
            name: detail.name,
            direction: job.direction,
            sourceAgent: job.sourceAgent,
            status: res.skippedDuplicate ? 'skipped_duplicate' : 'synced',
            handoffPath: res.handoffPath,
          });
        }
      } catch (error) {
        errorCount += 1;
        results.push({ workspace: ws, status: 'error', error: error.message });
      }
    }

    return {
      ok: errorCount === 0,
      totalChecked: candidates.length,
      syncedCount,
      skippedDuplicateCount,
      skippedUnattributedCount,
      errorCount,
      results,
    };
  }

  async function runSync(payload) {
    const settings = loadSettings(dataDir);
    const resolved = await resolveSyncInput(payload);
    const result = executeHandoffSync({
      ...resolved,
      force: Boolean(payload.force) || !settings.skipDuplicateFingerprint,
      updateAntigravityRule: payload.updateAntigravityRule !== undefined
        ? Boolean(payload.updateAntigravityRule)
        : settings.updateAntigravityRule,
    });
    return {
      ...result,
      worktreeStatus: resolved.worktreeStatus,
    };
  }

  async function getLiveSnapshot({ activeWorkspace = null, inspectedWorkspace = null } = {}) {
    const recent = await listRecentSessions({ workspace: activeWorkspace || null });
    const agySignature = recent.antigravitySessions
      .map(s => `${s.id}:${s.updatedAt || 0}:${s.title || ''}:${s.filesChanged?.length || 0}`)
      .join('|');
    const codexSignature = recent.codexSessions
      .map(s => `${s.id}:${s.updatedAt || 0}:${s.title || ''}:${s.gitBranch || ''}`)
      .join('|');

    let projectDetail = null;
    let projectSignature = '';
    if (inspectedWorkspace) {
      try {
        const resolved = parseWorkspace(inspectedWorkspace);
        if (existsSync(resolved)) {
          projectDetail = await inspectProject(resolved);
          projectSignature = [
            projectDetail.gitState.changeFingerprint,
            projectDetail.workspaceSummary?.lastModifiedAgent || '',
            projectDetail.workspaceSummary?.syncStatus || '',
            projectDetail.handoff?.history?.[0]?.syncedAt || '',
            projectDetail.hookEvents?.[0]?.timestampMs || 0,
            projectDetail.attribution?.cards?.length || 0,
          ].join('|');
        }
      } catch {
        projectDetail = null;
      }
    }

    return {
      timestamp: Date.now(),
      antigravitySessions: recent.antigravitySessions,
      codexSessions: recent.codexSessions,
      projectDetail,
      agySignature,
      codexSignature,
      projectSignature,
      env: recent.env,
    };
  }

  function attachSessionLogWatcher(dir, { recursive = false, debounceMs = 450, source, filterFn = null }, onChange) {
    if (!dir || !existsSync(dir)) return;
    let timer = null;
    try {
      const handle = watch(dir, { recursive }, (_eventType, filename) => {
        const rel = filename ? String(filename).replace(/\\/g, '/') : '';
        if (filterFn && !filterFn(rel)) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          extraTimers.delete(timer);
          timer = null;
          onChange?.({
            type: 'session-log',
            source,
            file: rel || null,
            timestamp: Date.now(),
          });
        }, debounceMs);
        extraTimers.add(timer);
      });
      handle.on('error', () => {});
      extraWatchers.push(handle);
    } catch {
      // Ignore platforms or missing directories that reject fs.watch
    }
  }

  function startWatching(onChange) {
    if (!watcher) {
      watcher = createWorkspaceWatcher(
        ev => onChange?.({ type: 'workspace', ...ev }),
        { debounceMs: 600 },
      );
      attachSessionLogWatcher(
        dataDir,
        {
          recursive: false,
          debounceMs: 450,
          source: 'antigravity-hook',
          filterFn: rel => !rel || rel.endsWith('antigravity-events.jsonl'),
        },
        onChange,
      );
      attachSessionLogWatcher(
        brainDir,
        {
          recursive: true,
          debounceMs: 800,
          source: 'antigravity-brain',
          filterFn: rel => {
            if (!rel) return true;
            const lower = rel.toLowerCase();
            return !lower.includes('tempmediastorage')
              && !lower.includes('.user_uploaded')
              && !lower.includes('/scratch/')
              && !lower.startsWith('scratch/');
          },
        },
        onChange,
      );
    }
    return watcher;
  }

  function stopWatching() {
    watcher?.close();
    watcher = null;
    for (const timer of extraTimers) clearTimeout(timer);
    extraTimers.clear();
    while (extraWatchers.length > 0) {
      try {
        extraWatchers.pop()?.close();
      } catch {
        // ignore close error
      }
    }
  }

  function dispose() {
    stopWatching();
    codexClient?.close();
    codexClient = null;
  }

  return {
    getSettings,
    updateSettings,
    resetSettings: resetUserSettings,
    getCustomProjects,
    getAccountsInfo,
    getEnvironmentStatus,
    installIntegrations,
    listProjects,
    addProject,
    removeProject,
    inspectProject,
    listRecentSessions,
    loadCodexSessionDetail,
    previewSync,
    runSync,
    syncAllRecent,
    getLiveSnapshot,
    startWatching,
    stopWatching,
    dispose,
  };
}
