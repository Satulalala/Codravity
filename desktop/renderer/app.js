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
  direction: 'antigravity-to-codex',
  selectedChangeGroupId: null,
  filesExpanded: false,
  targetWorktree: '',
  pendingPayload: null,
  previewMarkdown: '',
  activeDetailTab: 'preview',
};

let toastTimer = null;
const systemDarkQuery = window.matchMedia('(prefers-color-scheme: dark)');

const el = {
  navTabs: document.querySelectorAll('.nav-tab'),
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
  workspaceMetaBadge: document.getElementById('workspace-meta-badge'),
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
  syncPrimaryBtn: document.getElementById('sync-primary-btn'),
  copyPromptBtn: document.getElementById('copy-prompt-btn'),
  openHandoffBtn: document.getElementById('open-handoff-btn'),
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
  settingUpdateRule: document.getElementById('setting-update-rule'),
  settingSkipDup: document.getElementById('setting-skip-dup'),
  settingAutoCopy: document.getElementById('setting-auto-copy'),
  settingsAddProjectBtn: document.getElementById('settings-add-project-btn'),
  settingsProjectsList: document.getElementById('settings-projects-list'),
  settingsDataDirText: document.getElementById('settings-data-dir-text'),
  settingsOpenDataDirBtn: document.getElementById('settings-open-datadir-btn'),
  settingsResetBtn: document.getElementById('settings-reset-btn'),
};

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
  }, 4500);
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
  el.settingUpdateRule.checked = Boolean(settings.updateAntigravityRule);
  el.settingSkipDup.checked = Boolean(settings.skipDuplicateFingerprint);
  el.settingAutoCopy.checked = Boolean(settings.autoCopyPromptAfterSync);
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
  if (state.activeView === 'settings') {
    refreshAccountsAndCustomProjects();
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

function renderStatus(env) {
  if (!env) return;
  state.env = env;
  const allReady = Boolean(env.codexConnected && env.antigravityHookInstalled && env.codexSkillInstalled);
  el.navStatusPill.className = `status-pill ${allReady ? 'ok' : 'warn'}`;
  el.navStatusLabel.textContent = allReady ? '连接正常' : '待配置';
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
    const dirty = proj.changedFileCount > 0 ? ` · ${proj.changedFileCount} 改动` : '';
    opt.textContent = `${proj.name}${dirty}`;
    el.workspaceFilterSelect.appendChild(opt);
  }
  el.workspaceFilterSelect.value = prev || '';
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

  for (const s of filtered) {
    const btn = document.createElement('button');
    btn.type = 'button';
    const isActive = state.selectedSide === side && state.selectedSession?.id === s.id;
    const sideClass = side === 'antigravity' ? 'agy' : 'codex';
    btn.className = `session-item${isActive ? ` active ${sideClass}` : ''}`;
    btn.addEventListener('click', () => selectSession(side, s));

    const title = document.createElement('div');
    title.className = 'session-item-title';
    title.textContent = s.title || s.id;

    const meta = document.createElement('div');
    meta.className = 'session-item-meta';

    if (s.workspaceName) {
      const wsPill = document.createElement('span');
      wsPill.className = 'mini-pill';
      wsPill.textContent = s.workspaceName;
      wsPill.title = s.workspace || s.workspaceName;
      meta.appendChild(wsPill);
    }

    if (Array.isArray(s.filesChanged) && s.filesChanged.length > 0) {
      const filePill = document.createElement('span');
      filePill.className = 'mini-pill';
      filePill.textContent = `${s.filesChanged.length} 文件`;
      meta.appendChild(filePill);
    } else if (s.gitBranch) {
      const branchPill = document.createElement('span');
      branchPill.className = 'mini-pill';
      branchPill.textContent = s.gitBranch;
      meta.appendChild(branchPill);
    }

    const time = document.createElement('span');
    time.className = 'session-time';
    time.textContent = formatTime(s.updatedAt);
    meta.appendChild(time);

    btn.append(title, meta);
    container.appendChild(btn);
  }
}

function getSelectedChangeCard() {
  const cards = state.projectDetail?.attribution?.cards || [];
  if (!state.selectedChangeGroupId) return null;
  return cards.find(c => c.id === state.selectedChangeGroupId) || null;
}

function buildActiveSyncPayload() {
  const session = state.selectedSession;
  const card = getSelectedChangeCard();
  const workspace = session?.workspace || state.projectDetail?.workspace || state.activeWorkspace;
  if (!workspace) return null;

  if (card) {
    let direction = card.direction || state.direction;
    let chosenSession = card.session || session || null;
    if (card.status === 'pending_confirmation') {
      direction = el.ambiguousDirectionSelect.value || state.direction;
      const chosenKey = el.ambiguousSessionSelect.value;
      if (chosenKey) {
        chosenSession = (card.candidateSessions || []).find(s => `${s.agent}:${s.id}` === chosenKey) || chosenSession;
      } else {
        chosenSession = null;
      }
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

  if (!session) return null;
  const files = (session.filesChanged || []).map(fp => ({ relPath: fp, gitStatus: 'M' }));
  return {
    workspace,
    targetWorkspace: state.targetWorktree || workspace,
    direction: state.direction,
    sourceAgent: state.direction === 'antigravity-to-codex' ? 'Antigravity' : 'Codex',
    session,
    files,
    changeFingerprint: state.projectDetail?.gitState?.changedFiles?.length
      ? state.projectDetail.gitState.changeFingerprint
      : `session:${session.id}:${session.updatedAt || 0}`,
    reason: session.lastUserInput || session.title || '',
    customNotes: el.customNotesInput.value.trim(),
  };
}

async function refreshPreviewAndBridge() {
  const payload = buildActiveSyncPayload();
  state.pendingPayload = payload;

  // Direction badges
  const isAgyToCodex = (payload?.direction || state.direction) === 'antigravity-to-codex';
  el.directionSwitchLabel.textContent = isAgyToCodex ? 'Antigravity → Codex' : 'Codex → Antigravity';
  el.endpointLeftBadge.textContent = isAgyToCodex ? 'Antigravity (来源)' : 'Antigravity (目标)';
  el.endpointRightBadge.textContent = isAgyToCodex ? 'Codex (目标)' : 'Codex (来源)';
  el.syncPrimaryBtn.textContent = isAgyToCodex ? '同步到 Codex →' : '← 同步到 Antigravity';
  el.syncPrimaryBtn.disabled = !payload;
  el.copyPromptBtn.disabled = !payload;

  const handoffExists = Boolean(state.projectDetail?.handoff?.handoffExists);
  el.openHandoffBtn.disabled = !handoffExists;

  if (!payload) {
    el.handoffPreviewCode.textContent = '在左侧（Antigravity）或右侧（Codex）选择一条含有效工作区的会话，即可生成交接预览。';
    el.worktreeWarning.classList.add('hidden');
    return;
  }

  try {
    const res = await api.previewSync(payload);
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
    el.handoffPreviewCode.textContent = `预览生成失败：${error.message}`;
  }
}

function renderBridgeDetails() {
  const d = state.projectDetail;
  if (d?.gitState) {
    el.workspaceMetaBadge.textContent = d.gitState.isGitRepo
      ? `${d.name} · ${d.gitState.branch || 'HEAD'} · ${d.gitState.changedFiles.length} 改动`
      : `${d.name} · 非 Git 目录`;
    el.workspaceMetaBadge.classList.remove('hidden');

    const wts = d.gitState.worktrees || [];
    if (wts.length > 1) {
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
      state.targetWorktree = d.workspace;
    }
  } else {
    el.workspaceMetaBadge.classList.add('hidden');
    el.worktreeBar.classList.add('hidden');
  }

  // Render change group pills if live workspace changes exist
  const cards = d?.attribution?.cards || [];
  el.changeGroupsBar.replaceChildren();
  el.changeGroupsBar.classList.toggle('hidden', cards.length === 0);
  if (cards.length > 0) {
    const sessBtn = document.createElement('button');
    sessBtn.type = 'button';
    sessBtn.className = `group-chip${state.selectedChangeGroupId === null ? ' active' : ''}`;
    sessBtn.textContent = '当前选中会话';
    sessBtn.addEventListener('click', () => {
      state.selectedChangeGroupId = null;
      renderBridgeCardContent();
      refreshPreviewAndBridge();
    });
    el.changeGroupsBar.appendChild(sessBtn);

    for (const c of cards) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `group-chip${state.selectedChangeGroupId === c.id ? ' active' : ''}`;
      const shortTitle = c.session?.title ? c.session.title.replace(/\s+/g, ' ').slice(0, 8) : '';
      const label = c.attribution === 'codex'
        ? `Codex${shortTitle ? ` · ${shortTitle}` : ' 改动'} (${c.files.length})`
        : c.attribution === 'antigravity'
          ? `AGY${shortTitle ? ` · ${shortTitle}` : ' 改动'} (${c.files.length})`
          : `待确认 (${c.files.length})`;
      chip.textContent = label;
      if (c.session?.title) chip.title = c.session.title;
      chip.addEventListener('click', () => {
        state.selectedChangeGroupId = c.id;
        if (c.direction) state.direction = c.direction;
        state.filesExpanded = false;
        renderBridgeCardContent();
        refreshPreviewAndBridge();
      });
      el.changeGroupsBar.appendChild(chip);
    }
  }

  renderBridgeCardContent();

  // History list
  el.historyList.replaceChildren();
  const hist = d?.handoff?.history || [];
  if (hist.length === 0) {
    const emptyH = document.createElement('div');
    emptyH.className = 'empty-state';
    emptyH.textContent = '该项目暂无双向交接同步历史。';
    el.historyList.appendChild(emptyH);
  } else {
    for (const h of hist) {
      const row = document.createElement('div');
      row.className = 'detail-card-row';
      row.innerHTML = `<div><strong>${h.direction}</strong> · ${formatTime(h.syncedAt)}</div>
        <div class="card-sub">来源: ${h.sessionTitle || '手动交接'} · 分支: ${h.branch || '未知'} · 文件: ${h.fileCount} 个</div>`;
      el.historyList.appendChild(row);
    }
  }

  // Evidence list
  el.evidenceList.replaceChildren();
  if (!d) {
    const emptyE = document.createElement('div');
    emptyE.className = 'empty-state';
    emptyE.textContent = '选择含有效工作区的会话后显示 Git 与 Hook 来源依据。';
    el.evidenceList.appendChild(emptyE);
  } else {
    const gitRow = document.createElement('div');
    gitRow.className = 'detail-card-row';
    gitRow.innerHTML = `<strong>工作区指纹:</strong> <code class="mono">${d.gitState.changeFingerprint}</code>`;
    el.evidenceList.appendChild(gitRow);

    for (const ev of (d.hookEvents || []).slice(0, 8)) {
      const evRow = document.createElement('div');
      evRow.className = 'detail-card-row';
      evRow.textContent = `[Hook ${ev.hookEventName}] ${formatTime(ev.timestampMs)} · ${ev.toolName || '-'} · ${(ev.editedFiles || []).join(', ') || ev.commandLine || ''}`;
      el.evidenceList.appendChild(evRow);
    }
  }
}

function renderBridgeCardContent() {
  const card = getSelectedChangeCard();
  const session = card?.session || state.selectedSession;

  // Update active chip styling
  for (const btn of el.changeGroupsBar.querySelectorAll('.group-chip')) {
    // Re-sync is handled in renderBridgeDetails; here keep ambiguous bar in sync
  }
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
    el.bridgeSourceTitle.textContent = '选择左侧或右侧任意会话开始同步';
    el.bridgeSourceMeta.textContent = '在两侧点击会话，系统会自动加载对应工作区状态与交接预览。';
    el.bridgeSourceSummary.classList.add('hidden');
    el.bridgeFilesSection.classList.add('hidden');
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
  if (files.length === 0) {
    el.bridgeFilesSection.classList.add('hidden');
  } else {
    el.bridgeFilesSection.classList.remove('hidden');
    el.bridgeFilesCount.textContent = `关联文件 (${files.length})`;
    const visibleLimit = 4;
    const shown = state.filesExpanded ? files : files.slice(0, visibleLimit);
    el.bridgeFilesList.replaceChildren();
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
      el.toggleFilesBtn.textContent = state.filesExpanded ? '收起文件' : `展开全部 (${files.length})`;
    } else {
      el.toggleFilesBtn.classList.add('hidden');
    }
  }
}

async function selectSession(side, session) {
  state.selectedSide = side;
  state.selectedSession = session;
  state.direction = side === 'antigravity' ? 'antigravity-to-codex' : 'codex-to-antigravity';
  state.selectedChangeGroupId = null;
  state.filesExpanded = false;

  renderSessionColumn(el.agySessionsList, state.agySessions, 'antigravity', state.agySearch, el.agyCount);
  renderSessionColumn(el.codexSessionsList, state.codexSessions, 'codex', state.codexSearch, el.codexCount);

  if (side === 'codex' && session && !session.detailLoaded && session.id) {
    try {
      const detail = await api.loadCodexSessionDetail(session.id);
      Object.assign(session, detail);
      renderSessionColumn(el.codexSessionsList, state.codexSessions, 'codex', state.codexSearch, el.codexCount);
    } catch {
      // Keep lightweight metadata if thread/turns/list fails.
    }
  }

  const targetWs = session?.workspace || state.activeWorkspace || null;
  if (targetWs) {
    try {
      const detail = await api.inspectProject(targetWs);
      state.projectDetail = detail;
      state.targetWorktree = targetWs;
      const matchedCard = (detail.attribution?.cards || []).find(c => c.session?.id === session?.id);
      if (matchedCard) state.selectedChangeGroupId = matchedCard.id;
    } catch (error) {
      state.projectDetail = null;
      showToast(`读取工作区状态失败：${error.message}`, 'error');
    }
  } else {
    state.projectDetail = null;
  }

  renderBridgeDetails();
  await refreshPreviewAndBridge();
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
  renderStatus(res.env);
  renderSessionColumn(el.agySessionsList, state.agySessions, 'antigravity', state.agySearch, el.agyCount);
  renderSessionColumn(el.codexSessionsList, state.codexSessions, 'codex', state.codexSearch, el.codexCount);
}

async function refreshAllData({ autoSelectFirst = false } = {}) {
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
      renderBridgeDetails();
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

// Navigation & Events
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
    state.projectDetail = state.activeWorkspace ? await api.inspectProject(state.activeWorkspace) : null;
    renderBridgeDetails();
    await refreshPreviewAndBridge();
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
  if (el.ambiguousBar && !el.ambiguousBar.classList.contains('hidden')) {
    el.ambiguousDirectionSelect.value = state.direction;
  }
  refreshPreviewAndBridge();
});

el.ambiguousDirectionSelect.addEventListener('change', () => {
  state.direction = el.ambiguousDirectionSelect.value;
  refreshPreviewAndBridge();
});

el.ambiguousSessionSelect.addEventListener('change', () => {
  refreshPreviewAndBridge();
});

el.targetWorktreeSelect.addEventListener('change', () => {
  state.targetWorktree = el.targetWorktreeSelect.value;
  refreshPreviewAndBridge();
});

el.customNotesInput.addEventListener('input', () => {
  refreshPreviewAndBridge();
});

el.toggleFilesBtn.addEventListener('click', () => {
  state.filesExpanded = !state.filesExpanded;
  renderBridgeCardContent();
});

el.syncPrimaryBtn.addEventListener('click', async () => {
  const payload = buildActiveSyncPayload();
  if (!payload) return;
  try {
    const res = await api.runSync(payload);
    if (res.skippedDuplicate) {
      showToast('这批改动和会话已经同步过，未重复写入（可在「设置 -> 同步与工作区」关闭跳过重复指纹）。', 'info');
    } else {
      let extra = res.antigravityRulePath ? '，并已更新 Antigravity 规则' : '';
      if (state.settings?.autoCopyPromptAfterSync) {
        await api.copyText(`请先阅读工作区里的 ${res.handoffPath}，核对当前改动文件与 git status 后继续未完成的工作。`);
        extra += '，提示词已复制';
      }
      showToast(`已写入交接文件：${res.handoffPath}${extra}`, 'success');
    }
    if (payload.workspace) {
      state.projectDetail = await api.inspectProject(payload.workspace);
      renderBridgeDetails();
      await refreshPreviewAndBridge();
    }
  } catch (error) {
    showToast(`同步失败：${error.message}`, 'error');
  }
});

el.copyPromptBtn.addEventListener('click', async () => {
  const handoffPath = state.projectDetail?.handoff?.handoffPath || '.agent-sync/handoff.md';
  await api.copyText(`请先阅读工作区里的 ${handoffPath}，核对当前改动文件与 git status 后继续未完成的工作。`);
  showToast('已复制交接提示词，可直接粘贴给目标端 Agent。', 'success');
});

el.openHandoffBtn.addEventListener('click', () => {
  const p = state.projectDetail?.handoff?.handoffPath;
  if (p) api.openPath(p);
});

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
  showToast('已恢复默认设置。', 'info');
});

api.onWorkspaceChanged(ev => {
  if (state.activeView === 'workbench' && ev?.workspace && state.selectedSession?.workspace
    && ev.workspace.toLowerCase() === state.selectedSession.workspace.toLowerCase()) {
    selectSession(state.selectedSide, state.selectedSession);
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
    applyAppearance(settings);

    const initialView = appInfo?.initialView === 'settings' ? 'settings' : 'workbench';
    setView(initialView);
    await refreshAllData({ autoSelectFirst: true });
    if (initialView === 'settings') {
      await refreshAccountsAndCustomProjects();
    }

    api.notifyReady({
      view: state.activeView,
      projectCount: state.projects.length,
      agyCount: state.agySessions.length,
      codexCount: state.codexSessions.length,
      previewLen: state.previewMarkdown?.length || 0,
      previewDomHead: el.handoffPreviewCode?.textContent?.slice(0, 32) || '',
      env: state.env,
    });
  } catch (error) {
    showToast(`初始化失败：${error.message}`, 'error');
    api.notifyReady({ error: error.message });
  }
}

bootstrap();
