import { createHash } from 'node:crypto';
import { toWorkspaceRelativePath } from './antigravity-reader.mjs';
import { isIgnoredSyncPath } from './git-monitor.mjs';

function buildSessionLookup(sessions, workspace) {
  const map = new Map();
  for (const session of sessions ?? []) {
    const files = Array.isArray(session.filesChanged) ? session.filesChanged : [];
    for (const rawFile of files) {
      const rel = toWorkspaceRelativePath(rawFile, workspace);
      if (!rel || isIgnoredSyncPath(rel)) continue;
      const list = map.get(rel) || [];
      list.push(session);
      map.set(rel, list);
    }
  }
  for (const list of map.values()) {
    list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }
  return map;
}

function groupFingerprint(files, sessionId, direction) {
  const raw = `${direction}|${sessionId || 'none'}|${files.map(f => `${f.relPath}:${f.sha256}`).sort().join('|')}`;
  return createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

/**
 * Attribute current workspace file changes to Codex sessions, Antigravity sessions, or mark them ambiguous.
 */
export function attributeWorkspaceChanges({
  workspace,
  changedFiles = [],
  codexSessions = [],
  antigravitySessions = [],
  hookEvents = [],
  lastByDirection = {},
} = {}) {
  const activeFiles = changedFiles.filter(f => !isIgnoredSyncPath(f.relPath));
  if (activeFiles.length === 0) {
    return { cards: [], ambiguousCount: 0, readyCount: 0 };
  }

  const codexByFile = buildSessionLookup(codexSessions, workspace);
  const agyByFile = buildSessionLookup(antigravitySessions, workspace);

  // Also enrich Antigravity lookup from raw hook events in case transcript was not flushed yet.
  for (const ev of hookEvents ?? []) {
    if (!Array.isArray(ev.editedFiles)) continue;
    for (const rawFile of ev.editedFiles) {
      const rel = toWorkspaceRelativePath(rawFile, workspace);
      if (!rel || isIgnoredSyncPath(rel)) continue;
      const existing = agyByFile.get(rel) || [];
      if (!existing.some(s => s.id === ev.conversationId)) {
        existing.push({
          id: ev.conversationId || 'hook-session',
          agent: 'antigravity',
          title: (ev.lastUserInput || '').replace(/\s+/g, ' ').trim().slice(0, 140) || `Antigravity 会话 ${String(ev.conversationId || '').slice(0, 8)}`,
          updatedAt: Math.floor((ev.timestampMs || Date.now()) / 1000),
          summaryExcerpt: '',
          filesChanged: ev.editedFiles,
          commands: ev.commandLine ? [ev.commandLine] : [],
        });
        agyByFile.set(rel, existing);
      }
    }
  }

  const codexGroups = new Map();
  const agyGroups = new Map();
  const bothModifiedFiles = [];
  const unattributedFiles = [];

  for (const file of activeFiles) {
    const codexMatches = codexByFile.get(file.relPath) || [];
    const agyMatches = agyByFile.get(file.relPath) || [];

    if (codexMatches.length > 0 && agyMatches.length > 0) {
      bothModifiedFiles.push({
        ...file,
        codexSession: codexMatches[0],
        antigravitySession: agyMatches[0],
      });
    } else if (codexMatches.length > 0) {
      const winner = codexMatches[0];
      const group = codexGroups.get(winner.id) || { session: winner, files: [] };
      group.files.push(file);
      codexGroups.set(winner.id, group);
    } else if (agyMatches.length > 0) {
      const winner = agyMatches[0];
      const group = agyGroups.get(winner.id) || { session: winner, files: [] };
      group.files.push(file);
      agyGroups.set(winner.id, group);
    } else {
      unattributedFiles.push(file);
    }
  }

  const cards = [];

  for (const group of codexGroups.values()) {
    const fp = groupFingerprint(group.files, group.session.id, 'codex-to-antigravity');
    const prev = lastByDirection['codex-to-antigravity'];
    const alreadySynced = Boolean(prev && prev.changeFingerprint === fp && prev.sessionId === group.session.id);
    cards.push({
      id: `codex:${group.session.id}`,
      attribution: 'codex',
      status: alreadySynced ? 'synced' : 'ready',
      direction: 'codex-to-antigravity',
      sourceAgent: 'Codex',
      targetAgent: 'Antigravity',
      session: group.session,
      files: group.files,
      changeFingerprint: fp,
      alreadySynced,
      reason: 'matched_codex_session',
    });
  }

  for (const group of agyGroups.values()) {
    const fp = groupFingerprint(group.files, group.session.id, 'antigravity-to-codex');
    const prev = lastByDirection['antigravity-to-codex'];
    const alreadySynced = Boolean(prev && prev.changeFingerprint === fp && prev.sessionId === group.session.id);
    cards.push({
      id: `antigravity:${group.session.id}`,
      attribution: 'antigravity',
      status: alreadySynced ? 'synced' : 'ready',
      direction: 'antigravity-to-codex',
      sourceAgent: 'Antigravity',
      targetAgent: 'Codex',
      session: group.session,
      files: group.files,
      changeFingerprint: fp,
      alreadySynced,
      reason: 'matched_antigravity_session',
    });
  }

  const candidateSessions = [
    ...(codexSessions ?? []).slice(0, 6).map(s => ({ ...s, agent: 'codex' })),
    ...(antigravitySessions ?? []).slice(0, 6).map(s => ({ ...s, agent: 'antigravity' })),
  ].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  if (bothModifiedFiles.length > 0) {
    const fp = groupFingerprint(bothModifiedFiles, 'both', 'ambiguous');
    cards.push({
      id: 'ambiguous:both',
      attribution: 'ambiguous',
      status: 'pending_confirmation',
      direction: null,
      sourceAgent: '来源待确认（双端均改动）',
      targetAgent: null,
      session: null,
      files: bothModifiedFiles,
      candidateSessions,
      changeFingerprint: fp,
      alreadySynced: false,
      reason: 'both_agents_modified',
    });
  }

  if (unattributedFiles.length > 0) {
    const fp = groupFingerprint(unattributedFiles, 'manual', 'ambiguous');
    cards.push({
      id: 'ambiguous:manual',
      attribution: 'ambiguous',
      status: 'pending_confirmation',
      direction: null,
      sourceAgent: '来源待确认（手动编辑/未归因）',
      targetAgent: null,
      session: null,
      files: unattributedFiles,
      candidateSessions,
      changeFingerprint: fp,
      alreadySynced: false,
      reason: 'manual_or_unattributed',
    });
  }

  cards.sort((a, b) => {
    const rank = item => (item.status === 'ready' ? 0 : item.status === 'pending_confirmation' ? 1 : 2);
    return rank(a) - rank(b) || (b.session?.updatedAt || 0) - (a.session?.updatedAt || 0);
  });

  return {
    cards,
    ambiguousCount: cards.filter(c => c.status === 'pending_confirmation').length,
    readyCount: cards.filter(c => c.status === 'ready').length,
  };
}

/**
 * Summarize workspace-level last modifying agent and overall sync status for the Workbench header.
 */
export function summarizeWorkspaceBridgeStatus({
  gitState = null,
  attribution = null,
  codexSessions = [],
  antigravitySessions = [],
  hookEvents = [],
  handoff = null,
} = {}) {
  const dirtyFileCount = gitState?.changedFiles?.length || 0;
  const lastHistory = handoff?.history?.[0] || null;
  const lastSyncedAt = lastHistory?.syncedAt || null;

  let lastModifiedAgent = 'none';
  let lastModifiedBy = '暂无记录';
  let lastModifiedAt = null;
  let syncStatus = 'unsynced';
  let syncStatusLabel = '未同步';

  if (dirtyFileCount > 0) {
    const cards = attribution?.cards || [];
    const agyCard = cards.find(c => c.attribution === 'antigravity');
    const codexCard = cards.find(c => c.attribution === 'codex');
    const bothCard = cards.find(c => c.id === 'ambiguous:both');
    const manualCard = cards.find(c => c.id === 'ambiguous:manual');

    const latestHookTs = hookEvents?.[0]?.timestampMs ? Math.floor(hookEvents[0].timestampMs / 1000) : 0;
    const agyTs = Math.max(agyCard?.session?.updatedAt || 0, agyCard ? latestHookTs : 0);
    const codexTs = codexCard?.session?.updatedAt || 0;

    if (agyCard && codexCard) {
      if (codexTs > agyTs) {
        lastModifiedAgent = 'codex';
        lastModifiedBy = 'Codex';
        lastModifiedAt = codexTs;
      } else {
        lastModifiedAgent = 'antigravity';
        lastModifiedBy = 'Antigravity';
        lastModifiedAt = agyTs;
      }
    } else if (agyCard) {
      lastModifiedAgent = 'antigravity';
      lastModifiedBy = 'Antigravity';
      lastModifiedAt = agyTs || null;
    } else if (codexCard) {
      lastModifiedAgent = 'codex';
      lastModifiedBy = 'Codex';
      lastModifiedAt = codexTs || null;
    } else if (bothCard) {
      lastModifiedAgent = 'both';
      lastModifiedBy = '双端均有改动';
      lastModifiedAt = Math.max(latestHookTs, codexSessions?.[0]?.updatedAt || 0) || null;
    } else if (manualCard) {
      lastModifiedAgent = 'manual';
      lastModifiedBy = '本地手动编辑';
      const maxMtime = Math.max(...(manualCard.files || []).map(f => (f.mtimeMs ? Math.floor(f.mtimeMs / 1000) : 0)), 0);
      lastModifiedAt = maxMtime || null;
    }

    if ((attribution?.ambiguousCount || 0) > 0) {
      syncStatus = 'needs_confirmation';
      syncStatusLabel = '待确认';
    } else if ((attribution?.readyCount || 0) > 0) {
      syncStatus = 'pending';
      syncStatusLabel = '待同步';
    } else {
      syncStatus = 'synced';
      syncStatusLabel = '已同步';
    }
  } else {
    const agyTs = antigravitySessions?.[0]?.updatedAt || 0;
    const codexTs = codexSessions?.[0]?.updatedAt || 0;
    const histTs = lastSyncedAt ? Math.floor(Date.parse(lastSyncedAt) / 1000) : 0;

    if (Math.max(agyTs, codexTs, histTs) > 0) {
      if (agyTs >= codexTs && agyTs >= histTs) {
        lastModifiedAgent = 'antigravity';
        lastModifiedBy = 'Antigravity';
        lastModifiedAt = agyTs;
      } else if (codexTs >= histTs) {
        lastModifiedAgent = 'codex';
        lastModifiedBy = 'Codex';
        lastModifiedAt = codexTs;
      } else {
        const src = String(lastHistory?.sourceAgent || '').toLowerCase();
        lastModifiedAgent = src === 'codex' ? 'codex' : (src === 'antigravity' ? 'antigravity' : 'manual');
        lastModifiedBy = lastHistory?.sourceAgent || '本地记录';
        lastModifiedAt = histTs;
      }
    }

    if (handoff?.handoffExists || (handoff?.history?.length || 0) > 0) {
      syncStatus = 'synced';
      syncStatusLabel = '已同步';
    } else {
      syncStatus = 'unsynced';
      syncStatusLabel = '未同步';
    }
  }

  return {
    dirtyFileCount,
    lastModifiedAgent,
    lastModifiedBy,
    lastModifiedAt,
    syncStatus,
    syncStatusLabel,
    lastSyncedAt,
  };
}
