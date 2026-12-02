const api = window.codravityApi;

const state = {
  appInfo: null,
  activeView: 'workbench',
  activeSettingsSection: 'accounts',
  settings: null,
  accounts: null,
  env: null,
  projects: [],
  customProjects: [],
  activeWorkspace: '', // '' means all projects
  agySessions: [],
  codexSessions: [],
  agySearch: '',
  codexSearch: '',
  selectedSide: null, // 'antigravity' | 'codex'
  selectedSession: null,
  projectDetail: null,
  projectDetailCache: new Map(),
  selectionSeq: 0,
  direction: 'antigravity-to-codex',
  selectedChangeGroupId: null,
  filesExpanded: false,
  targetWorktree: '',
  pendingPayload: null,
  previewMarkdown: '',
  activeDetailTab: 'preview',
  logModalOpen: false,
  updateInfo: null,
  updateModalOpen: false,
  checkingUpdate: false,
  downloadingUpdate: false,
  syncingAll: false,
  livePollInFlight: false,
  lastAgySig: '',
  lastCodexSig: '',
  lastProjectSig: '',
  lastMonitorAt: null,
  pendingSyncSummary: null,
};

let toastTimer = null;
let livePollTimer = null;
let liveActivityDebounce = null;
const systemDarkQuery = window.matchMedia('(prefers-color-scheme: dark)');

const el = {
  navTabs: document.querySelectorAll('.nav-tab'),
  navCenterAction: document.getElementById('nav-center-action'),
  navWorkbenchTools: document.getElementById('nav-workbench-tools'),
  syncAllBtn: document.getElementById('sync-all-btn'),
  syncAllLabel: document.getElementById('sync-all-label'),
  syncAllBadge: document.getElementById('sync-all-badge'),
  agyPendingBadge: document.getElementById('agy-pending-badge'),
  codexPendingBadge: document.getElementById('codex-pending-badge'),
  liveMonitorPill: document.getElementById('live-monitor-pill'),
  liveMonitorLabel: document.getElementById('live-monitor-label'),
  navUpdatePill: document.getElementById('nav-update-pill'),
  navUpdateLabel: document.getElementById('nav-update-label'),
  navStatusPill: document.getElementById('nav-status-pill'),
  navStatusLabel: document.getElementById('nav-status-label'),
  refreshBtn: document.getElementById('refresh-btn'),
  toast: document.getElementById('toast'),
  viewWorkbench: document.getElementById('view-workbench'),
  viewSettings: document.getElementById('view-settings'),
  setupNudge: document.getElementById('setup-nudge'),
  nudgeQuickInstallBtn: document.getElementById('nudge-quick-install-btn'),
  nudgeOpenSettingsBtn: document.getElementById('nudge-open-settings-btn'),
  workspaceFilterSelect: document.getElementById('workspace-filter-select'),
  addProjectBtn: document.getElementById('add-project-btn'),
  openSyncLogBtn: document.getElementById('open-sync-log-btn'),
  syncLogCount: document.getElementById('sync-log-count'),
  contextWorkspaceName: document.getElementById('context-workspace-name'),
  contextWorkspaceBranch: document.getElementById('context-workspace-branch'),
  contextLastActor: document.getElementById('context-last-actor'),
  contextLastActorText: document.getElementById('context-last-actor-text'),
  contextSyncStatus: document.getElementById('context-sync-status'),
  contextSyncStatusText: document.getElementById('context-sync-status-text'),
  bridgeControlsRow: document.getElementById('bridge-controls-row'),
  worktreeBar: document.getElementById('worktree-bar'),
  targetWorktreeSelect: document.getElementById('target-worktree-select'),
  agyCount: document.getElementById('agy-count'),
  agySearch: document.getElementById('agy-search'),
  agySessionsList: document.getElementById('agy-sessions-list'),
  codexCount: document.getElementById('codex-count'),
  codexSearch: document.getElementById('codex-search'),
  codexSessionsList: document.getElementById('codex-sessions-list'),
  endpointLeftBadge: document.getElementById('endpoint-left-badge'),
  endpointRightBadge: document.getElementById('endpoint-right-badge'),
  directionSwitchBtn: document.getElementById('direction-switch-btn'),
  directionSwitchLabel: document.getElementById('direction-switch-label'),
  changeGroupsBar: document.getElementById('change-groups-bar'),
  bridgeSourceTitle: document.getElementById('bridge-source-title'),
  bridgeSourceMeta: document.getElementById('bridge-source-meta'),
  bridgeSourceSummary: document.getElementById('bridge-source-summary'),
  worktreeWarning: document.getElementById('worktree-warning'),
  bridgeFilesSection: document.getElementById('bridge-files-section'),
  bridgeFilesCount: document.getElementById('bridge-files-count'),
  toggleFilesBtn: document.getElementById('toggle-files-btn'),
  bridgeFilesList: document.getElementById('bridge-files-list'),
  ambiguousBar: document.getElementById('ambiguous-bar'),
  ambiguousDirectionSelect: document.getElementById('ambiguous-direction-select'),
  ambiguousSessionSelect: document.getElementById('ambiguous-session-select'),
  customNotesInput: document.getElementById('custom-notes-input'),
  syncAgyToCodexBtn: document.getElementById('sync-agy-to-codex-btn'),
  syncCodexToAgyBtn: document.getElementById('sync-codex-to-agy-btn'),
  copyPromptBtn: document.getElementById('copy-prompt-btn'),
  openHandoffBtn: document.getElementById('open-handoff-btn'),
  syncLogModal: document.getElementById('sync-log-modal'),
  modalWorkspaceTitle: document.getElementById('modal-workspace-title'),
  modalCopyBtn: document.getElementById('modal-copy-btn'),
  modalOpenBtn: document.getElementById('modal-open-btn'),
  closeSyncLogBtn: document.getElementById('close-sync-log-btn'),
  detailTabs: document.getElementById('detail-tabs'),
  handoffPreviewCode: document.getElementById('handoff-preview-code'),
  historyList: document.getElementById('history-list'),
  evidenceList: document.getElementById('evidence-list'),
  settingsNavItems: document.querySelectorAll('.settings-nav-item'),
  codexAccountBody: document.getElementById('codex-account-body'),
  agyAccountBody: document.getElementById('agy-account-body'),
  settingsInstallIntegrationsBtn: document.getElementById('settings-install-integrations-btn'),
  settingsOpenHooksBtn: document.getElementById('settings-open-hooks-btn'),
  settingsRefreshAccountsBtn: document.getElementById('settings-refresh-accounts-btn'),
  themeCards: document.getElementById('theme-cards'),
  densitySegmented: document.getElementById('density-segmented'),
  settingSessionLimit: document.getElementById('setting-session-limit'),
  settingMaskEmail: document.getElementById('setting-mask-email'),
  settingLiveMonitor: document.getElementById('setting-live-monitor'),
  settingLiveInterval: document.getElementById('setting-live-interval'),
  settingUpdateRule: document.getElementById('setting-update-rule'),
  settingSkipDup: document.getElementById('setting-skip-dup'),
  settingAutoCopy: document.getElementById('setting-auto-copy'),
  settingsAddProjectBtn: document.getElementById('settings-add-project-btn'),
  settingsProjectsList: document.getElementById('settings-projects-list'),
  settingsDataDirText: document.getElementById('settings-data-dir-text'),
  settingsOpenDataDirBtn: document.getElementById('settings-open-datadir-btn'),
  settingsResetBtn: document.getElementById('settings-reset-btn'),
  aboutVersionTitle: document.getElementById('about-version-title'),
  settingAutoCheckUpdates: document.getElementById('setting-auto-check-updates'),
  updateStatusText: document.getElementById('update-status-text'),
  checkUpdateBtn: document.getElementById('check-update-btn'),
  openUpdateModalBtn: document.getElementById('open-update-modal-btn'),
  openReleasesBtn: document.getElementById('open-releases-btn'),
  updateModal: document.getElementById('update-modal'),
  closeUpdateModalBtn: document.getElementById('close-update-modal-btn'),
  updateVersionBadge: document.getElementById('update-version-badge'),
  updateAssetMeta: document.getElementById('update-asset-meta'),
  updateReleaseNotes: document.getElementById('update-release-notes'),
  dismissUpdateBtn: document.getElementById('dismiss-update-btn'),
  updateOpenReleaseBtn: document.getElementById('update-open-release-btn'),
  downloadUpdateBtn: document.getElementById('download-update-btn'),
  syncProgressCard: document.getElementById('sync-progress-card'),
  syncProgressText: document.getElementById('sync-progress-text'),
  syncProgressMeta: document.getElementById('sync-progress-meta'),
  syncProgressFill: document.getElementById('sync-progress-fill'),
  syncProgressSub: document.getElementById('sync-progress-sub'),
};

let progressHideTimer = null;

function showSyncProgress({ percent = 0, text = '', meta = '', sub = '', done = false } = {}) {
  if (!el.syncProgressCard) return;
  if (progressHideTimer) {
    clearTimeout(progressHideTimer);
    progressHideTimer = null;
  }
  const pct = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
  el.syncProgressCard.classList.remove('hidden');
  el.syncProgressCard.classList.toggle('is-done', Boolean(done));
  el.syncProgressCard.setAttribute('aria-valuenow', String(pct));
  el.syncProgressText.textContent = text || '正在同步...';
  el.syncProgressMeta.textContent = meta || `${pct}%`;
  el.syncProgressFill.style.width = `${pct}%`;
  el.syncProgressSub.textContent = sub || '';
}

function hideSyncProgress(delayMs = 0) {
  if (!el.syncProgressCard) return;
  if (progressHideTimer) clearTimeout(progressHideTimer);
  if (delayMs > 0) {
    progressHideTimer = setTimeout(() => {
      progressHideTimer = null;
      el.syncProgressCard.classList.add('hidden');
      el.syncProgressCard.classList.remove('is-done');
    }, delayMs);
    return;
  }
  el.syncProgressCard.classList.add('hidden');
  el.syncProgressCard.classList.remove('is-done');
}

function showToast(msg, kind = 'info') {
  if (toastTimer) clearTimeout(toastTimer);
  if (!msg) {
    el.toast.className = 'toast hidden';
    el.toast.textContent = '';
    return;
  }
  el.toast.textContent = msg;
  el.toast.className = `toast ${kind}`;
  toastTimer = setTimeout(() => {
    el.toast.className = 'toast hidden';
  }, 4000);
}

function formatTime(ts) {
  if (!ts) return '未知时间';
  const ms = typeof ts === 'string' ? Date.parse(ts) : (ts > 1e12 ? ts : ts * 1000);
  if (!Number.isFinite(ms)) return String(ts);
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms));
}

function cacheKey(ws) {
  return String(ws || '').trim().toLowerCase();
}

function renderLiveMonitorPill() {
  if (!el.liveMonitorPill) return;
  const enabled = state.settings?.liveMonitorEnabled !== false;
  const interval = state.settings?.liveMonitorIntervalSec || 3;
  el.liveMonitorPill.classList.toggle('active', enabled);
  el.liveMonitorLabel.textContent = enabled ? '实时监控' : '监控已暂停';
  const lastText = state.lastMonitorAt ? ` · 最近检测 ${formatTime(state.lastMonitorAt)}` : '';
  el.liveMonitorPill.title = enabled
    ? `实时动态监控已开启（每 ${interval} 秒自动追踪会话日志与工作区改动${lastText}），点击可暂停`
    : '实时动态监控已暂停，点击恢复自动追踪';
}

function applyAppearance(settings) {
  if (!settings) return;
  const resolvedTheme = settings.theme === 'system'
    ? (systemDarkQuery.matches ? 'dark' : 'light')
    : settings.theme;
  document.documentElement.setAttribute('data-theme', resolvedTheme);
  document.documentElement.setAttribute('data-density', settings.density || 'comfortable');

  for (const card of el.themeCards.querySelectorAll('.theme-card')) {
    card.classList.toggle('active', card.dataset.theme === settings.theme);
  }
  for (const btn of el.densitySegmented.querySelectorAll('.seg-btn')) {
    btn.classList.toggle('active', btn.dataset.density === settings.density);
  }
  el.settingSessionLimit.value = String(settings.sessionLimit || 15);
  el.settingMaskEmail.checked = Boolean(settings.maskAccountEmail);
  if (el.settingLiveMonitor) el.settingLiveMonitor.checked = settings.liveMonitorEnabled !== false;
  if (el.settingLiveInterval) el.settingLiveInterval.value = String(settings.liveMonitorIntervalSec || 3);
  el.settingUpdateRule.checked = Boolean(settings.updateAntigravityRule);
  el.settingSkipDup.checked = Boolean(settings.skipDuplicateFingerprint);
  el.settingAutoCopy.checked = Boolean(settings.autoCopyPromptAfterSync);
  if (el.settingAutoCheckUpdates) {
    el.settingAutoCheckUpdates.checked = Boolean(settings.autoCheckUpdates);
  }
  renderLiveMonitorPill();
  restartLiveMonitor();
}

systemDarkQuery.addEventListener('change', () => {
  if (state.settings?.theme === 'system') applyAppearance(state.settings);
});

function setView(viewName) {
  state.activeView = viewName === 'settings' ? 'settings' : 'workbench';
  for (const tab of el.navTabs) {
    tab.classList.toggle('active', tab.dataset.view === state.activeView);
  }
  el.viewWorkbench.classList.toggle('active', state.activeView === 'workbench');
  el.viewSettings.classList.toggle('active', state.activeView === 'settings');
  if (el.navCenterAction) el.navCenterAction.classList.toggle('hidden', state.activeView !== 'workbench');
  el.navWorkbenchTools.classList.toggle('hidden', state.activeView !== 'workbench');
  if (state.activeView === 'settings') {
    setLogModalOpen(false);
    refreshAccountsAndCustomProjects();
  } else {
    scheduleLivePoll(120);
  }
}

function setSettingsSection(section) {
  state.activeSettingsSection = section;
  for (const item of el.settingsNavItems) {
    item.classList.toggle('active', item.dataset.section === section);
  }
  for (const panel of document.querySelectorAll('.settings-section')) {
    panel.classList.toggle('active', panel.id === `settings-${section}`);
  }
}

function setLogModalOpen(isOpen) {
  state.logModalOpen = Boolean(isOpen);
  el.syncLogModal.classList.toggle('open', state.logModalOpen);
}

function renderStatus(env) {
  if (!env) return;
  state.env = env;
  const allReady = Boolean(env.codexConnected && env.antigravityHookInstalled && env.codexSkillInstalled);
  el.navStatusPill.className = `status-pill ${allReady ? 'ok' : 'warn'}`;
  el.navStatusLabel.textContent = allReady ? '正常' : '待配置';
  el.setupNudge.classList.toggle('hidden', env.antigravityHookInstalled && env.codexSkillInstalled);
}

function renderWorkspaceOptions() {
  const prev = state.activeWorkspace;
  el.workspaceFilterSelect.replaceChildren();
  const allOpt = document.createElement('option');
  allOpt.value = '';
  allOpt.textContent = `全部项目 (${state.projects.length})`;
  el.workspaceFilterSelect.appendChild(allOpt);

  for (const proj of state.projects) {
    const opt = document.createElement('option');
    opt.value = proj.workspace;
    const dirty = proj.changedFileCount > 0 ? ` (${proj.changedFileCount})` : '';
    opt.textContent = `${proj.name}${dirty}`;
    el.workspaceFilterSelect.appendChild(opt);
  }
  el.workspaceFilterSelect.value = prev || '';
}

function updateSessionActiveClasses() {
  for (const btn of el.agySessionsList.querySelectorAll('.session-item')) {
    const active = state.selectedSide === 'antigravity' && state.selectedSession?.id === btn.dataset.sessionId;
    btn.classList.toggle('active', active);
    btn.classList.toggle('agy', active);
  }
  for (const btn of el.codexSessionsList.querySelectorAll('.session-item')) {
    const active = state.selectedSide === 'codex' && state.selectedSession?.id === btn.dataset.sessionId;
    btn.classList.toggle('active', active);
    btn.classList.toggle('codex', active);
  }
}

function renderPendingSyncBadges(summary) {
  state.pendingSyncSummary = summary || null;
  const total = summary?.totalPending || 0;
  const agyCount = summary?.antigravityCount || 0;
  const codexCount = summary?.codexCount || 0;

  if (el.agyPendingBadge) {
    el.agyPendingBadge.classList.toggle('hidden', agyCount === 0);
    el.agyPendingBadge.textContent = agyCount > 0 ? `${agyCount} 待同步` : '';
  }
  if (el.codexPendingBadge) {
    el.codexPendingBadge.classList.toggle('hidden', codexCount === 0);
    el.codexPendingBadge.textContent = codexCount > 0 ? `${codexCount} 待同步` : '';
  }
  if (el.syncAllBadge) {
    el.syncAllBadge.replaceChildren();
    el.syncAllBtn.classList.toggle('has-pending', total > 0);
    if (total === 0) {
      el.syncAllBadge.classList.add('hidden');
      el.syncAllBtn.title = '一键同步最近所有活跃工作区的最新 handoff 文档（当前均已同步）';
    } else {
      el.syncAllBadge.classList.remove('hidden');
      const totalSpan = document.createElement('span');
      totalSpan.className = 'sync-stat-total';
      totalSpan.textContent = `${total} 待同步`;
      el.syncAllBadge.appendChild(totalSpan);

      const agentParts = [];
      if (agyCount > 0) {
        const span = document.createElement('span');
        span.className = 'sync-stat-agy';
        span.textContent = `AGY ${agyCount}`;
        agentParts.push(span);
      }
      if (codexCount > 0) {
        const span = document.createElement('span');
        span.className = 'sync-stat-codex';
        span.textContent = `Codex ${codexCount}`;
        agentParts.push(span);
      }

      if (agentParts.length > 0) {
        const dot = document.createElement('span');
        dot.className = 'sync-stat-sep';
        dot.textContent = '·';
        el.syncAllBadge.appendChild(dot);

        agentParts.forEach((node, idx) => {
          if (idx > 0) {
            const slash = document.createElement('span');
            slash.className = 'sync-stat-sep';
            slash.textContent = '/';
            el.syncAllBadge.appendChild(slash);
          }
          el.syncAllBadge.appendChild(node);
        });
      }

      const wsNames = (summary?.workspaces || [])
        .map(w => `${w.name}(${w.agent === 'both' ? '双端' : w.agent === 'antigravity' ? 'AGY' : 'Codex'})`)
        .join('、');
      el.syncAllBtn.title = `一键同步 ${total} 个待同步工作区（Antigravity ${agyCount} · Codex ${codexCount}）：${wsNames}`;
    }
  }
}

function renderSessionColumn(container, sessions, side, query, countEl) {
  const q = query.trim().toLowerCase();
  const filtered = q
    ? sessions.filter(s => `${s.title || ''} ${s.workspaceName || ''} ${s.workspace || ''}`.toLowerCase().includes(q))
    : sessions;

  countEl.textContent = String(filtered.length);
  container.replaceChildren();

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = q ? '没有匹配的会话' : '暂无近期会话';
    container.appendChild(empty);
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const s of filtered) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.sessionId = s.id;
    const isActive = state.selectedSide === side && state.selectedSession?.id === s.id;
    const isPending = Boolean(s.needsSync);
    const sideClass = side === 'antigravity' ? 'agy' : 'codex';
    btn.className = `session-item${isActive ? ` active ${sideClass}` : ''}${isPending ? ` needs-sync ${sideClass}-pending` : ''}`;
    btn.addEventListener('click', () => selectSession(side, s));

    const title = document.createElement('div');
    title.className = 'session-item-title';
    title.textContent = s.title || s.id;

    const meta = document.createElement('div');
    meta.className = 'session-item-meta';

    const sub = document.createElement('span');
    sub.className = 'session-sub';
    const subParts = [];
    if (s.workspaceName) subParts.push(s.workspaceName);
    if (Array.isArray(s.filesChanged) && s.filesChanged.length > 0) {
      subParts.push(`${s.filesChanged.length} 文件`);
    } else if (s.gitBranch) {
      subParts.push(s.gitBranch);
    }
    sub.textContent = subParts.join(' · ') || '本地会话';
    if (s.workspace) sub.title = s.workspace;

    const rightMeta = document.createElement('span');
    rightMeta.className = 'session-meta-right';
    if (isPending) {
      const pendingTag = document.createElement('span');
      pendingTag.className = `session-pending-tag ${sideClass}`;
      pendingTag.textContent = '待同步';
      pendingTag.title = s.workspaceDirtyCount > 0
        ? `工作区存在 ${s.workspaceDirtyCount} 个待同步改动文件`
        : '存在待同步的新会话变更';
      rightMeta.appendChild(pendingTag);
    }

    const time = document.createElement('span');
    time.className = 'session-time';
    time.textContent = formatTime(s.updatedAt);

    rightMeta.appendChild(time);
    meta.append(sub, rightMeta);
    btn.append(title, meta);
    fragment.appendChild(btn);
  }
  container.appendChild(fragment);
}

function getSelectedChangeCard() {
  const cards = state.projectDetail?.attribution?.cards || [];
  if (!state.selectedChangeGroupId) return null;
  return cards.find(c => c.id === state.selectedChangeGroupId) || null;
}

function buildActiveSyncPayload(directionOverride = null) {
  const detail = state.projectDetail;
  const session = state.selectedSession;
  const card = getSelectedChangeCard();
  const workspace = session?.workspace || detail?.workspace || state.activeWorkspace;
  if (!workspace) return null;

  if (card) {
    let direction = directionOverride || card.direction || state.direction;
    let chosenSession = card.session || session || null;
    if (card.status === 'pending_confirmation') {
      direction = directionOverride || el.ambiguousDirectionSelect.value || state.direction;
      const chosenKey = el.ambiguousSessionSelect.value;
      if (chosenKey) {
        chosenSession = (card.candidateSessions || []).find(s => `${s.agent}:${s.id}` === chosenKey) || chosenSession;
      } else {
        chosenSession = null;
      }
    } else if (directionOverride && card.direction !== directionOverride) {
      chosenSession = directionOverride === 'antigravity-to-codex'
        ? (detail?.antigravitySessions?.[0] || session || chosenSession)
        : (detail?.codexSessions?.[0] || session || chosenSession);
    }
    return {
      workspace,
      targetWorkspace: state.targetWorktree || workspace,
      direction,
      sourceAgent: direction === 'antigravity-to-codex' ? 'Antigravity' : 'Codex',
      session: chosenSession,
      files: card.files || [],
      changeFingerprint: card.changeFingerprint,
      reason: chosenSession?.lastUserInput || chosenSession?.title || '',
      customNotes: el.customNotesInput.value.trim(),
    };
  }

  const direction = directionOverride || state.direction;
  const matchingSide = direction === 'antigravity-to-codex' ? 'antigravity' : 'codex';
  const activeSession = (session && state.selectedSide === matchingSide)
    ? session
    : (matchingSide === 'antigravity'
      ? (detail?.antigravitySessions?.[0] || session || null)
      : (detail?.codexSessions?.[0] || session || null));

  const files = (activeSession?.filesChanged || detail?.gitState?.changedFiles || [])
    .map(f => (typeof f === 'string' ? { relPath: f, gitStatus: 'M' } : f));
  return {
    workspace,
    targetWorkspace: state.targetWorktree || workspace,
    direction,
    sourceAgent: direction === 'antigravity-to-codex' ? 'Antigravity' : 'Codex',
    session: activeSession,
    files,
    changeFingerprint: detail?.gitState?.changedFiles?.length
      ? detail.gitState.changeFingerprint
      : (activeSession ? `session:${activeSession.id}:${activeSession.updatedAt || 0}` : ''),
    reason: activeSession?.lastUserInput || activeSession?.title || '',
    customNotes: el.customNotesInput.value.trim(),
  };
}

function renderWorkspaceContextBar() {
  const d = state.projectDetail;
  const session = state.selectedSession;
  const wsPath = d?.workspace || session?.workspace || state.activeWorkspace || '';
  const wsName = d?.name || session?.workspaceName || (wsPath ? wsPath.split(/[/\\]/).pop() : '未选择工作区');

  el.contextWorkspaceName.textContent = wsName;
  el.contextWorkspaceName.title = wsPath || wsName;

  if (d?.gitState?.isGitRepo && d.gitState.branch) {
    el.contextWorkspaceBranch.textContent = d.gitState.branch;
    el.contextWorkspaceBranch.classList.remove('hidden');
  } else {
    el.contextWorkspaceBranch.classList.add('hidden');
  }

  const summary = d?.workspaceSummary;
  if (summary) {
    el.contextLastActor.className = `context-indicator agent-${summary.lastModifiedAgent}`;
    el.contextLastActorText.textContent = `上次改动：${summary.lastModifiedBy}`;
    el.contextSyncStatus.className = `context-status status-${summary.syncStatus}`;
    el.contextSyncStatusText.textContent = summary.syncStatusLabel;
  } else if (session) {
    const actor = state.selectedSide === 'antigravity' ? 'Antigravity' : 'Codex';
    el.contextLastActor.className = `context-indicator agent-${state.selectedSide || 'none'}`;
    el.contextLastActorText.textContent = `上次改动：${actor}`;
    el.contextSyncStatus.className = 'context-status status-unsynced';
    el.contextSyncStatusText.textContent = '未同步';
  } else {
    el.contextLastActor.className = 'context-indicator';
    el.contextLastActorText.textContent = '上次改动：暂无';
    el.contextSyncStatus.className = 'context-status status-unsynced';
    el.contextSyncStatusText.textContent = '未同步';
  }

  const histCount = d?.handoff?.history?.length || 0;
  el.syncLogCount.textContent = String(histCount);
  el.syncLogCount.classList.toggle('hidden', histCount === 0);
  el.modalWorkspaceTitle.textContent = wsPath ? `同步日志 · ${wsName}` : '同步日志';
}

function renderModalLogs() {
  const d = state.projectDetail;

  // History list inside modal
  el.historyList.replaceChildren();
  const hist = d?.handoff?.history || [];
  if (hist.length === 0) {
    const emptyH = document.createElement('div');
    emptyH.className = 'empty-state';
    emptyH.textContent = '当前工作区暂无双向交接同步历史。';
    el.historyList.appendChild(emptyH);
  } else {
    for (const h of hist) {
      const row = document.createElement('div');
      row.className = 'detail-card-row';
      const title = document.createElement('div');
      title.innerHTML = `<strong>${h.direction}</strong> · ${formatTime(h.syncedAt)}`;
      const sub = document.createElement('div');
      sub.className = 'card-sub';
      sub.textContent = `来源：${h.sessionTitle || '手动交接'} · 分支：${h.branch || '未知'} · 文件：${h.fileCount} 个`;
      row.append(title, sub);
      el.historyList.appendChild(row);
    }
  }

  // Evidence list inside modal
  el.evidenceList.replaceChildren();
  if (!d) {
    const emptyE = document.createElement('div');
    emptyE.className = 'empty-state';
    emptyE.textContent = '选择含有效工作区的会话后显示 Git 指纹与 Hook 来源依据。';
    el.evidenceList.appendChild(emptyE);
  } else {
    const gitRow = document.createElement('div');
    gitRow.className = 'detail-card-row';
    gitRow.innerHTML = `<strong>工作区指纹：</strong> <code class="mono">${d.gitState.changeFingerprint}</code>`;
    el.evidenceList.appendChild(gitRow);

    const events = (d.hookEvents || []).slice(0, 10);
    if (events.length === 0) {
      const emptyEv = document.createElement('div');
      emptyEv.className = 'empty-state';
      emptyEv.textContent = '暂无捕获到的 Hook 工具调用事件。';
      el.evidenceList.appendChild(emptyEv);
    } else {
      for (const ev of events) {
        const evRow = document.createElement('div');
        evRow.className = 'detail-card-row';
        evRow.textContent = `[Hook ${ev.hookEventName}] ${formatTime(ev.timestampMs)} · ${ev.toolName || '-'} · ${(ev.editedFiles || []).join(', ') || ev.commandLine || ''}`;
        el.evidenceList.appendChild(evRow);
      }
    }
  }
}

function renderBridgeControlsAndWorktrees() {
  const d = state.projectDetail;
  const cards = d?.attribution?.cards || [];
  const wts = d?.gitState?.worktrees || [];
  const hasGroups = cards.length > 0;
  const hasMultipleWorktrees = wts.length > 1;

  el.bridgeControlsRow.classList.toggle('hidden', !hasGroups && !hasMultipleWorktrees);

  if (hasMultipleWorktrees) {
    el.worktreeBar.classList.remove('hidden');
    el.targetWorktreeSelect.replaceChildren();
    for (const wt of wts) {
      const opt = document.createElement('option');
      opt.value = wt.workspace;
      opt.textContent = `${wt.branch || 'detached'} (${wt.workspace.split(/[/\\]/).pop()})`;
      el.targetWorktreeSelect.appendChild(opt);
    }
    el.targetWorktreeSelect.value = state.targetWorktree || d.workspace;
  } else {
    el.worktreeBar.classList.add('hidden');
    if (d?.workspace) state.targetWorktree = d.workspace;
  }

  el.changeGroupsBar.replaceChildren();
  if (hasGroups) {
    const sessBtn = document.createElement('button');
    sessBtn.type = 'button';
    sessBtn.className = `group-chip${state.selectedChangeGroupId === null ? ' active' : ''}`;
    sessBtn.textContent = '所选会话';
    sessBtn.addEventListener('click', () => {
      state.selectedChangeGroupId = null;
      renderBridgeCardContent();
      refreshPreviewAndBridge(state.selectionSeq);
    });
    el.changeGroupsBar.appendChild(sessBtn);

    for (const c of cards) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `group-chip${state.selectedChangeGroupId === c.id ? ' active' : ''}`;
      const shortTitle = c.session?.title ? c.session.title.replace(/\s+/g, ' ').slice(0, 7) : '';
      chip.textContent = c.attribution === 'codex'
        ? `Codex${shortTitle ? ` · ${shortTitle}` : ''} (${c.files.length})`
        : c.attribution === 'antigravity'
          ? `AGY${shortTitle ? ` · ${shortTitle}` : ''} (${c.files.length})`
          : `待确认 (${c.files.length})`;
      if (c.session?.title) chip.title = c.session.title;
      chip.addEventListener('click', () => {
        state.selectedChangeGroupId = c.id;
        if (c.direction) state.direction = c.direction;
        state.filesExpanded = false;
        renderBridgeCardContent();
        refreshPreviewAndBridge(state.selectionSeq);
      });
      el.changeGroupsBar.appendChild(chip);
    }
  }
}

function renderBridgeCardContent() {
  const card = getSelectedChangeCard();
  const session = card?.session || state.selectedSession;

  el.changeGroupsBar.querySelectorAll('.group-chip').forEach((chip, idx) => {
    const cards = state.projectDetail?.attribution?.cards || [];
    const expectedId = idx === 0 ? null : cards[idx - 1]?.id;
    chip.classList.toggle('active', state.selectedChangeGroupId === expectedId);
  });

  if (card?.status === 'pending_confirmation') {
    el.ambiguousBar.classList.remove('hidden');
    el.ambiguousDirectionSelect.value = state.direction;
    el.ambiguousSessionSelect.replaceChildren();
    const emptyOpt = document.createElement('option');
    emptyOpt.value = '';
    emptyOpt.textContent = '不绑定会话（仅同步改动文件）';
    el.ambiguousSessionSelect.appendChild(emptyOpt);
    for (const cs of card.candidateSessions || []) {
      const o = document.createElement('option');
      o.value = `${cs.agent}:${cs.id}`;
      o.textContent = `[${cs.agent === 'codex' ? 'Codex' : 'AGY'}] ${cs.title || cs.id}`;
      el.ambiguousSessionSelect.appendChild(o);
    }
  } else {
    el.ambiguousBar.classList.add('hidden');
  }

  if (!session && !card) {
    el.bridgeSourceTitle.textContent = '选择左侧或右侧会话开始同步';
    el.bridgeSourceMeta.textContent = '在两侧列表选择会话后，这里将汇总当前工作区改动与交接上下文。';
    el.bridgeSourceSummary.classList.add('hidden');
    el.bridgeFilesCount.textContent = '关联文件 (0)';
    el.toggleFilesBtn.classList.add('hidden');
    el.bridgeFilesList.innerHTML = '<div class="files-empty">当前工作区无未提交改动，将基于所选会话生成交接上下文</div>';
    return;
  }

  el.bridgeSourceTitle.textContent = session?.title || `未归因改动 (${card?.files?.length || 0} 个文件)`;
  const wsLabel = session?.workspace || state.projectDetail?.workspace || '未绑定本地目录';
  const tsLabel = session?.updatedAt ? ` · ${formatTime(session.updatedAt)}` : '';
  el.bridgeSourceMeta.textContent = `${wsLabel}${tsLabel}`;

  const summary = session?.summaryExcerpt || '';
  if (summary) {
    el.bridgeSourceSummary.textContent = summary;
    el.bridgeSourceSummary.classList.remove('hidden');
  } else {
    el.bridgeSourceSummary.classList.add('hidden');
  }

  const files = card ? card.files : (session?.filesChanged || []).map(fp => ({ relPath: fp, gitStatus: 'M' }));
  el.bridgeFilesCount.textContent = `关联文件 (${files.length})`;
  el.bridgeFilesList.replaceChildren();

  if (files.length === 0) {
    el.toggleFilesBtn.classList.add('hidden');
    const empty = document.createElement('div');
    empty.className = 'files-empty';
    empty.textContent = '当前工作区无未提交改动，将基于所选会话生成交接上下文';
    el.bridgeFilesList.appendChild(empty);
  } else {
    const visibleLimit = 3;
    const shown = state.filesExpanded ? files : files.slice(0, visibleLimit);
    for (const f of shown) {
      const row = document.createElement('div');
      row.className = 'file-row';
      const badge = document.createElement('span');
      badge.className = 'file-status';
      badge.textContent = f.gitStatus || 'M';
      const fp = document.createElement('span');
      fp.className = 'file-path-text';
      fp.textContent = f.relPath || f.path || String(f);
      fp.title = fp.textContent;
      row.append(badge, fp);
      el.bridgeFilesList.appendChild(row);
    }
    if (files.length > visibleLimit) {
      el.toggleFilesBtn.classList.remove('hidden');
      el.toggleFilesBtn.textContent = state.filesExpanded ? '收起' : `展开全部 (${files.length})`;
    } else {
      el.toggleFilesBtn.classList.add('hidden');
    }
  }
}

async function refreshPreviewAndBridge(seq = state.selectionSeq) {
  const payload = buildActiveSyncPayload();
  state.pendingPayload = payload;

  const isAgyToCodex = (payload?.direction || state.direction) === 'antigravity-to-codex';
  el.directionSwitchLabel.textContent = isAgyToCodex ? 'Antigravity → Codex' : 'Codex → Antigravity';
  el.endpointLeftBadge.textContent = isAgyToCodex ? 'Antigravity (来源)' : 'Antigravity (目标)';
  el.endpointRightBadge.textContent = isAgyToCodex ? 'Codex (目标)' : 'Codex (来源)';

  const canSync = Boolean(payload);
  el.syncAgyToCodexBtn.disabled = !canSync;
  el.syncCodexToAgyBtn.disabled = !canSync;
  el.syncAgyToCodexBtn.classList.toggle('is-active', canSync && isAgyToCodex);
  el.syncCodexToAgyBtn.classList.toggle('is-active', canSync && !isAgyToCodex);

  el.copyPromptBtn.disabled = !canSync;
  el.modalCopyBtn.disabled = !canSync;

  const handoffExists = Boolean(state.projectDetail?.handoff?.handoffExists);
  el.openHandoffBtn.disabled = !handoffExists;
  el.modalOpenBtn.disabled = !handoffExists;

  if (!payload) {
    state.previewMarkdown = '';
    el.handoffPreviewCode.textContent = '选择含有效工作区的会话后，即可在此预览 `.agent-sync/handoff.md`。';
    el.worktreeWarning.classList.add('hidden');
    return;
  }

  try {
    const res = await api.previewSync(payload);
    if (seq !== state.selectionSeq) return;
    if (!res || typeof res.markdown !== 'string') {
      throw new Error('未返回有效的交接预览内容');
    }
    state.previewMarkdown = res.markdown;
    el.handoffPreviewCode.textContent = res.markdown;
    if (res.worktreeStatus?.warning) {
      el.worktreeWarning.textContent = res.worktreeStatus.warning;
      el.worktreeWarning.classList.remove('hidden');
    } else {
      el.worktreeWarning.classList.add('hidden');
    }
  } catch (error) {
    if (seq !== state.selectionSeq) return;
    el.handoffPreviewCode.textContent = `预览生成失败：${error.message}`;
  }
}

function computeSessionsSignature(sessions, side, summary = state.pendingSyncSummary) {
  if (!Array.isArray(sessions)) return '';
  const pendingSig = `${summary?.totalPending || 0}:${summary?.antigravityCount || 0}:${summary?.codexCount || 0}`;
  if (side === 'antigravity') {
    return `${pendingSig}||` + sessions
      .map(s => `${s.id}:${s.updatedAt || 0}:${s.title || ''}:${s.filesChanged?.length || 0}:${s.needsSync ? 1 : 0}`)
      .join('|');
  }
  return `${pendingSig}||` + sessions
    .map(s => `${s.id}:${s.updatedAt || 0}:${s.title || ''}:${s.gitBranch || ''}:${s.needsSync ? 1 : 0}`)
    .join('|');
}

function computeProjectSignature(detail) {
  if (!detail) return '';
  return [
    detail.gitState?.changeFingerprint || '',
    detail.workspaceSummary?.lastModifiedAgent || '',
    detail.workspaceSummary?.syncStatus || '',
    detail.handoff?.history?.[0]?.syncedAt || '',
    detail.hookEvents?.[0]?.timestampMs || 0,
    detail.attribution?.cards?.length || 0,
  ].join('|');
}

function applyProjectDetail(detail, session) {
  state.projectDetail = detail;
  state.lastProjectSig = computeProjectSignature(detail);
  if (detail?.workspace) state.targetWorktree = detail.workspace;
  const matchedCard = detail
    ? (detail.attribution?.cards || []).find(c => c.session?.id === session?.id)
    : null;
  state.selectedChangeGroupId = matchedCard ? matchedCard.id : null;
  renderWorkspaceContextBar();
  renderBridgeControlsAndWorktrees();
  renderBridgeCardContent();
  renderModalLogs();
}

async function selectSession(side, session) {
  const seq = ++state.selectionSeq;
  state.selectedSide = side;
  state.selectedSession = session;
  state.direction = side === 'antigravity' ? 'antigravity-to-codex' : 'codex-to-antigravity';
  state.selectedChangeGroupId = null;
  state.filesExpanded = false;

  // Immediate class toggle + cached paint for zero visual jitter
  updateSessionActiveClasses();

  const targetWs = session?.workspace || state.activeWorkspace || null;
  const cached = targetWs ? state.projectDetailCache.get(cacheKey(targetWs)) : null;
  if (cached) {
    applyProjectDetail(cached, session);
    await refreshPreviewAndBridge(seq);
  } else {
    state.projectDetail = null;
    renderWorkspaceContextBar();
    renderBridgeControlsAndWorktrees();
    renderBridgeCardContent();
    renderModalLogs();
  }

  if (side === 'codex' && session && !session.detailLoaded && session.id) {
    try {
      const detail = await api.loadCodexSessionDetail(session.id);
      if (seq !== state.selectionSeq) return;
      Object.assign(session, detail);
      renderBridgeCardContent();
    } catch {
      // Keep lightweight metadata if thread/turns/list fails.
    }
  }

  if (targetWs) {
    try {
      const freshDetail = await api.inspectProject(targetWs);
      if (seq !== state.selectionSeq) return;
      state.projectDetailCache.set(cacheKey(targetWs), freshDetail);
      applyProjectDetail(freshDetail, session);
    } catch (error) {
      if (seq !== state.selectionSeq) return;
      if (!cached) {
        state.projectDetail = null;
        renderWorkspaceContextBar();
        renderBridgeControlsAndWorktrees();
        renderBridgeCardContent();
        renderModalLogs();
      }
      showToast(`读取工作区状态失败：${error.message}`, 'error');
    }
  }

  await refreshPreviewAndBridge(seq);
}

function renderAccountsView() {
  const acc = state.accounts;
  if (!acc) return;

  const { codex, antigravity } = acc;
  const emailDisplay = codex.email
    ? (state.settings?.maskAccountEmail ? codex.maskedEmail : codex.email)
    : '未检测到邮箱声明';

  const codexRows = [
    ['连接状态', codex.connected ? '已连接' : `未连接${codex.error ? ` (${codex.error})` : ''}`, codex.connected ? 'tag-ok' : 'tag-warn'],
    ['账号名称', codex.name || (codex.signedIn ? '已登录用户' : '未登录'), ''],
    ['账号邮箱', emailDisplay, ''],
    ['订阅计划', codex.plan ? codex.plan.toUpperCase() : (codex.hasApiKey ? 'API Key' : '未知'), ''],
    ['认证模式', codex.authMode || '未知', ''],
    ['默认模型', codex.model ? `${codex.model}${codex.reasoningEffort ? ` (${codex.reasoningEffort})` : ''}` : '默认', ''],
    ['Codex CLI', codex.cliVersion ? `v${codex.cliVersion}` : '已检测', ''],
    ['agent-sync Skill', codex.skillInstalled ? '已安装' : '未安装', codex.skillInstalled ? 'tag-ok' : 'tag-warn'],
  ];

  el.codexAccountBody.replaceChildren();
  for (const [label, val, cls] of codexRows) {
    const row = document.createElement('div');
    row.className = 'kv-row';
    const k = document.createElement('span');
    k.className = 'kv-label';
    k.textContent = label;
    const v = document.createElement('span');
    v.className = `kv-value ${cls}`;
    v.textContent = val;
    row.append(k, v);
    el.codexAccountBody.appendChild(row);
  }

  const agyRows = [
    ['Hook 追踪状态', antigravity.hookInstalled ? '已启用 (hooks.json)' : '未配置', antigravity.hookInstalled ? 'tag-ok' : 'tag-warn'],
    ['已发现项目数', `${antigravity.projectCount} 个`, ''],
    ['本地对话数', `${antigravity.brainSessionCount} 个`, ''],
    ['Hook 捕获事件', `${antigravity.hookEventCount} 条`, ''],
    ['Hook 配置文件', antigravity.hookConfigPath || '-', ''],
    ['Hook 执行脚本', antigravity.hookScriptPath || '-', ''],
  ];

  el.agyAccountBody.replaceChildren();
  for (const [label, val, cls] of agyRows) {
    const row = document.createElement('div');
    row.className = 'kv-row';
    const k = document.createElement('span');
    k.className = 'kv-label';
    k.textContent = label;
    const v = document.createElement('span');
    v.className = `kv-value ${cls}`;
    v.textContent = val;
    row.append(k, v);
    el.agyAccountBody.appendChild(row);
  }
}

function renderCustomProjectsList() {
  el.settingsProjectsList.replaceChildren();
  if (!state.customProjects || state.customProjects.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = '暂无手动固定的目录（当前使用自动发现的 Antigravity 与 Codex 项目）。';
    el.settingsProjectsList.appendChild(empty);
    return;
  }

  for (const p of state.customProjects) {
    const row = document.createElement('div');
    row.className = 'pinned-row';
    const info = document.createElement('div');
    info.innerHTML = `<div class="setting-label">${p.name}</div><div class="setting-desc mono">${p.workspace}</div>`;
    const actions = document.createElement('div');
    actions.className = 'button-row';

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'btn btn-ghost btn-sm';
    openBtn.textContent = '打开';
    openBtn.addEventListener('click', () => api.openPath(p.workspace));

    const rmBtn = document.createElement('button');
    rmBtn.type = 'button';
    rmBtn.className = 'btn btn-ghost btn-sm danger-text';
    rmBtn.textContent = '移除';
    rmBtn.addEventListener('click', async () => {
      await api.removeProject(p.workspace);
      await refreshAllData();
      showToast(`已移除固定目录：${p.name}`, 'info');
    });

    actions.append(openBtn, rmBtn);
    row.append(info, actions);
    el.settingsProjectsList.appendChild(row);
  }
}

async function refreshAccountsAndCustomProjects() {
  const [accounts, customProjects] = await Promise.all([
    api.getAccountsInfo(),
    api.getCustomProjects(),
  ]);
  state.accounts = accounts;
  state.customProjects = customProjects;
  renderAccountsView();
  renderCustomProjectsList();
}

async function loadSessionsForWorkspace(workspace) {
  const res = await api.listRecentSessions({ workspace: workspace || null });
  state.agySessions = res.antigravitySessions || [];
  state.codexSessions = res.codexSessions || [];
  renderPendingSyncBadges(res.pendingSyncSummary);
  state.lastAgySig = computeSessionsSignature(state.agySessions, 'antigravity', res.pendingSyncSummary);
  state.lastCodexSig = computeSessionsSignature(state.codexSessions, 'codex', res.pendingSyncSummary);
  renderStatus(res.env);
  renderSessionColumn(el.agySessionsList, state.agySessions, 'antigravity', state.agySearch, el.agyCount);
  renderSessionColumn(el.codexSessionsList, state.codexSessions, 'codex', state.codexSearch, el.codexCount);
}

async function refreshAllData({ autoSelectFirst = false } = {}) {
  state.projectDetailCache.clear();
  const projRes = await api.listProjects();
  state.projects = projRes.projects || [];
  renderStatus(projRes.env);
  renderWorkspaceOptions();

  await loadSessionsForWorkspace(state.activeWorkspace);

  if (state.activeView === 'settings') {
    await refreshAccountsAndCustomProjects();
  }

  if (autoSelectFirst) {
    const firstAgy = state.agySessions.find(s => s.workspace) || state.agySessions[0];
    const firstCodex = state.codexSessions.find(s => s.workspace) || state.codexSessions[0];
    if (firstAgy && (!firstCodex || (firstAgy.updatedAt || 0) >= (firstCodex.updatedAt || 0))) {
      await selectSession('antigravity', firstAgy);
    } else if (firstCodex) {
      await selectSession('codex', firstCodex);
    } else {
      renderWorkspaceContextBar();
      renderBridgeControlsAndWorktrees();
      renderBridgeCardContent();
      renderModalLogs();
      await refreshPreviewAndBridge();
    }
  } else if (state.selectedSession) {
    const list = state.selectedSide === 'antigravity' ? state.agySessions : state.codexSessions;
    const fresh = list.find(s => s.id === state.selectedSession.id);
    if (fresh) {
      await selectSession(state.selectedSide, fresh);
    }
  }
}

async function updateSetting(patch) {
  state.settings = await api.updateSettings(patch);
  applyAppearance(state.settings);
  if (patch.maskAccountEmail !== undefined) renderAccountsView();
  if (patch.sessionLimit !== undefined) await loadSessionsForWorkspace(state.activeWorkspace);
}

// Navigation & Modal Events
for (const tab of el.navTabs) {
  tab.addEventListener('click', () => setView(tab.dataset.view));
}

el.navStatusPill.addEventListener('click', () => {
  setView('settings');
  setSettingsSection('accounts');
});

for (const item of el.settingsNavItems) {
  item.addEventListener('click', () => setSettingsSection(item.dataset.section));
}

el.openSyncLogBtn.addEventListener('click', () => setLogModalOpen(true));
el.closeSyncLogBtn.addEventListener('click', () => setLogModalOpen(false));
el.syncLogModal.addEventListener('click', ev => {
  if (ev.target === el.syncLogModal) setLogModalOpen(false);
});
window.addEventListener('keydown', ev => {
  if (ev.key === 'Escape' && state.logModalOpen) setLogModalOpen(false);
});

el.detailTabs.addEventListener('click', ev => {
  const btn = ev.target.closest('.detail-tab');
  if (!btn?.dataset?.tab) return;
  state.activeDetailTab = btn.dataset.tab;
  for (const t of el.detailTabs.querySelectorAll('.detail-tab')) {
    t.classList.toggle('active', t.dataset.tab === state.activeDetailTab);
  }
  document.getElementById('tab-preview').classList.toggle('active', state.activeDetailTab === 'preview');
  document.getElementById('tab-history').classList.toggle('active', state.activeDetailTab === 'history');
  document.getElementById('tab-evidence').classList.toggle('active', state.activeDetailTab === 'evidence');
});

el.workspaceFilterSelect.addEventListener('change', async () => {
  state.activeWorkspace = el.workspaceFilterSelect.value;
  state.selectedSession = null;
  state.selectedSide = null;
  state.selectedChangeGroupId = null;
  await loadSessionsForWorkspace(state.activeWorkspace);
  const firstAgy = state.agySessions[0];
  const firstCodex = state.codexSessions[0];
  if (firstAgy) await selectSession('antigravity', firstAgy);
  else if (firstCodex) await selectSession('codex', firstCodex);
  else {
    const seq = ++state.selectionSeq;
    const detail = state.activeWorkspace ? await api.inspectProject(state.activeWorkspace) : null;
    if (seq !== state.selectionSeq) return;
    if (detail) state.projectDetailCache.set(cacheKey(detail.workspace), detail);
    applyProjectDetail(detail, null);
    await refreshPreviewAndBridge(seq);
  }
});

el.agySearch.addEventListener('input', () => {
  state.agySearch = el.agySearch.value;
  renderSessionColumn(el.agySessionsList, state.agySessions, 'antigravity', state.agySearch, el.agyCount);
});

el.codexSearch.addEventListener('input', () => {
  state.codexSearch = el.codexSearch.value;
  renderSessionColumn(el.codexSessionsList, state.codexSessions, 'codex', state.codexSearch, el.codexCount);
});

el.directionSwitchBtn.addEventListener('click', () => {
  state.direction = state.direction === 'antigravity-to-codex' ? 'codex-to-antigravity' : 'antigravity-to-codex';
  if (!el.ambiguousBar.classList.contains('hidden')) {
    el.ambiguousDirectionSelect.value = state.direction;
  }
  refreshPreviewAndBridge(state.selectionSeq);
});

el.ambiguousDirectionSelect.addEventListener('change', () => {
  state.direction = el.ambiguousDirectionSelect.value;
  refreshPreviewAndBridge(state.selectionSeq);
});

el.ambiguousSessionSelect.addEventListener('change', () => {
  refreshPreviewAndBridge(state.selectionSeq);
});

el.targetWorktreeSelect.addEventListener('change', () => {
  state.targetWorktree = el.targetWorktreeSelect.value;
  refreshPreviewAndBridge(state.selectionSeq);
});

el.customNotesInput.addEventListener('input', () => {
  refreshPreviewAndBridge(state.selectionSeq);
});

el.toggleFilesBtn.addEventListener('click', () => {
  state.filesExpanded = !state.filesExpanded;
  renderBridgeCardContent();
});

async function runDirectionalSync(targetDirection) {
  if (state.syncingAll) return;
  state.direction = targetDirection;
  if (!el.ambiguousBar.classList.contains('hidden')) {
    el.ambiguousDirectionSelect.value = targetDirection;
  }
  const payload = buildActiveSyncPayload(targetDirection);
  if (!payload) return;

  const targetWsName = payload.workspace ? (payload.workspace.split(/[/\\]/).pop() || payload.workspace) : '';
  el.syncAgyToCodexBtn.disabled = true;
  el.syncCodexToAgyBtn.disabled = true;
  showSyncProgress({
    percent: 35,
    text: `正在同步：${targetWsName}`,
    meta: '35%',
    sub: targetDirection === 'antigravity-to-codex' ? 'Antigravity → Codex' : 'Codex → Antigravity',
  });

  try {
    const res = await api.runSync(payload);
    showSyncProgress({
      percent: 85,
      text: `正在刷新状态：${targetWsName}`,
      meta: '85%',
      sub: res.skippedDuplicate ? '检测到指纹未变化，已跳过重复写入' : '已生成 handoff.md',
    });

    if (res.skippedDuplicate) {
      showToast('这批改动和会话已经同步过，未重复写入（可在设置中关闭指纹去重）。', 'info');
    } else {
      let extra = res.antigravityRulePath ? '，并已更新 Antigravity 规则' : '';
      if (state.settings?.autoCopyPromptAfterSync) {
        await api.copyText(`请先阅读工作区里的 ${res.handoffPath}，核对当前改动文件与 git status 后继续未完成的工作。`);
        extra += '，提示词已复制';
      }
      showToast(`已写入交接文件：${res.handoffPath}${extra}`, 'success');
    }
    if (payload.workspace) {
      const fresh = await api.inspectProject(payload.workspace);
      state.projectDetailCache.set(cacheKey(payload.workspace), fresh);
      applyProjectDetail(fresh, state.selectedSession);
      await refreshPreviewAndBridge(state.selectionSeq);
      await loadSessionsForWorkspace(state.activeWorkspace);
    }
    showSyncProgress({
      percent: 100,
      text: `同步完成：${targetWsName}`,
      meta: '100%',
      sub: res.skippedDuplicate ? '已是最新状态' : '已写入 .agent-sync/handoff.md',
      done: true,
    });
    hideSyncProgress(650);
  } catch (error) {
    hideSyncProgress(0);
    showToast(`同步失败：${error.message}`, 'error');
  } finally {
    const hasPayload = Boolean(buildActiveSyncPayload());
    el.syncAgyToCodexBtn.disabled = !hasPayload;
    el.syncCodexToAgyBtn.disabled = !hasPayload;
  }
}

el.syncAgyToCodexBtn.addEventListener('click', () => runDirectionalSync('antigravity-to-codex'));
el.syncCodexToAgyBtn.addEventListener('click', () => runDirectionalSync('codex-to-antigravity'));

function formatAgentBreakdown(byAgent) {
  const agy = byAgent?.antigravity || 0;
  const codex = byAgent?.codex || 0;
  const segments = [];
  if (agy > 0) segments.push(`AGY ${agy}`);
  if (codex > 0) segments.push(`Codex ${codex}`);
  return segments.join(' · ');
}

function formatSyncProgressStats(p) {
  const agentDetail = formatAgentBreakdown(p.syncedByAgent);
  const parts = [`已更新 ${p.syncedCount || 0}${agentDetail ? ` (${agentDetail})` : ''}`];
  if (p.skippedDuplicateCount > 0) parts.push(`跳过已同步 ${p.skippedDuplicateCount}`);
  if (p.skippedUnattributedCount > 0) parts.push(`无会话 ${p.skippedUnattributedCount}`);
  if (p.errorCount > 0) parts.push(`失败 ${p.errorCount}`);
  return parts.join(' · ');
}

el.syncAllBtn.addEventListener('click', async () => {
  if (state.syncingAll) return;
  state.syncingAll = true;
  el.syncAllBtn.disabled = true;
  el.syncAgyToCodexBtn.disabled = true;
  el.syncCodexToAgyBtn.disabled = true;
  el.syncAllLabel.textContent = '同步中...';
  showSyncProgress({
    percent: 5,
    text: '正在准备一键同步...',
    meta: '5%',
    sub: '扫描近期 Antigravity 与 Codex 会话中...',
  });

  try {
    const res = await api.runSyncAll({ limit: 15 });
    state.projectDetailCache.clear();

    // Fast targeted refresh instead of re-inspecting every workspace repo on disk
    await loadSessionsForWorkspace(state.activeWorkspace);
    const activeWs = state.selectedSession?.workspace || state.projectDetail?.workspace || state.activeWorkspace;
    if (activeWs) {
      const fresh = await api.inspectProject(activeWs);
      state.projectDetailCache.set(cacheKey(activeWs), fresh);
      applyProjectDetail(fresh, state.selectedSession);
      await refreshPreviewAndBridge(state.selectionSeq);
    }

    showSyncProgress({
      percent: 100,
      text: '一键同步完成',
      meta: `${res.totalChecked}/${res.totalChecked} · 100%`,
      sub: formatSyncProgressStats(res),
      done: true,
    });
    hideSyncProgress(850);

    const agentDetail = formatAgentBreakdown(res.syncedByAgent);
    const parts = [`更新 ${res.syncedCount} 个${agentDetail ? `（${agentDetail}）` : ''}`];
    if (res.skippedDuplicateCount > 0) parts.push(`跳过已同步 ${res.skippedDuplicateCount} 个`);
    if (res.skippedUnattributedCount > 0) parts.push(`忽略无会话 ${res.skippedUnattributedCount} 个`);
    if (res.errorCount > 0) parts.push(`失败 ${res.errorCount} 个`);
    showToast(
      `已完成一键同步（共检测 ${res.totalChecked} 个近期工作区：${parts.join('，')}）。`,
      res.errorCount > 0 ? 'error' : (res.syncedCount > 0 ? 'success' : 'info'),
    );
  } catch (error) {
    hideSyncProgress(0);
    showToast(`一键同步失败：${error.message}`, 'error');
  } finally {
    state.syncingAll = false;
    el.syncAllBtn.disabled = false;
    el.syncAllLabel.textContent = '一键同步';
    const hasPayload = Boolean(buildActiveSyncPayload());
    el.syncAgyToCodexBtn.disabled = !hasPayload;
    el.syncCodexToAgyBtn.disabled = !hasPayload;
  }
});

async function handleCopyPrompt() {
  const handoffPath = state.projectDetail?.handoff?.handoffPath || '.agent-sync/handoff.md';
  await api.copyText(`请先阅读工作区里的 ${handoffPath}，核对当前改动文件与 git status 后继续未完成的工作。`);
  showToast('已复制交接提示词，可直接粘贴给目标端 Agent。', 'success');
}

el.copyPromptBtn.addEventListener('click', handleCopyPrompt);
el.modalCopyBtn.addEventListener('click', async () => {
  if (!state.previewMarkdown) return;
  await api.copyText(state.previewMarkdown);
  showToast('已复制交接预览全文。', 'success');
});

function handleOpenHandoff() {
  const p = state.projectDetail?.handoff?.handoffPath;
  if (p) api.openPath(p);
}

el.openHandoffBtn.addEventListener('click', handleOpenHandoff);
el.modalOpenBtn.addEventListener('click', handleOpenHandoff);

async function handleAddProject() {
  const added = await api.pickProjectDir();
  if (added?.workspace) {
    state.activeWorkspace = added.workspace;
    await refreshAllData({ autoSelectFirst: true });
    if (state.activeView === 'settings') await refreshAccountsAndCustomProjects();
    showToast(`已添加工作区：${added.name}`, 'success');
  }
}

el.addProjectBtn.addEventListener('click', handleAddProject);
el.settingsAddProjectBtn.addEventListener('click', handleAddProject);

async function handleInstallIntegrations() {
  try {
    const res = await api.installIntegrations();
    renderStatus(res.status);
    await refreshAccountsAndCustomProjects();
    showToast(res.ok ? '已完成 Antigravity Hook 与 Codex agent-sync Skill 配置。' : '部分配置失败，请检查权限或路径。', res.ok ? 'success' : 'error');
  } catch (error) {
    showToast(`配置失败：${error.message}`, 'error');
  }
}

el.nudgeQuickInstallBtn.addEventListener('click', handleInstallIntegrations);
el.settingsInstallIntegrationsBtn.addEventListener('click', handleInstallIntegrations);
el.nudgeOpenSettingsBtn.addEventListener('click', () => {
  setView('settings');
  setSettingsSection('accounts');
});

el.settingsOpenHooksBtn.addEventListener('click', () => {
  const hookPath = state.accounts?.antigravity?.geminiConfigDir;
  if (hookPath) api.openPath(hookPath);
});

el.settingsRefreshAccountsBtn.addEventListener('click', async () => {
  await refreshAccountsAndCustomProjects();
  renderStatus(await api.getEnvStatus());
  showToast('已刷新账号与集成状态。', 'info');
});

el.refreshBtn.addEventListener('click', async () => {
  await refreshAllData();
  showToast('工作台数据已刷新。', 'info');
});

// Appearance & Sync Settings Listeners
for (const card of el.themeCards.querySelectorAll('.theme-card')) {
  card.addEventListener('click', () => updateSetting({ theme: card.dataset.theme }));
}
for (const btn of el.densitySegmented.querySelectorAll('.seg-btn')) {
  btn.addEventListener('click', () => updateSetting({ density: btn.dataset.density }));
}
el.settingSessionLimit.addEventListener('change', () => updateSetting({ sessionLimit: Number(el.settingSessionLimit.value) }));
el.settingMaskEmail.addEventListener('change', () => updateSetting({ maskAccountEmail: el.settingMaskEmail.checked }));
if (el.settingLiveMonitor) {
  el.settingLiveMonitor.addEventListener('change', () => updateSetting({ liveMonitorEnabled: el.settingLiveMonitor.checked }));
}
if (el.settingLiveInterval) {
  el.settingLiveInterval.addEventListener('change', () => updateSetting({ liveMonitorIntervalSec: Number(el.settingLiveInterval.value) }));
}
if (el.liveMonitorPill) {
  el.liveMonitorPill.addEventListener('click', async () => {
    const nextEnabled = state.settings?.liveMonitorEnabled === false;
    await updateSetting({ liveMonitorEnabled: nextEnabled });
    showToast(
      nextEnabled
        ? `已恢复实时动态监控（每 ${state.settings?.liveMonitorIntervalSec || 3} 秒自动追踪）。`
        : '已暂停实时动态监控，可随时点击恢复。',
      'info',
    );
  });
}
el.settingUpdateRule.addEventListener('change', () => updateSetting({ updateAntigravityRule: el.settingUpdateRule.checked }));
el.settingSkipDup.addEventListener('change', () => updateSetting({ skipDuplicateFingerprint: el.settingSkipDup.checked }));
el.settingAutoCopy.addEventListener('change', () => updateSetting({ autoCopyPromptAfterSync: el.settingAutoCopy.checked }));

el.settingsOpenDataDirBtn.addEventListener('click', () => {
  if (state.appInfo?.dataDir) api.openPath(state.appInfo.dataDir);
});

el.settingsResetBtn.addEventListener('click', async () => {
  state.settings = await api.resetSettings();
  applyAppearance(state.settings);
  await loadSessionsForWorkspace(state.activeWorkspace);
  renderAccountsView();
  renderUpdateStatus();
  showToast('已恢复默认设置。', 'info');
});

function setUpdateModalOpen(isOpen) {
  state.updateModalOpen = Boolean(isOpen);
  el.updateModal.classList.toggle('open', state.updateModalOpen);
}

function renderUpdateStatus() {
  const curVersion = state.appInfo?.version || '0.8.0';
  const info = state.updateInfo;
  const dismissed = state.settings?.dismissedUpdateVersion;

  if (!info) {
    el.navUpdatePill.classList.add('hidden');
    el.openUpdateModalBtn.classList.add('hidden');
    el.updateStatusText.textContent = `当前版本 v${curVersion}`;
    return;
  }

  if (!info.ok) {
    el.navUpdatePill.classList.add('hidden');
    el.openUpdateModalBtn.classList.add('hidden');
    el.updateStatusText.textContent = `当前版本 v${curVersion} · 检查失败：${info.error || '网络不可用'}`;
    return;
  }

  if (info.hasUpdate) {
    const isDismissed = dismissed && dismissed === info.latestVersion;
    el.navUpdatePill.classList.toggle('hidden', Boolean(isDismissed));
    el.navUpdateLabel.textContent = `新版 v${info.latestVersion}`;
    el.openUpdateModalBtn.classList.remove('hidden');
    el.updateStatusText.textContent = `发现新版本 v${info.latestVersion}（当前 v${curVersion}）`;

    el.updateVersionBadge.textContent = `v${curVersion} → v${info.latestVersion} (${info.releaseName || info.tagName})`;
    const sizeText = info.asset?.size ? ` · ${(info.asset.size / (1024 * 1024)).toFixed(1)} MB` : '';
    const dateText = info.publishedAt ? `发布于 ${formatTime(info.publishedAt)}` : 'GitHub Release';
    el.updateAssetMeta.textContent = info.asset
      ? `${dateText} · 安装包：${info.asset.name}${sizeText}`
      : `${dateText} · 请前往 GitHub Releases 页面下载`;
    el.updateReleaseNotes.textContent = info.releaseNotes || '暂无附加更新说明，可打开 GitHub Releases 查看完整提交记录。';
    el.downloadUpdateBtn.disabled = !info.asset || state.downloadingUpdate;
    el.downloadUpdateBtn.textContent = state.downloadingUpdate ? '正在下载...' : '下载更新包';
  } else {
    el.navUpdatePill.classList.add('hidden');
    el.openUpdateModalBtn.classList.add('hidden');
    el.updateStatusText.textContent = `已是最新版本 v${curVersion}（最近检查：${formatTime(info.checkedAt)}）`;
  }
}

async function runUpdateCheck({ notify = false, manual = false } = {}) {
  if (state.checkingUpdate) return;
  state.checkingUpdate = true;
  el.checkUpdateBtn.disabled = true;
  el.checkUpdateBtn.textContent = '检查中...';
  try {
    const res = await api.checkForUpdates({ notify });
    state.updateInfo = res;
    if (manual && res.ok && res.hasUpdate && state.settings?.dismissedUpdateVersion === res.latestVersion) {
      state.settings = await api.updateSettings({ dismissedUpdateVersion: null });
    }
    renderUpdateStatus();
    if (manual) {
      if (!res.ok) {
        showToast(`检查更新失败：${res.error}`, 'error');
      } else if (res.hasUpdate) {
        setUpdateModalOpen(true);
      } else {
        showToast(`当前 v${state.appInfo?.version || '0.8.0'} 已是最新版本。`, 'info');
      }
    }
  } catch (error) {
    if (manual) showToast(`检查更新失败：${error.message}`, 'error');
  } finally {
    state.checkingUpdate = false;
    el.checkUpdateBtn.disabled = false;
    el.checkUpdateBtn.textContent = '检查更新';
  }
}

el.settingAutoCheckUpdates.addEventListener('change', () => {
  updateSetting({ autoCheckUpdates: el.settingAutoCheckUpdates.checked });
});
el.checkUpdateBtn.addEventListener('click', () => runUpdateCheck({ notify: false, manual: true }));
el.openUpdateModalBtn.addEventListener('click', () => setUpdateModalOpen(true));
el.navUpdatePill.addEventListener('click', () => setUpdateModalOpen(true));
el.closeUpdateModalBtn.addEventListener('click', () => setUpdateModalOpen(false));
el.updateModal.addEventListener('click', ev => {
  if (ev.target === el.updateModal) setUpdateModalOpen(false);
});
window.addEventListener('keydown', ev => {
  if (ev.key === 'Escape' && state.updateModalOpen) setUpdateModalOpen(false);
});

el.openReleasesBtn.addEventListener('click', () => {
  const repo = state.appInfo?.repo || 'Satulalala/Codravity';
  api.openExternal(`https://github.com/${repo}/releases`);
});
el.updateOpenReleaseBtn.addEventListener('click', () => {
  const repo = state.appInfo?.repo || 'Satulalala/Codravity';
  api.openExternal(state.updateInfo?.releaseUrl || `https://github.com/${repo}/releases/latest`);
});

el.dismissUpdateBtn.addEventListener('click', async () => {
  if (state.updateInfo?.latestVersion) {
    state.settings = await api.updateSettings({ dismissedUpdateVersion: state.updateInfo.latestVersion });
    renderUpdateStatus();
  }
  setUpdateModalOpen(false);
});

el.downloadUpdateBtn.addEventListener('click', async () => {
  const asset = state.updateInfo?.asset;
  if (!asset || state.downloadingUpdate) return;
  state.downloadingUpdate = true;
  renderUpdateStatus();
  try {
    const res = await api.downloadUpdate({
      downloadUrl: asset.downloadUrl,
      fileName: asset.name,
    });
    showToast(`已下载到本机下载目录：${res.filePath}`, 'success');
  } catch (error) {
    showToast(`下载更新失败：${error.message}`, 'error');
  } finally {
    state.downloadingUpdate = false;
    renderUpdateStatus();
  }
});

function restartLiveMonitor() {
  if (livePollTimer) {
    clearInterval(livePollTimer);
    livePollTimer = null;
  }
  if (!state.settings?.liveMonitorEnabled || state.appInfo?.isSmokeMode) return;
  const intervalMs = Math.max(2000, (Number(state.settings?.liveMonitorIntervalSec) || 3) * 1000);
  livePollTimer = setInterval(() => {
    runLiveMonitorTick('interval');
  }, intervalMs);
}

function scheduleLivePoll(delayMs = 350) {
  if (!state.settings?.liveMonitorEnabled || state.appInfo?.isSmokeMode) return;
  if (liveActivityDebounce) clearTimeout(liveActivityDebounce);
  liveActivityDebounce = setTimeout(() => {
    liveActivityDebounce = null;
    runLiveMonitorTick('fs-event');
  }, delayMs);
}

async function runLiveMonitorTick(_trigger = 'interval') {
  if (
    state.livePollInFlight
    || state.syncingAll
    || state.appInfo?.isSmokeMode
    || !state.settings?.liveMonitorEnabled
    || document.hidden
    || state.activeView !== 'workbench'
  ) {
    return;
  }

  state.livePollInFlight = true;
  const seqBefore = state.selectionSeq;
  const activeWsSnapshot = state.activeWorkspace || '';
  const inspectedWs = state.selectedSession?.workspace || state.projectDetail?.workspace || activeWsSnapshot || null;

  try {
    const snap = await api.getLiveSnapshot({
      activeWorkspace: activeWsSnapshot || null,
      inspectedWorkspace: inspectedWs,
    });
    if (!snap || seqBefore !== state.selectionSeq || activeWsSnapshot !== (state.activeWorkspace || '')) {
      return;
    }

    state.lastMonitorAt = snap.timestamp || Date.now();
    renderLiveMonitorPill();
    if (snap.env) renderStatus(snap.env);
    if (snap.pendingSyncSummary) renderPendingSyncBadges(snap.pendingSyncSummary);

    // Diff left Antigravity session list without losing scroll position
    if (snap.agySignature !== state.lastAgySig) {
      const prevScroll = el.agySessionsList.scrollTop;
      state.agySessions = snap.antigravitySessions || [];
      state.lastAgySig = snap.agySignature;
      if (state.selectedSide === 'antigravity' && state.selectedSession?.id) {
        const freshSelected = state.agySessions.find(s => s.id === state.selectedSession.id);
        if (freshSelected) state.selectedSession = freshSelected;
      }
      renderSessionColumn(el.agySessionsList, state.agySessions, 'antigravity', state.agySearch, el.agyCount);
      el.agySessionsList.scrollTop = prevScroll;
    }

    // Diff right Codex session list while preserving loaded turn details
    let selectedCodexUpdated = false;
    if (snap.codexSignature !== state.lastCodexSig) {
      const prevScroll = el.codexSessionsList.scrollTop;
      const existingById = new Map(state.codexSessions.map(s => [s.id, s]));
      state.codexSessions = (snap.codexSessions || []).map(fresh => {
        const prev = existingById.get(fresh.id);
        if (prev?.detailLoaded && prev.updatedAt === fresh.updatedAt) {
          return {
            ...fresh,
            detailLoaded: true,
            lastUserInput: prev.lastUserInput,
            summaryExcerpt: prev.summaryExcerpt,
            filesChanged: prev.filesChanged,
            commands: prev.commands,
          };
        }
        return fresh;
      });
      state.lastCodexSig = snap.codexSignature;
      if (state.selectedSide === 'codex' && state.selectedSession?.id) {
        const freshSelected = state.codexSessions.find(s => s.id === state.selectedSession.id);
        if (freshSelected) {
          selectedCodexUpdated = !freshSelected.detailLoaded;
          state.selectedSession = freshSelected;
        }
      }
      renderSessionColumn(el.codexSessionsList, state.codexSessions, 'codex', state.codexSearch, el.codexCount);
      el.codexSessionsList.scrollTop = prevScroll;
    }

    // Refresh workspace filter options lazily only if a new workspace appeared
    const allSeenWorkspaces = [...state.agySessions, ...state.codexSessions]
      .map(s => s.workspace)
      .filter(Boolean);
    const hasNewWorkspace = allSeenWorkspaces.some(
      ws => !state.projects.some(p => cacheKey(p.workspace) === cacheKey(ws)),
    );
    if (hasNewWorkspace) {
      try {
        const projRes = await api.listProjects();
        if (seqBefore === state.selectionSeq && projRes?.projects) {
          state.projects = projRes.projects;
          renderWorkspaceOptions();
        }
      } catch {
        // Non-fatal project filter refresh error
      }
    }

    if (selectedCodexUpdated && state.selectedSession?.id) {
      try {
        const detail = await api.loadCodexSessionDetail(state.selectedSession.id);
        if (seqBefore === state.selectionSeq) {
          Object.assign(state.selectedSession, detail);
          renderBridgeCardContent();
        }
      } catch {
        // Keep lightweight metadata
      }
    }

    // Auto-select newest session if Workbench started completely empty
    if (!state.selectedSession && (state.agySessions.length > 0 || state.codexSessions.length > 0)) {
      const firstAgy = state.agySessions.find(s => s.workspace) || state.agySessions[0];
      const firstCodex = state.codexSessions.find(s => s.workspace) || state.codexSessions[0];
      if (firstAgy && (!firstCodex || (firstAgy.updatedAt || 0) >= (firstCodex.updatedAt || 0))) {
        await selectSession('antigravity', firstAgy);
      } else if (firstCodex) {
        await selectSession('codex', firstCodex);
      }
      return;
    }

    // Diff center workspace detail without clearing custom notes or collapsing files
    if (snap.projectDetail && snap.projectSignature !== state.lastProjectSig) {
      const prevExpanded = state.filesExpanded;
      const prevGroupId = state.selectedChangeGroupId;
      state.projectDetailCache.set(cacheKey(snap.projectDetail.workspace), snap.projectDetail);
      state.projectDetail = snap.projectDetail;
      state.lastProjectSig = snap.projectSignature;
      if (prevGroupId && (snap.projectDetail.attribution?.cards || []).some(c => c.id === prevGroupId)) {
        state.selectedChangeGroupId = prevGroupId;
      }
      state.filesExpanded = prevExpanded;
      renderWorkspaceContextBar();
      renderBridgeControlsAndWorktrees();
      renderBridgeCardContent();
      renderModalLogs();
      await refreshPreviewAndBridge(seqBefore);
    }
  } catch {
    // Keep background polling silent so intermittent local IO never spams toasts
  } finally {
    state.livePollInFlight = false;
  }
}

api.onOpenUpdateModal(info => {
  if (info) state.updateInfo = info;
  renderUpdateStatus();
  setUpdateModalOpen(true);
});

api.onWorkspaceChanged(ev => {
  if (!ev?.workspace) return;
  state.projectDetailCache.delete(cacheKey(ev.workspace));
  if (state.activeView === 'workbench' && state.selectedSession?.workspace
    && cacheKey(ev.workspace) === cacheKey(state.selectedSession.workspace)) {
    scheduleLivePoll(320);
  }
});

api.onMonitorActivity(() => {
  if (state.activeView === 'workbench') {
    scheduleLivePoll(320);
  }
});

if (api.onSyncAllProgress) {
  api.onSyncAllProgress(progress => {
    if (!progress || !state.syncingAll) return;
    const pct = progress.percent ?? 0;
    if (progress.phase === 'syncing') {
      el.syncAllLabel.textContent = `同步 ${progress.current}/${progress.total}`;
      showSyncProgress({
        percent: pct,
        text: `正在同步：${progress.workspaceName || ''}`,
        meta: `${progress.current}/${progress.total} · ${pct}%`,
        sub: formatSyncProgressStats(progress),
      });
    } else if (progress.phase === 'scanning') {
      showSyncProgress({
        percent: pct,
        text: progress.workspaceName || '正在扫描工作区...',
        meta: `${pct}%`,
        sub: progress.total > 0 ? `共 ${progress.total} 个近期工作区，即将开始同步` : '读取近期 Codex 与 Antigravity 会话...',
      });
    } else if (progress.phase === 'done') {
      showSyncProgress({
        percent: 100,
        text: '一键同步完成',
        meta: `${progress.total}/${progress.total} · 100%`,
        sub: formatSyncProgressStats(progress),
        done: true,
      });
    }
  });
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.settings?.liveMonitorEnabled && state.activeView === 'workbench') {
    runLiveMonitorTick('visibility');
  }
});

async function bootstrap() {
  try {
    const [appInfo, settings] = await Promise.all([
      api.getAppInfo(),
      api.getSettings(),
    ]);
    state.appInfo = appInfo;
    state.settings = settings;
    el.settingsDataDirText.textContent = appInfo?.dataDir || '~/.codravity';
    if (el.aboutVersionTitle && appInfo?.version) {
      el.aboutVersionTitle.textContent = `Codravity v${appInfo.version}`;
    }
    applyAppearance(settings);
    renderUpdateStatus();

    const initialView = appInfo?.initialView === 'settings' ? 'settings' : 'workbench';
    setView(initialView);
    if (initialView === 'settings' && appInfo?.initialSection) {
      setSettingsSection(appInfo.initialSection);
    }
    await refreshAllData({ autoSelectFirst: true });
    if (initialView === 'settings') {
      await refreshAccountsAndCustomProjects();
    } else if (appInfo?.openLogModalOnBoot) {
      setLogModalOpen(true);
    }

    if (!appInfo?.isSmokeMode && settings.autoCheckUpdates) {
      setTimeout(() => runUpdateCheck({ notify: true, manual: false }), 2500).unref?.();
    }

    api.notifyReady({
      view: state.activeView,
      version: appInfo?.version,
      logModalOpen: state.logModalOpen,
      projectCount: state.projects.length,
      agyCount: state.agySessions.length,
      codexCount: state.codexSessions.length,
      contextWorkspace: el.contextWorkspaceName.textContent,
      contextLastActor: el.contextLastActorText.textContent,
      contextSyncStatus: el.contextSyncStatusText.textContent,
      env: state.env,
    });
  } catch (error) {
    showToast(`初始化失败：${error.message}`, 'error');
    api.notifyReady({ error: error.message });
  }
}

bootstrap();
