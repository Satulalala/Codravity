const DEFAULT_MAX_MESSAGE_LENGTH = 4000;
const DEFAULT_MAX_PAGE_LENGTH = 18000;
const DEFAULT_MAX_ACTIONS_LENGTH = 8000;
const DEFAULT_MAX_DIFF_LENGTH = 1200;
const DEFAULT_MAX_OUTPUT_LENGTH = 600;

export function sessionMetadata(thread) {
  const meta = {
    id: thread.id,
    title: thread.name?.slice(0, 300) ?? null,
    workspace: thread.cwd,
    updatedAt: thread.updatedAt,
  };
  if (thread.createdAt !== undefined && thread.createdAt !== null) meta.createdAt = thread.createdAt;
  if (typeof thread.gitInfo?.branch === 'string' && thread.gitInfo.branch) meta.gitBranch = thread.gitInfo.branch;
  if (typeof thread.source === 'string' && thread.source) meta.source = thread.source;
  return meta;
}

export function extractTurnMessages(turn) {
  const messages = [];
  for (const item of turn?.items ?? []) {
    let role;
    let text;
    if (item.type === 'userMessage') {
      role = 'user';
      text = item.content?.filter(part => part.type === 'text').map(part => part.text).join('\n');
    } else if (item.type === 'agentMessage') {
      role = 'assistant';
      text = item.text;
    }
    if (typeof text !== 'string' || text.length === 0) continue;
    messages.push({ role, text });
  }
  return messages;
}

export function extractTurnActions(turn, {
  includeDiffs = false,
  includeCommandOutput = false,
  maxDiffLength = DEFAULT_MAX_DIFF_LENGTH,
  maxOutputLength = DEFAULT_MAX_OUTPUT_LENGTH,
} = {}) {
  const actions = [];
  for (const item of turn?.items ?? []) {
    if (item.type === 'fileChange') {
      const files = Array.isArray(item.changes) ? item.changes.map(change => {
        const kind = typeof change.kind === 'string' ? change.kind : (change.kind?.type ?? null);
        const movePath = (typeof change.kind === 'object' ? change.kind?.move_path : change.movePath) ?? null;
        const entry = {
          path: change.path,
          kind,
          ...(movePath ? { movePath } : {}),
        };
        if (includeDiffs && typeof change.diff === 'string' && change.diff.length > 0) {
          entry.diff = change.diff.slice(0, maxDiffLength);
          if (change.diff.length > maxDiffLength) entry.diffTruncated = true;
        }
        return entry;
      }) : [];
      actions.push({ type: 'fileChange', status: item.status ?? null, files });
    } else if (item.type === 'commandExecution') {
      const command = Array.isArray(item.command) ? item.command.join(' ') : (item.command ?? '');
      const failed = (typeof item.exitCode === 'number' && item.exitCode !== 0) || item.status === 'failed';
      const entry = {
        type: 'commandExecution',
        command: String(command).slice(0, 500),
        cwd: item.cwd ?? null,
        status: item.status ?? null,
        exitCode: item.exitCode ?? null,
        durationMs: item.durationMs ?? null,
      };
      if ((includeCommandOutput || failed) && typeof item.aggregatedOutput === 'string' && item.aggregatedOutput.length > 0) {
        entry.outputExcerpt = item.aggregatedOutput.slice(0, maxOutputLength);
        if (item.aggregatedOutput.length > maxOutputLength) entry.outputTruncated = true;
      }
      actions.push(entry);
    } else if (item.type === 'mcpToolCall') {
      const entry = {
        type: 'mcpToolCall',
        server: item.server ?? null,
        tool: item.tool ?? null,
        status: item.status ?? null,
      };
      if (item.error) {
        entry.error = typeof item.error === 'string' ? item.error.slice(0, 400) : JSON.stringify(item.error).slice(0, 400);
      }
      actions.push(entry);
    } else if (item.type === 'webSearch') {
      actions.push({
        type: 'webSearch',
        query: typeof item.query === 'string' ? item.query.slice(0, 300) : '',
      });
    }
  }
  return actions;
}

export function summarizeActions(actionsList) {
  const filesSet = new Set();
  let commandCount = 0;
  let failedCommandCount = 0;

  for (const action of actionsList) {
    if (action.type === 'fileChange') {
      for (const file of action.files ?? []) {
        if (file.path) filesSet.add(file.path);
      }
    } else if (action.type === 'commandExecution') {
      commandCount += 1;
      if ((typeof action.exitCode === 'number' && action.exitCode !== 0) || action.status === 'failed') {
        failedCommandCount += 1;
      }
    }
  }

  return {
    filesChanged: [...filesSet],
    commandCount,
    failedCommandCount,
  };
}

export function selectTurns(turns, {
  includeActions = false,
  maxMessageLength = DEFAULT_MAX_MESSAGE_LENGTH,
  maxPageLength = DEFAULT_MAX_PAGE_LENGTH,
  maxActionsLength = DEFAULT_MAX_ACTIONS_LENGTH,
} = {}) {
  let remaining = maxPageLength;
  let remainingActions = maxActionsLength;
  let truncated = false;
  const collectedActions = [];

  const selected = (turns ?? []).map(turn => {
    const messages = [];
    for (const item of [...(turn.items ?? [])].reverse()) {
      let text;
      let role;
      if (item.type === 'userMessage') {
        role = 'user';
        text = item.content?.filter(part => part.type === 'text').map(part => part.text).join('\n');
      } else if (item.type === 'agentMessage') {
        role = 'assistant';
        text = item.text;
      }
      if (typeof text !== 'string' || text.length === 0) continue;
      const excerpt = text.slice(0, Math.min(remaining, maxMessageLength));
      const clipped = excerpt.length < text.length;
      truncated ||= clipped;
      if (!excerpt) continue;
      remaining -= excerpt.length;
      messages.push({ role, text: excerpt, truncated: clipped });
    }

    const entry = { id: turn.id, messages: messages.reverse() };
    if (includeActions) {
      const rawActions = extractTurnActions(turn);
      const boundedActions = [];
      for (const action of rawActions) {
        const size = JSON.stringify(action).length;
        if (size <= remainingActions) {
          remainingActions -= size;
          boundedActions.push(action);
        } else {
          truncated = true;
          break;
        }
      }
      entry.actions = boundedActions;
      collectedActions.push(...rawActions);
    }
    return entry;
  });

  const result = { turns: selected.reverse(), truncated };
  if (includeActions) result.summary = summarizeActions(collectedActions);
  return result;
}

export function selectSingleTurn(turn, {
  charOffset = 0,
  maxChars = 24000,
  includeActions = true,
  includeDiffs = true,
} = {}) {
  const allMessages = extractTurnMessages(turn);
  const totalChars = allMessages.reduce((sum, message) => sum + message.text.length, 0);
  const windowEnd = charOffset + maxChars;
  let cursor = 0;
  const messages = [];

  for (const message of allMessages) {
    const msgStart = cursor;
    const msgEnd = cursor + message.text.length;
    cursor = msgEnd;

    if (msgEnd <= charOffset) continue;
    if (msgStart >= windowEnd) break;

    const sliceStart = Math.max(0, charOffset - msgStart);
    const sliceEnd = Math.min(message.text.length, windowEnd - msgStart);
    const text = message.text.slice(sliceStart, sliceEnd);
    const clipped = sliceStart > 0 || sliceEnd < message.text.length;
    messages.push({ role: message.role, text, truncated: clipped });
  }

  const truncated = windowEnd < totalChars;
  const result = {
    id: turn.id,
    messages,
    truncated,
    totalChars,
    charOffset,
    nextCharOffset: truncated ? windowEnd : null,
  };

  if (includeActions) {
    const actions = extractTurnActions(turn, { includeDiffs, includeCommandOutput: true });
    result.actions = actions;
    result.summary = summarizeActions(actions);
  }
  return result;
}

function buildSnippet(text, terms) {
  const lower = text.toLowerCase();
  let firstIndex = -1;
  for (const term of terms) {
    const idx = lower.indexOf(term);
    if (idx !== -1 && (firstIndex === -1 || idx < firstIndex)) firstIndex = idx;
  }
  if (firstIndex === -1) return text.slice(0, 180);
  const start = Math.max(0, firstIndex - 60);
  const end = Math.min(text.length, firstIndex + 160);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < text.length ? '...' : '';
  return `${prefix}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${suffix}`;
}

export function searchTurnMatches(thread, turns, query, { includeActions = true, maxSnippets = 3 } = {}) {
  const phrase = String(query ?? '').trim().toLowerCase();
  if (!phrase) return { score: 0, matchCount: 0, snippets: [] };
  const terms = [...new Set(phrase.split(/\s+/).filter(Boolean))];

  let score = 0;
  let matchCount = 0;
  const snippets = [];

  function evaluateText(text, { turnId = null, source, weight }) {
    if (typeof text !== 'string' || !text) return;
    const lower = text.toLowerCase();
    let localHits = 0;
    if (lower.includes(phrase)) {
      localHits += 2;
      score += weight * 2;
    }
    for (const term of terms) {
      if (lower.includes(term)) {
        localHits += 1;
        score += weight;
      }
    }
    if (localHits > 0) {
      matchCount += localHits;
      if (snippets.length < maxSnippets) {
        snippets.push({ turnId, source, snippet: buildSnippet(text, [phrase, ...terms]) });
      }
    }
  }

  evaluateText(thread?.name, { turnId: null, source: 'title', weight: 5 });

  for (const turn of turns ?? []) {
    for (const message of extractTurnMessages(turn)) {
      evaluateText(message.text, {
        turnId: turn.id,
        source: message.role,
        weight: message.role === 'user' ? 3 : 2,
      });
    }
    if (includeActions) {
      for (const action of extractTurnActions(turn)) {
        if (action.type === 'fileChange') {
          const paths = (action.files ?? []).map(f => f.path).filter(Boolean).join('\n');
          evaluateText(paths, { turnId: turn.id, source: 'fileChange', weight: 3 });
        } else if (action.type === 'commandExecution') {
          evaluateText(action.command, { turnId: turn.id, source: 'commandExecution', weight: 2 });
        }
      }
    }
  }

  return { score, matchCount, snippets };
}
