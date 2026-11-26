import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

const passthroughSchema = {
  '~standard': {
    version: 1,
    vendor: 'codex-history',
    validate: value => ({ value }),
  },
};

const state = {
  workspace: '',
  restrictedWorkspace: null,
  query: '',
  archived: false,
  includeActions: true,
  projects: [],
  sessions: [],
  nextCursor: null,
  selectedId: null,
  selectedSession: null,
  turns: [],
  turnsSummary: null,
  turnsCursor: null,
  busyCount: 0,
  contextAttached: false,
  capabilities: {},
  receivedInitialToolResult: false,
  updateStatus: null,
  updateBannerDismissed: false,
  syncModalOpen: false,
  syncFilter: 'updates',
  selectedSyncKeys: new Set(),
};

const el = {
  shell: document.getElementById('app'),
  statusBadge: document.getElementById('status-badge'),
  syncCenterBtn: document.getElementById('sync-center-btn'),
  syncBadge: document.getElementById('sync-badge'),
  updateBanner: document.getElementById('update-banner'),
  updateBannerText: document.getElementById('update-banner-text'),
  openBatchSyncBtn: document.getElementById('open-batch-sync-btn'),
  quickSyncAllBtn: document.getElementById('quick-sync-all-btn'),
  dismissUpdateBannerBtn: document.getElementById('dismiss-update-banner-btn'),
  banner: document.getElementById('banner'),
  workspaceSelect: document.getElementById('workspace-select'),
  archivedToggle: document.getElementById('archived-toggle'),
  refreshBtn: document.getElementById('refresh-btn'),
  searchForm: document.getElementById('search-form'),
  searchInput: document.getElementById('search-input'),
  searchBtn: document.getElementById('search-btn'),
  clearSearchBtn: document.getElementById('clear-search-btn'),
  listSummary: document.getElementById('list-summary'),
  sessionList: document.getElementById('session-list'),
  listFooter: document.getElementById('list-footer'),
  loadMoreSessionsBtn: document.getElementById('load-more-sessions-btn'),
  detailEmpty: document.getElementById('detail-empty'),
  detailView: document.getElementById('detail-view'),
  backToListBtn: document.getElementById('back-to-list-btn'),
  detailTitle: document.getElementById('detail-title'),
  detailMeta: document.getElementById('detail-meta'),
  actionsToggle: document.getElementById('actions-toggle'),
  syncCurrentSessionBtn: document.getElementById('sync-current-session-btn'),
  attachContextBtn: document.getElementById('attach-context-btn'),
  clearContextBtn: document.getElementById('clear-context-btn'),
  continueChatBtn: document.getElementById('continue-chat-btn'),
  copyHandoffBtn: document.getElementById('copy-handoff-btn'),
  detailSummary: document.getElementById('detail-summary'),
  turnsContainer: document.getElementById('turns-container'),
  detailFooter: document.getElementById('detail-footer'),
  loadOlderTurnsBtn: document.getElementById('load-older-turns-btn'),
  syncModal: document.getElementById('sync-modal'),
  syncModalSubtitle: document.getElementById('sync-modal-subtitle'),
  closeSyncBtn: document.getElementById('close-sync-btn'),
  cancelSyncBtn: document.getElementById('cancel-sync-btn'),
  syncFilterTabs: document.getElementById('sync-filter-tabs'),
  selAllUpdatesBtn: document.getElementById('sel-all-updates-btn'),
  selMemoriesBtn: document.getElementById('sel-memories-btn'),
  selSessionsBtn: document.getElementById('sel-sessions-btn'),
  selNoneBtn: document.getElementById('sel-none-btn'),
  syncSelectedCount: document.getElementById('sync-selected-count'),
  syncItemsList: document.getElementById('sync-items-list'),
  syncDetailSelect: document.getElementById('sync-detail-select'),
  syncGlobalRule: document.getElementById('sync-global-rule'),
  syncWorkspaceRule: document.getElementById('sync-workspace-rule'),
  syncAttachContextWrap: document.getElementById('sync-attach-context-wrap'),
  syncAttachContext: document.getElementById('sync-attach-context'),
  syncPanelHint: document.getElementById('sync-panel-hint'),
  runBatchSyncBtn: document.getElementById('run-batch-sync-btn'),
};

const app = new App({ name: 'codex-history-browser', version: '0.3.0' }, {});

function setStatus(text, kind = '') {
  el.statusBadge.textContent = text;
  el.statusBadge.className = `status-badge${kind ? ` ${kind}` : ''}`;
}

function showBanner(text, kind = 'info') {
  if (!text) {
    el.banner.className = 'banner hidden';
    el.banner.textContent = '';
    return;
  }
  el.banner.textContent = text;
  el.banner.className = `banner ${kind}`;
}

function setBusy(delta) {
  state.busyCount = Math.max(0, state.busyCount + delta);
  const busy = state.busyCount > 0;
  setStatus(busy ? '加载中...' : '就绪', busy ? 'busy' : '');
  el.refreshBtn.disabled = busy;
  el.searchBtn.disabled = busy;
  el.loadMoreSessionsBtn.disabled = busy;
  el.loadOlderTurnsBtn.disabled = busy;
  el.quickSyncAllBtn.disabled = busy;
  el.syncCurrentSessionBtn.disabled = busy;
  el.runBatchSyncBtn.disabled = busy || state.selectedSyncKeys.size === 0;
}

function formatTime(ts) {
  if (!ts) return '未知时间';
  const ms = ts > 1e12 ? ts : ts * 1000;
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return String(ts);
  }
}

function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function baseName(dirPath) {
  if (!dirPath) return '';
  const parts = String(dirPath).split(/[/\\]+/).filter(Boolean);
  return parts[parts.length - 1] || dirPath;
}

function parseToolData(result) {
  if (result?.isError) {
    const msg = result.content?.[0]?.text || '工具调用失败';
    throw new Error(msg);
  }
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const raw = result?.content?.[0]?.text;
  if (typeof raw === 'string' && raw.trim()) {
    return JSON.parse(raw);
  }
  return {};
}

async function callTool(name, args) {
  setBusy(1);
  try {
    const result = await app.callServerTool({ name, arguments: args });
    return parseToolData(result);
  } finally {
    setBusy(-1);
  }
}

function applyHostTheme(ctx) {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
}

function updateCapabilitiesUI() {
  const caps = state.capabilities || {};
  el.attachContextBtn.classList.toggle('hidden', !caps.updateModelContext);
  el.continueChatBtn.classList.toggle('hidden', !caps.message);
  el.clearContextBtn.classList.toggle('hidden', !caps.updateModelContext || !state.contextAttached);
  el.syncAttachContextWrap.classList.toggle('hidden', !caps.updateModelContext);
  if (!caps.updateModelContext) el.syncAttachContext.checked = false;
}

function renderUpdateIndicators() {
  const status = state.updateStatus;
  const counts = status?.counts;
  const totalUpdates = counts?.totalUpdates ?? 0;

  if (totalUpdates > 0) {
    el.syncBadge.textContent = `${totalUpdates} 新`;
    el.syncBadge.classList.remove('hidden');
  } else {
    el.syncBadge.classList.add('hidden');
  }

  if (totalUpdates > 0 && !state.updateBannerDismissed) {
    const memUpdates = (counts.newMemories ?? 0) + (counts.updatedMemories ?? 0);
    const sessUpdates = (counts.newSessions ?? 0) + (counts.updatedSessions ?? 0);
    el.updateBannerText.textContent = `检测到 ${totalUpdates} 条最新记录（记忆更新 ${memUpdates} 条，会话更新 ${sessUpdates} 条）`;
    el.updateBanner.classList.remove('hidden');
  } else {
    el.updateBanner.classList.add('hidden');
  }
}

function getFilteredSyncItems() {
  const all = state.updateStatus?.allItems || [];
  switch (state.syncFilter) {
    case 'updates':
      return all.filter(item => item.status === 'new' || item.status === 'updated');
    case 'memory':
      return all.filter(item => item.kind === 'memory');
    case 'session':
      return all.filter(item => item.kind === 'session');
    case 'synced':
      return all.filter(item => item.status === 'synced');
    default:
      return all;
  }
}

function updateSyncSelectionCount() {
  const count = state.selectedSyncKeys.size;
  el.syncSelectedCount.textContent = `已选 ${count} 项`;
  el.runBatchSyncBtn.textContent = `一键同步已选 (${count} 项)`;
  el.runBatchSyncBtn.disabled = state.busyCount > 0 || count === 0;
}

function renderSyncModal() {
  el.syncModal.classList.toggle('hidden', !state.syncModalOpen);
  if (!state.syncModalOpen) return;

  const status = state.updateStatus;
  const counts = status?.counts || {};
  el.syncModalSubtitle.textContent = status
    ? `未同步更新 ${counts.totalUpdates ?? 0} 条 · 已同步 ${counts.syncedTotal ?? 0} 条`
    : '正在检测 Codex 记忆与会话更新...';
  el.syncPanelHint.textContent = status?.lastSyncedAt
    ? `上次同步：${formatTime(status.lastSyncedAt)}`
    : '尚未执行过同步';

  for (const btn of el.syncFilterTabs.querySelectorAll('.tab-btn')) {
    btn.classList.toggle('active', btn.dataset.filter === state.syncFilter);
  }

  const items = getFilteredSyncItems();
  el.syncItemsList.replaceChildren();

  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const p = document.createElement('p');
    p.className = 'empty-desc';
    p.textContent = state.syncFilter === 'updates'
      ? '当前没有未同步的新增或更新记录，可切换到「记忆」「会话」或「已同步」查看全部条目。'
      : '当前分类下暂无记录。';
    empty.appendChild(p);
    el.syncItemsList.appendChild(empty);
  } else {
    for (const item of items) {
      const row = document.createElement('label');
      row.className = 'sync-item-row';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = state.selectedSyncKeys.has(item.key);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) state.selectedSyncKeys.add(item.key);
        else state.selectedSyncKeys.delete(item.key);
        updateSyncSelectionCount();
      });

      const body = document.createElement('div');
      body.className = 'sync-item-body';

      const title = document.createElement('div');
      title.className = 'sync-item-title';
      title.textContent = item.title || item.key;

      const meta = document.createElement('div');
      meta.className = 'sync-item-meta';

      const kindPill = document.createElement('span');
      kindPill.className = 'pill';
      kindPill.textContent = item.kind === 'memory'
        ? (item.subtype === 'rollout' ? '任务记忆' : '全局记忆')
        : '会话';
      meta.appendChild(kindPill);

      const statusPill = document.createElement('span');
      statusPill.className = `pill ${item.status === 'new' ? 'pill-info' : item.status === 'updated' ? 'pill-warn' : 'pill-success'}`;
      statusPill.textContent = item.status === 'new' ? '新增' : item.status === 'updated' ? '有更新' : '已同步';
      meta.appendChild(statusPill);

      if (item.workspace) {
        const wsPill = document.createElement('span');
        wsPill.className = 'pill';
        wsPill.textContent = baseName(item.workspace);
        wsPill.title = item.workspace;
        meta.appendChild(wsPill);
      }

      const timeSpan = document.createElement('span');
      timeSpan.textContent = formatTime(item.updatedAt);
      meta.appendChild(timeSpan);

      if (item.sizeBytes) {
        const sizeSpan = document.createElement('span');
        sizeSpan.textContent = formatBytes(item.sizeBytes);
        meta.appendChild(sizeSpan);
      }

      body.append(title, meta);
      row.append(checkbox, body);
      el.syncItemsList.appendChild(row);
    }
  }

  updateSyncSelectionCount();
}

function openSyncModal({ preselectUpdates = false } = {}) {
  state.syncModalOpen = true;
  if (preselectUpdates) {
    state.selectedSyncKeys.clear();
    for (const item of state.updateStatus?.updates || []) {
      state.selectedSyncKeys.add(item.key);
    }
    state.syncFilter = (state.updateStatus?.updates?.length ?? 0) > 0 ? 'updates' : 'memory';
  }
  renderSyncModal();
}

function renderProjectsSelect() {
  const current = state.workspace;
  el.workspaceSelect.replaceChildren();

  if (!state.restrictedWorkspace) {
    const allOption = document.createElement('option');
    allOption.value = '';
    allOption.textContent = '全部最近项目';
    el.workspaceSelect.appendChild(allOption);
  }

  const seen = new Set();
  const addOption = (workspacePath, label) => {
    if (!workspacePath) return;
    const key = workspacePath.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const opt = document.createElement('option');
    opt.value = workspacePath;
    opt.textContent = label;
    el.workspaceSelect.appendChild(opt);
  };

  if (state.workspace) {
    addOption(state.workspace, `${baseName(state.workspace)} (${state.workspace})`);
  }
  for (const project of state.projects) {
    addOption(project.workspace, `${baseName(project.workspace)} · ${project.sessionCount}条`);
  }

  el.workspaceSelect.value = current || '';
  el.workspaceSelect.disabled = Boolean(state.restrictedWorkspace);
}

function renderSessionList() {
  el.sessionList.replaceChildren();
  const modeLabel = state.query
    ? `搜索 “${state.query}” · ${state.sessions.length} 条结果`
    : `${state.workspace ? baseName(state.workspace) : '全部项目'} · ${state.sessions.length} 条会话`;
  el.listSummary.textContent = modeLabel;
  el.clearSearchBtn.classList.toggle('hidden', !state.query);

  const syncedKeys = state.updateStatus?.syncedKeys || {};

  if (state.sessions.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const title = document.createElement('p');
    title.className = 'empty-title';
    title.textContent = '暂无匹配的 Codex 会话';
    const desc = document.createElement('p');
    desc.className = 'empty-desc';
    desc.textContent = state.query ? '尝试更换关键词或清空搜索条件。' : '切换项目、勾选「含归档」或刷新再试。';
    empty.append(title, desc);
    el.sessionList.appendChild(empty);
  } else {
    for (const session of state.sessions) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `session-card${session.id === state.selectedId ? ' active' : ''}`;
      card.addEventListener('click', () => selectSession(session));

      const title = document.createElement('div');
      title.className = 'session-card-title';
      title.textContent = session.title || `(无标题) ${session.id.slice(0, 8)}`;

      const meta = document.createElement('div');
      meta.className = 'session-card-meta';

      const syncStatus = syncedKeys[`session:${session.id}`];
      if (syncStatus) {
        const syncPill = document.createElement('span');
        syncPill.className = `pill ${syncStatus === 'new' ? 'pill-info' : syncStatus === 'updated' ? 'pill-warn' : 'pill-success'}`;
        syncPill.textContent = syncStatus === 'new' ? '新增' : syncStatus === 'updated' ? '有更新' : '已同步';
        meta.appendChild(syncPill);
      }

      const timeSpan = document.createElement('span');
      timeSpan.textContent = formatTime(session.updatedAt);
      meta.appendChild(timeSpan);

      if (session.workspace) {
        const wsPill = document.createElement('span');
        wsPill.className = 'pill';
        wsPill.textContent = baseName(session.workspace);
        wsPill.title = session.workspace;
        meta.appendChild(wsPill);
      }

      if (session.gitBranch) {
        const branchPill = document.createElement('span');
        branchPill.className = 'pill';
        branchPill.textContent = session.gitBranch;
        meta.appendChild(branchPill);
      }

      card.append(title, meta);

      if (Array.isArray(session.snippets) && session.snippets.length > 0) {
        const snippetEl = document.createElement('div');
        snippetEl.className = 'session-snippet';
        snippetEl.textContent = session.snippets[0].snippet;
        card.appendChild(snippetEl);
      }

      el.sessionList.appendChild(card);
    }
  }

  el.listFooter.classList.toggle('hidden', !state.nextCursor || Boolean(state.query));
}

function appendFormattedText(container, text) {
  const parts = String(text ?? '').split(/```/);
  parts.forEach((segment, index) => {
    if (index % 2 === 1) {
      const newlineIdx = segment.indexOf('\n');
      const codeText = newlineIdx >= 0 ? segment.slice(newlineIdx + 1) : segment;
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = codeText;
      pre.appendChild(code);
      container.appendChild(pre);
      return;
    }

    const lines = segment.split(/\r?\n/);
    for (const line of lines) {
      if (!line.trim()) continue;
      const p = document.createElement('p');
      const inlineParts = line.split(/`([^`]+)`/);
      inlineParts.forEach((chunk, chunkIdx) => {
        if (!chunk) return;
        if (chunkIdx % 2 === 1) {
          const code = document.createElement('code');
          code.textContent = chunk;
          p.appendChild(code);
        } else {
          p.appendChild(document.createTextNode(chunk));
        }
      });
      container.appendChild(p);
    }
  });
}

function resolveFileUri(filePath) {
  if (!filePath) return null;
  let fullPath = filePath;
  const base = state.selectedSession?.workspace || state.workspace;
  if (base && !/^(?:[a-z]:[\\/]|\/|\\\\)/i.test(filePath)) {
    const sep = base.includes('\\') ? '\\' : '/';
    fullPath = `${base.replace(/[\\/]+$/, '')}${sep}${filePath.replace(/^[\\/]+/, '')}`;
  }
  const normalized = fullPath.replace(/\\/g, '/');
  if (/^[a-z]:\//i.test(normalized)) {
    return encodeURI(`file:///${normalized}`);
  }
  if (normalized.startsWith('/')) {
    return encodeURI(`file://${normalized}`);
  }
  return null;
}

async function copyText(text, successMsg) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      throw new Error('no-clipboard-api');
    }
    showBanner(successMsg, 'success');
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand('copy');
      showBanner(successMsg, 'success');
    } catch {
      showBanner('当前环境限制自动复制，请手动复制。', 'error');
    } finally {
      area.remove();
    }
  }
}

async function openChangedFile(filePath) {
  const uri = resolveFileUri(filePath);
  if (uri) {
    try {
      const res = await app.request(
        {
          method: 'com.google.antigravity/toggle-aux-pane',
          params: { tabType: 'fileView', uri },
        },
        passthroughSchema,
      );
      if (!res?.isError) return;
    } catch {
      // Host may not support toggle-aux-pane in global view; fall back to copy.
    }
  }
  await copyText(filePath, `已复制文件路径：${filePath}`);
}

function renderSummaryBar() {
  const summary = state.turnsSummary;
  el.detailSummary.replaceChildren();
  if (!state.includeActions || !summary || (!summary.filesChanged.length && !summary.commandCount)) {
    el.detailSummary.classList.add('hidden');
    return;
  }
  el.detailSummary.classList.remove('hidden');

  const cmdPill = document.createElement('span');
  cmdPill.className = summary.failedCommandCount > 0 ? 'pill pill-danger' : 'pill';
  cmdPill.textContent = `命令 ${summary.commandCount} 次${summary.failedCommandCount > 0 ? ` (${summary.failedCommandCount} 失败)` : ''}`;
  el.detailSummary.appendChild(cmdPill);

  if (summary.filesChanged.length > 0) {
    const label = document.createElement('span');
    label.className = 'muted';
    label.textContent = `改动文件 (${summary.filesChanged.length}):`;
    el.detailSummary.appendChild(label);

    for (const filePath of summary.filesChanged.slice(0, 12)) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'file-chip';
      chip.textContent = baseName(filePath);
      chip.title = filePath;
      chip.addEventListener('click', () => openChangedFile(filePath));
      el.detailSummary.appendChild(chip);
    }
  }
}

function formatActionLine(action) {
  if (action.type === 'fileChange') {
    const names = (action.files || []).map(f => `${f.kind || 'edit'}: ${f.path}`).join(', ');
    return `[文件改动] ${names || '(空)'}`;
  }
  if (action.type === 'commandExecution') {
    const code = action.exitCode !== null && action.exitCode !== undefined ? ` (exit ${action.exitCode})` : '';
    const output = action.outputExcerpt ? `\n${action.outputExcerpt}` : '';
    return `[命令${code}] $ ${action.command}${output}`;
  }
  if (action.type === 'mcpToolCall') {
    return `[MCP] ${action.server || ''}.${action.tool || ''} (${action.status || ''})${action.error ? ` - ${action.error}` : ''}`;
  }
  if (action.type === 'webSearch') {
    return `[搜索] ${action.query}`;
  }
  return `[动作] ${action.type}`;
}

async function expandTurn(turnId) {
  const session = state.selectedSession;
  if (!session) return;
  try {
    const data = await callTool('read_codex_turn', {
      workspace: session.workspace || state.workspace,
      threadId: session.id,
      turnId,
      includeActions: state.includeActions,
      includeDiffs: true,
    });
    if (data?.turn) {
      state.turns = state.turns.map(t => (t.id === turnId ? data.turn : t));
      renderDetail();
    }
  } catch (error) {
    showBanner(`展开轮次失败：${error.message}`, 'error');
  }
}

function renderDetail() {
  const session = state.selectedSession;
  if (!session) {
    el.detailEmpty.classList.remove('hidden');
    el.detailView.classList.add('hidden');
    el.shell.classList.remove('mobile-detail');
    return;
  }

  el.detailEmpty.classList.add('hidden');
  el.detailView.classList.remove('hidden');
  el.shell.classList.add('mobile-detail');

  el.detailTitle.textContent = session.title || `Codex 会话 ${session.id}`;
  el.detailMeta.replaceChildren();

  const metaItems = [
    `ID: ${session.id}`,
    `更新: ${formatTime(session.updatedAt)}`,
    session.workspace ? `目录: ${session.workspace}` : null,
    session.gitBranch ? `分支: ${session.gitBranch}` : null,
  ].filter(Boolean);

  for (const text of metaItems) {
    const span = document.createElement('span');
    span.className = 'pill';
    span.textContent = text;
    el.detailMeta.appendChild(span);
  }

  renderSummaryBar();
  el.turnsContainer.replaceChildren();

  for (const turn of state.turns) {
    const card = document.createElement('article');
    card.className = 'turn-card';

    const header = document.createElement('div');
    header.className = 'turn-header';
    const idLabel = document.createElement('span');
    idLabel.textContent = `轮次 ${turn.id}`;
    header.appendChild(idLabel);

    const isClipped = Boolean(turn.truncated) || (turn.messages || []).some(m => m.truncated);
    if (isClipped) {
      const expandBtn = document.createElement('button');
      expandBtn.type = 'button';
      expandBtn.className = 'btn btn-secondary btn-sm';
      expandBtn.textContent = '展开完整本轮';
      expandBtn.addEventListener('click', () => expandTurn(turn.id));
      header.appendChild(expandBtn);
    }
    card.appendChild(header);

    for (const msg of turn.messages || []) {
      const block = document.createElement('div');
      block.className = `msg-block ${msg.role === 'user' ? 'msg-user' : 'msg-assistant'}`;
      const role = document.createElement('div');
      role.className = 'msg-role';
      role.textContent = msg.role === 'user' ? '用户' : 'Codex';
      const body = document.createElement('div');
      body.className = 'msg-body';
      appendFormattedText(body, msg.text);
      block.append(role, body);
      card.appendChild(block);
    }

    if (state.includeActions && Array.isArray(turn.actions) && turn.actions.length > 0) {
      const details = document.createElement('details');
      details.className = 'actions-details';
      const summaryEl = document.createElement('summary');
      summaryEl.textContent = `执行动作 (${turn.actions.length})`;
      const list = document.createElement('ul');
      list.className = 'action-list';
      for (const action of turn.actions) {
        const li = document.createElement('li');
        li.className = 'action-item';
        li.textContent = formatActionLine(action);
        list.appendChild(li);
      }
      details.append(summaryEl, list);
      card.appendChild(details);
    }

    el.turnsContainer.appendChild(card);
  }

  el.detailFooter.classList.toggle('hidden', !state.turnsCursor);
  updateCapabilitiesUI();
}

function buildHandoffText() {
  const session = state.selectedSession;
  if (!session) return '';
  const lines = [
    `# Codex 会话交接参考`,
    `- 标题: ${session.title || '(无标题)'}`,
    `- 会话 ID: ${session.id}`,
    `- 工作目录: ${session.workspace || state.workspace || '(未知)'}`,
  ];
  if (session.gitBranch) lines.push(`- Git 分支: ${session.gitBranch}`);
  if (state.turnsSummary?.filesChanged?.length) {
    lines.push(`- 涉及文件: ${state.turnsSummary.filesChanged.join(', ')}`);
  }
  lines.push('', '## 最近对话摘要');

  for (const turn of state.turns.slice(-5)) {
    lines.push(`### 轮次 ${turn.id}`);
    for (const msg of turn.messages || []) {
      const who = msg.role === 'user' ? '用户' : 'Codex';
      lines.push(`**${who}**: ${msg.text.slice(0, 1800)}`);
    }
  }
  return lines.join('\n');
}

function applyOpenHistoryPayload(data) {
  if (!data || typeof data !== 'object') return;
  state.workspace = data.workspace || '';
  state.restrictedWorkspace = data.restrictedWorkspace || null;
  state.query = data.query || '';
  state.archived = Boolean(data.archived);
  state.projects = Array.isArray(data.projects) ? data.projects : [];
  state.sessions = Array.isArray(data.sessions) ? data.sessions : [];
  state.nextCursor = data.nextCursor || null;
  if (data.updateStatus) {
    state.updateStatus = data.updateStatus;
    state.updateBannerDismissed = false;
  }

  el.archivedToggle.checked = state.archived;
  el.searchInput.value = state.query;

  if (data.initialSession) {
    state.selectedId = data.initialSession.session?.id || data.selectedThreadId || null;
    state.selectedSession = data.initialSession.session || null;
    state.turns = data.initialSession.turns || [];
    state.turnsSummary = data.initialSession.summary || null;
    state.turnsCursor = data.initialSession.nextCursor || null;
  } else {
    state.selectedId = null;
    state.selectedSession = null;
    state.turns = [];
    state.turnsSummary = null;
    state.turnsCursor = null;
  }

  renderUpdateIndicators();
  renderProjectsSelect();
  renderSessionList();
  renderDetail();
  renderSyncModal();
}

async function refreshUpdateStatus() {
  try {
    const status = await callTool('check_codex_updates', {
      ...(state.workspace ? { workspace: state.workspace } : {}),
      archived: state.archived,
    });
    state.updateStatus = status;
    state.updateBannerDismissed = false;
    renderUpdateIndicators();
    renderSessionList();
    renderSyncModal();
  } catch (error) {
    showBanner(`检测更新失败：${error.message}`, 'error');
  }
}

async function executeSync(args, { attachContext = false, closeModalOnSuccess = false } = {}) {
  try {
    const res = await callTool('sync_codex_records', args);
    if (res.updateStatus) {
      state.updateStatus = res.updateStatus;
      state.updateBannerDismissed = (res.updateStatus?.counts?.totalUpdates ?? 0) === 0;
    }
    for (const item of res.synced || []) {
      state.selectedSyncKeys.delete(item.key);
    }

    if (attachContext && state.capabilities?.updateModelContext && res.contextDigest) {
      await app.updateModelContext({ content: [{ type: 'text', text: res.contextDigest }] });
      state.contextAttached = true;
      updateCapabilitiesUI();
    }

    if (closeModalOnSuccess && res.syncedCount > 0) {
      state.syncModalOpen = false;
    }

    renderUpdateIndicators();
    renderSessionList();
    renderSyncModal();

    const ruleHints = [];
    if (res.globalRulePath) ruleHints.push('已更新全局记忆规则');
    if (res.workspaceRulePaths?.length) ruleHints.push(`已写入 ${res.workspaceRulePaths.length} 个项目规则`);
    if (attachContext && state.capabilities?.updateModelContext && res.contextDigest) ruleHints.push('已附加上下文');
    const suffix = ruleHints.length ? `（${ruleHints.join('、')}）` : '';

    if (res.failedCount > 0) {
      showBanner(`同步完成：成功 ${res.syncedCount} 项，失败 ${res.failedCount} 项${suffix}`, res.syncedCount > 0 ? 'info' : 'error');
    } else {
      showBanner(`已完成同步 ${res.syncedCount} 项记录${suffix}`, 'success');
    }
  } catch (error) {
    showBanner(`同步失败：${error.message}`, 'error');
  }
}

async function reloadList({ cursor, checkUpdates = false } = {}) {
  showBanner('');
  try {
    if (state.query) {
      const data = await callTool('search_codex_sessions', {
        query: state.query,
        ...(state.workspace ? { workspace: state.workspace } : {}),
        archived: state.archived,
        limit: 15,
      });
      state.sessions = data.matches || [];
      state.nextCursor = null;
      if (checkUpdates) await refreshUpdateStatus();
      else renderSessionList();
      return;
    }

    if (state.workspace) {
      const data = await callTool('list_codex_sessions', {
        workspace: state.workspace,
        archived: state.archived,
        limit: 20,
        ...(cursor ? { cursor } : {}),
      });
      state.sessions = cursor ? [...state.sessions, ...(data.sessions || [])] : (data.sessions || []);
      state.nextCursor = data.nextCursor || null;
      if (data.sessions?.length === 0 && Array.isArray(data.nearbyWorkspaces) && data.nearbyWorkspaces.length > 0) {
        const hint = data.nearbyWorkspaces.map(w => w.workspace).join('、');
        showBanner(`当前目录暂无记录，发现相近目录：${hint}`, 'info');
      }
      if (checkUpdates) await refreshUpdateStatus();
      else renderSessionList();
      return;
    }

    const data = await callTool('open_codex_history', { archived: state.archived });
    applyOpenHistoryPayload(data);
  } catch (error) {
    setStatus('出错', 'error');
    showBanner(`加载会话列表失败：${error.message}`, 'error');
  }
}

async function selectSession(session, { cursor } = {}) {
  showBanner('');
  const targetWorkspace = session.workspace || state.workspace;
  if (!targetWorkspace) {
    showBanner('该会话缺少工作目录信息，无法读取详情。', 'error');
    return;
  }
  try {
    const data = await callTool('read_codex_session', {
      workspace: targetWorkspace,
      threadId: session.id,
      limit: 5,
      includeActions: state.includeActions,
      ...(cursor ? { cursor } : {}),
    });
    state.selectedId = session.id;
    state.selectedSession = data.session || session;
    state.turns = cursor ? [...(data.turns || []), ...state.turns] : (data.turns || []);
    state.turnsSummary = data.summary || null;
    state.turnsCursor = data.nextCursor || null;
    renderSessionList();
    renderDetail();
  } catch (error) {
    showBanner(`读取会话详情失败：${error.message}`, 'error');
  }
}

el.workspaceSelect.addEventListener('change', () => {
  state.workspace = el.workspaceSelect.value;
  state.selectedId = null;
  state.selectedSession = null;
  renderDetail();
  reloadList({ checkUpdates: Boolean(state.workspace) });
});

el.archivedToggle.addEventListener('change', () => {
  state.archived = el.archivedToggle.checked;
  reloadList({ checkUpdates: Boolean(state.workspace || state.query) });
});

el.refreshBtn.addEventListener('click', () => reloadList({ checkUpdates: true }));

el.searchForm.addEventListener('submit', event => {
  event.preventDefault();
  state.query = el.searchInput.value.trim();
  reloadList();
});

el.clearSearchBtn.addEventListener('click', () => {
  state.query = '';
  el.searchInput.value = '';
  reloadList();
});

el.loadMoreSessionsBtn.addEventListener('click', () => {
  if (state.nextCursor) reloadList({ cursor: state.nextCursor });
});

el.loadOlderTurnsBtn.addEventListener('click', () => {
  if (state.selectedSession && state.turnsCursor) {
    selectSession(state.selectedSession, { cursor: state.turnsCursor });
  }
});

el.actionsToggle.addEventListener('change', () => {
  state.includeActions = el.actionsToggle.checked;
  if (state.selectedSession) selectSession(state.selectedSession);
});

el.backToListBtn.addEventListener('click', () => {
  el.shell.classList.remove('mobile-detail');
});

el.syncCenterBtn.addEventListener('click', async () => {
  if (!state.updateStatus) await refreshUpdateStatus();
  openSyncModal({ preselectUpdates: (state.updateStatus?.updates?.length ?? 0) > 0 });
});

el.openBatchSyncBtn.addEventListener('click', () => {
  openSyncModal({ preselectUpdates: true });
});

el.quickSyncAllBtn.addEventListener('click', () => {
  executeSync(
    {
      syncAllUpdates: true,
      ...(state.workspace ? { workspace: state.workspace } : {}),
      writeGlobalRule: true,
      writeWorkspaceRule: false,
      sessionDetail: 'summary',
    },
    { attachContext: Boolean(state.capabilities?.updateModelContext) },
  );
});

el.dismissUpdateBannerBtn.addEventListener('click', () => {
  state.updateBannerDismissed = true;
  renderUpdateIndicators();
});

el.closeSyncBtn.addEventListener('click', () => {
  state.syncModalOpen = false;
  renderSyncModal();
});

el.cancelSyncBtn.addEventListener('click', () => {
  state.syncModalOpen = false;
  renderSyncModal();
});

el.syncFilterTabs.addEventListener('click', event => {
  const btn = event.target.closest('.tab-btn');
  if (!btn?.dataset?.filter) return;
  state.syncFilter = btn.dataset.filter;
  renderSyncModal();
});

el.selAllUpdatesBtn.addEventListener('click', () => {
  state.selectedSyncKeys.clear();
  for (const item of state.updateStatus?.updates || []) {
    state.selectedSyncKeys.add(item.key);
  }
  renderSyncModal();
});

el.selMemoriesBtn.addEventListener('click', () => {
  state.selectedSyncKeys.clear();
  for (const item of state.updateStatus?.allItems || []) {
    if (item.kind === 'memory') state.selectedSyncKeys.add(item.key);
  }
  renderSyncModal();
});

el.selSessionsBtn.addEventListener('click', () => {
  state.selectedSyncKeys.clear();
  for (const item of state.updateStatus?.allItems || []) {
    if (item.kind === 'session') state.selectedSyncKeys.add(item.key);
  }
  renderSyncModal();
});

el.selNoneBtn.addEventListener('click', () => {
  state.selectedSyncKeys.clear();
  renderSyncModal();
});

el.runBatchSyncBtn.addEventListener('click', () => {
  const allByKey = new Map((state.updateStatus?.allItems || []).map(item => [item.key, item]));
  const items = [...state.selectedSyncKeys].slice(0, 100).map(key => {
    const found = allByKey.get(key);
    if (found) {
      return {
        key: found.key,
        kind: found.kind,
        ...(found.threadId ? { threadId: found.threadId } : {}),
        ...(found.workspace ? { workspace: found.workspace } : {}),
        ...(typeof found.updatedAt === 'number' ? { updatedAt: found.updatedAt } : {}),
      };
    }
    return key.startsWith('session:')
      ? { key, kind: 'session', threadId: key.slice('session:'.length) }
      : { key, kind: 'memory' };
  });
  if (items.length === 0) return;

  executeSync(
    {
      items,
      ...(state.workspace ? { workspace: state.workspace } : {}),
      sessionDetail: el.syncDetailSelect.value,
      writeGlobalRule: el.syncGlobalRule.checked,
      writeWorkspaceRule: el.syncWorkspaceRule.checked,
    },
    {
      attachContext: Boolean(state.capabilities?.updateModelContext && el.syncAttachContext.checked),
      closeModalOnSuccess: true,
    },
  );
});

el.syncCurrentSessionBtn.addEventListener('click', () => {
  const session = state.selectedSession;
  if (!session) return;
  executeSync(
    {
      items: [{
        key: `session:${session.id}`,
        kind: 'session',
        threadId: session.id,
        workspace: session.workspace,
        ...(typeof session.updatedAt === 'number' ? { updatedAt: session.updatedAt } : {}),
      }],
      ...(state.workspace ? { workspace: state.workspace } : {}),
      sessionDetail: 'full',
      writeGlobalRule: true,
      writeWorkspaceRule: false,
    },
    { attachContext: Boolean(state.capabilities?.updateModelContext) },
  );
});

el.attachContextBtn.addEventListener('click', async () => {
  const handoff = buildHandoffText();
  if (!handoff) return;
  try {
    await app.updateModelContext({ content: [{ type: 'text', text: handoff }] });
    state.contextAttached = true;
    updateCapabilitiesUI();
    showBanner('已将当前 Codex 会话附加上下文，下条消息将自动携带。', 'success');
  } catch (error) {
    showBanner(`附加上下文失败：${error.message}`, 'error');
  }
});

el.clearContextBtn.addEventListener('click', async () => {
  try {
    await app.updateModelContext({ content: [] });
    state.contextAttached = false;
    updateCapabilitiesUI();
    showBanner('已清除附加的 Codex 上下文。', 'info');
  } catch (error) {
    showBanner(`清除上下文失败：${error.message}`, 'error');
  }
});

el.continueChatBtn.addEventListener('click', async () => {
  const handoff = buildHandoffText();
  if (!handoff) return;
  try {
    if (state.capabilities?.updateModelContext) {
      await app.updateModelContext({ content: [{ type: 'text', text: handoff }] });
      state.contextAttached = true;
      updateCapabilitiesUI();
      const res = await app.sendMessage({
        role: 'user',
        content: [{
          type: 'text',
          text: `请结合附加的 Codex 会话历史（${state.selectedSession?.title || state.selectedId}），核对当前项目改动状态并继续未完成的工作。`,
        }],
      });
      if (res?.isError) throw new Error('宿主拒绝发送消息');
    } else {
      const res = await app.sendMessage({
        role: 'user',
        content: [{
          type: 'text',
          text: `${handoff}\n\n请基于以上 Codex 会话历史，核对当前项目改动状态并继续未完成的工作。`,
        }],
      });
      if (res?.isError) throw new Error('宿主拒绝发送消息');
    }
    showBanner('已发送给 Antigravity 续写。', 'success');
  } catch (error) {
    showBanner(`发送失败：${error.message}`, 'error');
  }
});

el.copyHandoffBtn.addEventListener('click', () => {
  const handoff = buildHandoffText();
  if (handoff) copyText(handoff, '已复制交接摘要到剪贴板。');
});

// Register lifecycle handlers before connect() so no initial notification is missed.
app.ontoolinput = () => {
  setStatus('加载中...', 'busy');
};

app.ontoolresult = result => {
  state.receivedInitialToolResult = true;
  try {
    const data = parseToolData(result);
    applyOpenHistoryPayload(data);
    setStatus('就绪');
  } catch (error) {
    setStatus('出错', 'error');
    showBanner(`解析工具结果失败：${error.message}`, 'error');
  }
};

app.ontoolcancelled = () => {
  setStatus('已取消');
};

app.onhostcontextchanged = ctx => applyHostTheme(ctx);

await app.connect();
state.capabilities = app.getHostCapabilities() || {};
applyHostTheme(app.getHostContext());
updateCapabilitiesUI();

setTimeout(() => {
  if (!state.receivedInitialToolResult && state.sessions.length === 0 && state.projects.length === 0) {
    callTool('open_codex_history', {}).then(applyOpenHistoryPayload).catch(error => {
      showBanner(`初始化加载失败：${error.message}`, 'error');
    });
  }
}, 400);
