import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { connectCodex } from './codex-client.mjs';
import { createSyncService, resolveSyncPaths } from './sync.mjs';
import {
  searchTurnMatches,
  selectSingleTurn,
  selectTurns,
  sessionMetadata,
} from './turns.mjs';
import {
  buildWorkspaceMatcher,
  findNearbyWorkspaces,
  normalizeWorkspaceKey,
  parseWorkspace,
  resolveGitContext,
  sameWorkspace,
} from './workspace.mjs';

export const APP_RESOURCE_URI = 'ui://codex-history/app.html';
const APP_MIME_TYPE = 'text/html;profile=mcp-app';
const protocolVersions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const workspaceProperty = {
  type: 'string',
  maxLength: 4096,
  description: 'Absolute working directory of the current project.',
};
const optionalWorkspaceProperty = {
  type: 'string',
  maxLength: 4096,
  description: 'Optional absolute working directory of a project.',
};
const cursorProperty = {
  type: 'string',
  minLength: 1,
  maxLength: 4096,
  description: 'Opaque nextCursor from this tool.',
};
const includeWorktreesProperty = {
  type: 'boolean',
  default: true,
  description: 'Also match sibling Git worktrees or repository root of the project.',
};
const includeSubdirsProperty = {
  type: 'boolean',
  default: false,
  description: 'Also match sessions started in subdirectories of the project.',
};
const readOnly = { readOnlyHint: true, openWorldHint: false };
const readWriteIdempotent = { readOnlyHint: false, idempotentHint: true, openWorldHint: false };

const toolDefinitions = [
  {
    name: 'list_codex_sessions',
    description: 'List stored local Codex sessions for a project directory, most recently updated first. Includes optional Git worktree/subdir matching and nearby workspace hints when empty.',
    inputSchema: {
      type: 'object',
      properties: {
        workspace: workspaceProperty,
        limit: { type: 'integer', minimum: 1, maximum: 30, default: 10 },
        cursor: cursorProperty,
        archived: { type: 'boolean', default: false },
        includeWorktrees: includeWorktreesProperty,
        includeSubdirs: includeSubdirsProperty,
      },
      required: ['workspace'],
      additionalProperties: false,
    },
    annotations: readOnly,
  },
  {
    name: 'read_codex_session',
    description: 'Read user and assistant text from a selected Codex session in the same project. Optionally include structured file change and command execution summaries.',
    inputSchema: {
      type: 'object',
      properties: {
        workspace: workspaceProperty,
        threadId: { type: 'string', minLength: 1, maxLength: 200, description: 'Session id returned by list_codex_sessions.' },
        limit: { type: 'integer', minimum: 1, maximum: 12, default: 5 },
        cursor: cursorProperty,
        includeActions: { type: 'boolean', default: false, description: 'Include modified file paths, command statuses, and failure excerpts.' },
        includeWorktrees: includeWorktreesProperty,
        includeSubdirs: includeSubdirsProperty,
      },
      required: ['workspace', 'threadId'],
      additionalProperties: false,
    },
    annotations: readOnly,
  },
  {
    name: 'read_codex_turn',
    description: 'Read the full, untruncated content of a specific turn in a Codex session, with character-offset paging and file diffs.',
    inputSchema: {
      type: 'object',
      properties: {
        workspace: workspaceProperty,
        threadId: { type: 'string', minLength: 1, maxLength: 200, description: 'Session id.' },
        turnId: { type: 'string', minLength: 1, maxLength: 200, description: 'Turn id from read_codex_session.' },
        charOffset: { type: 'integer', minimum: 0, default: 0 },
        maxChars: { type: 'integer', minimum: 100, maximum: 60000, default: 24000 },
        includeActions: { type: 'boolean', default: true },
        includeDiffs: { type: 'boolean', default: true },
        includeWorktrees: includeWorktreesProperty,
        includeSubdirs: includeSubdirsProperty,
      },
      required: ['workspace', 'threadId', 'turnId'],
      additionalProperties: false,
    },
    annotations: readOnly,
  },
  {
    name: 'search_codex_sessions',
    description: 'Search local Codex sessions by keyword across titles, messages, changed file paths, and executed commands.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 500, description: 'Keywords or phrase to search.' },
        workspace: optionalWorkspaceProperty,
        archived: { type: 'boolean', default: false },
        includeWorktrees: includeWorktreesProperty,
        includeSubdirs: includeSubdirsProperty,
        includeActions: { type: 'boolean', default: true },
        limit: { type: 'integer', minimum: 1, maximum: 20, default: 8 },
        maxSessionsScanned: { type: 'integer', minimum: 1, maximum: 60, default: 25 },
      },
      required: ['query'],
      additionalProperties: false,
    },
    annotations: readOnly,
  },
  {
    name: 'list_recent_codex_projects',
    description: 'List recent projects and lightweight session summaries across local Codex history.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 30, default: 15 },
        sessionsPerProject: { type: 'integer', minimum: 1, maximum: 10, default: 3 },
        archived: { type: 'boolean', default: false },
        sinceDays: { type: 'number', minimum: 0.1, maximum: 3650, description: 'Only include sessions updated within the past N days.' },
      },
      additionalProperties: false,
    },
    annotations: readOnly,
  },
  {
    name: 'open_codex_history',
    description: 'Open the interactive Codex History browser UI to browse, search, preview, sync, and attach past Codex sessions.',
    inputSchema: {
      type: 'object',
      properties: {
        workspace: optionalWorkspaceProperty,
        query: { type: 'string', maxLength: 500 },
        threadId: { type: 'string', minLength: 1, maxLength: 200 },
        archived: { type: 'boolean', default: false },
      },
      additionalProperties: false,
    },
    annotations: readOnly,
    _meta: {
      ui: { resourceUri: APP_RESOURCE_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Codex History' },
          { type: 'global', title: 'Codex History' },
        ],
      },
    },
  },
  {
    name: 'check_codex_updates',
    description: 'Check local Codex memories and recent sessions for new or updated records since the last sync.',
    inputSchema: {
      type: 'object',
      properties: {
        workspace: optionalWorkspaceProperty,
        includeWorktrees: includeWorktreesProperty,
        includeSubdirs: includeSubdirsProperty,
        archived: { type: 'boolean', default: false },
        memoryLimit: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
        sessionLimit: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
      },
      additionalProperties: false,
    },
    annotations: readOnly,
  },
  {
    name: 'sync_codex_records',
    description: 'Batch-sync selected or all updated Codex memories and sessions into Antigravity plugin storage and memory rules.',
    inputSchema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          minItems: 1,
          maxItems: 100,
          items: {
            type: 'object',
            properties: {
              key: { type: 'string', minLength: 1, maxLength: 300 },
              kind: { type: 'string', enum: ['memory', 'session'] },
              threadId: { type: 'string', minLength: 1, maxLength: 200 },
              workspace: optionalWorkspaceProperty,
              updatedAt: { type: 'number' },
            },
            required: ['key', 'kind'],
            additionalProperties: false,
          },
        },
        syncAllUpdates: { type: 'boolean', default: false },
        workspace: optionalWorkspaceProperty,
        includeWorktrees: includeWorktreesProperty,
        includeSubdirs: includeSubdirsProperty,
        sessionDetail: { type: 'string', enum: ['summary', 'full'], default: 'summary' },
        writeGlobalRule: { type: 'boolean', default: true },
        writeWorkspaceRule: { type: 'boolean', default: false },
      },
      additionalProperties: false,
    },
    annotations: readWriteIdempotent,
  },
  {
    name: 'read_synced_codex_memory',
    description: 'Read the local synced Codex memory/session index or inspect a specific synced archive record.',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', minLength: 1, maxLength: 300 },
        workspace: optionalWorkspaceProperty,
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
      },
      additionalProperties: false,
    },
    annotations: readOnly,
  },
];

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function defaultReadAppHtml() {
  const htmlPath = process.env.CODEX_HISTORY_APP_HTML
    ? path.resolve(process.env.CODEX_HISTORY_APP_HTML)
    : path.join(__dirname, 'ui', 'app.html');
  return readFileSync(htmlPath, 'utf8');
}

function pageOptions(limit, cursor, maximum) {
  if (!Number.isInteger(limit) || limit < 1 || limit > maximum) throw new Error(`limit must be an integer between 1 and ${maximum}.`);
  if (cursor === undefined) return { limit };
  if (typeof cursor !== 'string' || !cursor.length || cursor.length > 4096) throw new Error('Invalid pagination cursor.');
  return { limit, cursor };
}

function validateId(value, label) {
  if (typeof value !== 'string' || !/^[a-z0-9_-]{1,200}$/i.test(value)) {
    throw new Error(`Invalid Codex ${label} id.`);
  }
}

function encodeScanCursor(rawCursor, offset) {
  return Buffer.from(JSON.stringify({ mode: 'scan', rawCursor: rawCursor ?? null, offset }), 'utf8').toString('base64url');
}

function decodeScanCursor(cursor) {
  if (cursor === undefined) return { rawCursor: undefined, offset: 0 };
  if (typeof cursor !== 'string' || !cursor.length || cursor.length > 4096) throw new Error('Invalid pagination cursor.');
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (!parsed || parsed.mode !== 'scan' || !Number.isInteger(parsed.offset) || parsed.offset < 0) {
      throw new Error('Invalid pagination cursor.');
    }
    if (parsed.rawCursor !== null && typeof parsed.rawCursor !== 'string') {
      throw new Error('Invalid pagination cursor.');
    }
    return { rawCursor: parsed.rawCursor ?? undefined, offset: parsed.offset };
  } catch {
    throw new Error('Invalid pagination cursor.');
  }
}

function toTimestampSeconds(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return value > 1e12 ? value / 1000 : value;
}

export function isMainModule(metaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  const resolveReal = target => {
    try {
      return realpathSync(target);
    } catch {
      return path.resolve(target);
    }
  };
  const selfPath = resolveReal(fileURLToPath(metaUrl));
  const entryPath = resolveReal(argv1);
  return process.platform === 'win32'
    ? selfPath.toLowerCase() === entryPath.toLowerCase()
    : selfPath === entryPath;
}

export function createHistoryTools(codexRequest, allowedWorkspaceOrOptions = process.env.CODEX_HISTORY_WORKSPACE) {
  const options = typeof allowedWorkspaceOrOptions === 'string' || allowedWorkspaceOrOptions === undefined
    ? { allowedWorkspace: allowedWorkspaceOrOptions }
    : allowedWorkspaceOrOptions;
  const allowed = options.allowedWorkspace ? parseWorkspace(options.allowedWorkspace) : undefined;
  const resolveGit = options.resolveGitContext ?? resolveGitContext;
  const paths = resolveSyncPaths({ ...options, defaultPluginRoot: __dirname });

  function scope(input) {
    const workspace = parseWorkspace(input);
    if (allowed && !sameWorkspace(workspace, allowed)) throw new Error('Only the configured workspace can be queried.');
    return workspace;
  }

  function isAllowedCandidate(candidate) {
    if (!allowed) return true;
    return sameWorkspace(candidate, allowed);
  }

  const syncService = createSyncService({
    codexRequest,
    paths,
    allowed,
    isAllowedCandidate,
    resolveGit,
  });

  async function createMatcher(workspace, { includeWorktrees = true, includeSubdirs = false } = {}) {
    if (typeof includeWorktrees !== 'boolean' || typeof includeSubdirs !== 'boolean') {
      throw new Error('includeWorktrees and includeSubdirs must be booleans.');
    }
    if (allowed) {
      return buildWorkspaceMatcher(workspace, { includeWorktrees: false, includeSubdirs: false });
    }
    const gitContext = includeWorktrees ? await resolveGit(workspace) : undefined;
    return buildWorkspaceMatcher(workspace, { includeWorktrees, includeSubdirs, gitContext });
  }

  async function listSessions({
    workspace: input,
    limit = 10,
    cursor,
    archived = false,
    includeWorktrees = true,
    includeSubdirs = false,
  }) {
    const workspace = scope(input);
    if (typeof archived !== 'boolean') throw new Error('archived must be a boolean.');
    if (!Number.isInteger(limit) || limit < 1 || limit > 30) {
      throw new Error('limit must be an integer between 1 and 30.');
    }
    const matcher = await createMatcher(workspace, { includeWorktrees, includeSubdirs });

    let sessions = [];
    let nextCursor = null;

    if (!matcher.needsClientScan) {
      const result = await codexRequest('thread/list', {
        ...pageOptions(limit, cursor, 30),
        cwd: workspace,
        sortKey: 'updated_at',
        archived,
      });
      sessions = (result.data ?? [])
        .filter(thread => matcher.matches(thread.cwd) && isAllowedCandidate(thread.cwd))
        .map(sessionMetadata);
      nextCursor = result.nextCursor ?? null;
    } else {
      const state = decodeScanCursor(cursor);
      let currentCursor = state.rawCursor;
      let startOffset = state.offset;
      const maxScanPages = 6;

      for (let pageIndex = 0; pageIndex < maxScanPages; pageIndex += 1) {
        const result = await codexRequest('thread/list', {
          limit: 30,
          sortKey: 'updated_at',
          archived,
          ...(currentCursor ? { cursor: currentCursor } : {}),
        });
        const items = result.data ?? [];
        for (let idx = startOffset; idx < items.length; idx += 1) {
          const thread = items[idx];
          if (!matcher.matches(thread.cwd) || !isAllowedCandidate(thread.cwd)) continue;
          sessions.push(sessionMetadata(thread));
          if (sessions.length >= limit) {
            const hasMoreInPage = idx + 1 < items.length;
            if (hasMoreInPage) {
              nextCursor = encodeScanCursor(currentCursor ?? null, idx + 1);
            } else if (result.nextCursor) {
              nextCursor = encodeScanCursor(result.nextCursor, 0);
            }
            break;
          }
        }
        if (sessions.length >= limit || !result.nextCursor) break;
        currentCursor = result.nextCursor;
        startOffset = 0;
      }
    }

    const response = { sessions, nextCursor };
    if (sessions.length === 0 && !cursor && !allowed) {
      try {
        const fallback = await codexRequest('thread/list', { limit: 50, sortKey: 'updated_at', archived });
        const nearby = findNearbyWorkspaces(fallback.data ?? [], workspace);
        if (nearby.length > 0) response.nearbyWorkspaces = nearby;
      } catch {
        // Ignore nearby lookup failures and return empty session list cleanly.
      }
    }
    return response;
  }

  async function readSession({
    workspace: input,
    threadId,
    limit = 5,
    cursor,
    includeActions = false,
    includeWorktrees = true,
    includeSubdirs = false,
  }) {
    const workspace = scope(input);
    validateId(threadId, 'session');
    if (typeof includeActions !== 'boolean') throw new Error('includeActions must be a boolean.');
    const page = pageOptions(limit, cursor, 12);
    const matcher = await createMatcher(workspace, { includeWorktrees, includeSubdirs });

    const { thread } = await codexRequest('thread/read', { threadId });
    if (!matcher.matches(thread?.cwd) || !isAllowedCandidate(thread?.cwd)) {
      throw new Error('This session does not belong to the requested workspace.');
    }

    const result = await codexRequest('thread/turns/list', {
      ...page,
      threadId,
      itemsView: 'full',
      sortDirection: 'desc',
    });
    return {
      session: sessionMetadata(thread),
      ...selectTurns(result.data ?? [], { includeActions }),
      nextCursor: result.nextCursor ?? null,
    };
  }

  async function readTurn({
    workspace: input,
    threadId,
    turnId,
    charOffset = 0,
    maxChars = 24000,
    includeActions = true,
    includeDiffs = true,
    includeWorktrees = true,
    includeSubdirs = false,
  }) {
    const workspace = scope(input);
    validateId(threadId, 'session');
    validateId(turnId, 'turn');
    if (!Number.isInteger(charOffset) || charOffset < 0) throw new Error('charOffset must be a non-negative integer.');
    if (!Number.isInteger(maxChars) || maxChars < 100 || maxChars > 60000) {
      throw new Error('maxChars must be an integer between 100 and 60000.');
    }
    if (typeof includeActions !== 'boolean' || typeof includeDiffs !== 'boolean') {
      throw new Error('includeActions and includeDiffs must be booleans.');
    }

    const matcher = await createMatcher(workspace, { includeWorktrees, includeSubdirs });
    const { thread } = await codexRequest('thread/read', { threadId });
    if (!matcher.matches(thread?.cwd) || !isAllowedCandidate(thread?.cwd)) {
      throw new Error('This session does not belong to the requested workspace.');
    }

    let turnCursor;
    let foundTurn = null;
    for (let pageIndex = 0; pageIndex < 20; pageIndex += 1) {
      const result = await codexRequest('thread/turns/list', {
        threadId,
        limit: 20,
        itemsView: 'full',
        sortDirection: 'desc',
        ...(turnCursor ? { cursor: turnCursor } : {}),
      });
      foundTurn = (result.data ?? []).find(turn => turn.id === turnId) ?? null;
      if (foundTurn || !result.nextCursor) break;
      turnCursor = result.nextCursor;
    }

    if (!foundTurn) throw new Error('Turn not found in this Codex session.');

    return {
      session: sessionMetadata(thread),
      turn: selectSingleTurn(foundTurn, { charOffset, maxChars, includeActions, includeDiffs }),
    };
  }

  async function searchSessions({
    query,
    workspace: input,
    archived = false,
    includeWorktrees = true,
    includeSubdirs = false,
    includeActions = true,
    limit = 8,
    maxSessionsScanned = 25,
  }) {
    if (typeof query !== 'string' || !query.trim() || query.length > 500) {
      throw new Error('query must be a non-empty string up to 500 characters.');
    }
    if (typeof archived !== 'boolean' || typeof includeActions !== 'boolean') {
      throw new Error('archived and includeActions must be booleans.');
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 20) {
      throw new Error('limit must be an integer between 1 and 20.');
    }
    if (!Number.isInteger(maxSessionsScanned) || maxSessionsScanned < 1 || maxSessionsScanned > 60) {
      throw new Error('maxSessionsScanned must be an integer between 1 and 60.');
    }

    const effectiveWorkspace = input !== undefined ? scope(input) : (allowed ?? null);
    const matcher = effectiveWorkspace
      ? await createMatcher(effectiveWorkspace, { includeWorktrees, includeSubdirs })
      : null;

    const candidatesMap = new Map();
    const addCandidate = thread => {
      if (!thread?.id) return;
      if (!isAllowedCandidate(thread.cwd)) return;
      if (matcher && !matcher.matches(thread.cwd)) return;
      if (!candidatesMap.has(thread.id)) candidatesMap.set(thread.id, thread);
    };

    const queryText = query.trim();
    const useServerCwdFilter = matcher && !matcher.needsClientScan ? { cwd: matcher.workspace } : {};

    try {
      const searchRes = await codexRequest('thread/list', {
        limit: Math.min(30, maxSessionsScanned),
        sortKey: 'updated_at',
        archived,
        searchTerm: queryText,
        ...useServerCwdFilter,
      });
      for (const thread of searchRes.data ?? []) addCandidate(thread);
    } catch {
      // Fallback gracefully when searchTerm is unsupported by an older Codex CLI.
    }

    let scanCursor;
    for (let pageIndex = 0; pageIndex < 3 && candidatesMap.size < maxSessionsScanned; pageIndex += 1) {
      const listRes = await codexRequest('thread/list', {
        limit: 30,
        sortKey: 'updated_at',
        archived,
        ...useServerCwdFilter,
        ...(scanCursor ? { cursor: scanCursor } : {}),
      });
      for (const thread of listRes.data ?? []) addCandidate(thread);
      if (!listRes.nextCursor) break;
      scanCursor = listRes.nextCursor;
    }

    const candidates = [...candidatesMap.values()].slice(0, maxSessionsScanned);
    const matches = [];

    for (let idx = 0; idx < candidates.length; idx += 4) {
      const batch = candidates.slice(idx, idx + 4);
      const batchResults = await Promise.all(batch.map(async thread => {
        try {
          const turnsRes = await codexRequest('thread/turns/list', {
            threadId: thread.id,
            limit: 12,
            itemsView: 'full',
            sortDirection: 'desc',
          });
          const match = searchTurnMatches(thread, turnsRes.data ?? [], queryText, { includeActions });
          if (match.score <= 0) return null;
          return {
            ...sessionMetadata(thread),
            score: match.score,
            matchCount: match.matchCount,
            snippets: match.snippets,
          };
        } catch {
          return null;
        }
      }));
      for (const item of batchResults) {
        if (item) matches.push(item);
      }
    }

    matches.sort((a, b) => b.score - a.score || (b.updatedAt ?? 0) - (a.updatedAt ?? 0));

    return {
      query: queryText,
      workspace: effectiveWorkspace,
      scannedCount: candidates.length,
      matches: matches.slice(0, limit),
    };
  }

  async function listRecentProjects({
    limit = 15,
    sessionsPerProject = 3,
    archived = false,
    sinceDays,
  } = {}) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 30) {
      throw new Error('limit must be an integer between 1 and 30.');
    }
    if (!Number.isInteger(sessionsPerProject) || sessionsPerProject < 1 || sessionsPerProject > 10) {
      throw new Error('sessionsPerProject must be an integer between 1 and 10.');
    }
    if (typeof archived !== 'boolean') throw new Error('archived must be a boolean.');
    if (sinceDays !== undefined && (typeof sinceDays !== 'number' || !Number.isFinite(sinceDays) || sinceDays <= 0)) {
      throw new Error('sinceDays must be a positive number.');
    }

    const cutoffSeconds = sinceDays !== undefined ? (Date.now() / 1000) - (sinceDays * 86400) : null;
    const grouped = new Map();
    let cursor;

    for (let pageIndex = 0; pageIndex < 4; pageIndex += 1) {
      const result = await codexRequest('thread/list', {
        limit: 25,
        sortKey: 'updated_at',
        archived,
        ...(allowed ? { cwd: allowed } : {}),
        ...(cursor ? { cursor } : {}),
      });
      for (const thread of result.data ?? []) {
        if (typeof thread?.cwd !== 'string' || !path.isAbsolute(thread.cwd)) continue;
        if (!isAllowedCandidate(thread.cwd)) continue;
        const updatedSeconds = toTimestampSeconds(thread.updatedAt);
        if (cutoffSeconds !== null && updatedSeconds < cutoffSeconds) continue;

        const resolvedCwd = path.resolve(thread.cwd);
        const key = normalizeWorkspaceKey(resolvedCwd);
        let group = grouped.get(key);
        if (!group) {
          group = {
            workspace: resolvedCwd,
            sessionCount: 0,
            latestUpdatedAt: thread.updatedAt ?? 0,
            sessions: [],
          };
          grouped.set(key, group);
        }
        group.sessionCount += 1;
        if ((thread.updatedAt ?? 0) > group.latestUpdatedAt) {
          group.latestUpdatedAt = thread.updatedAt ?? 0;
        }
        if (group.sessions.length < sessionsPerProject) {
          group.sessions.push(sessionMetadata(thread));
        }
      }
      if (!result.nextCursor) break;
      cursor = result.nextCursor;
    }

    const projects = [...grouped.values()]
      .sort((a, b) => (b.latestUpdatedAt ?? 0) - (a.latestUpdatedAt ?? 0))
      .slice(0, limit);

    return {
      restrictedWorkspace: allowed ?? null,
      projects,
    };
  }

  async function openHistory({ workspace: input, query, threadId, archived = false } = {}) {
    if (typeof archived !== 'boolean') throw new Error('archived must be a boolean.');
    if (query !== undefined && (typeof query !== 'string' || query.length > 500)) {
      throw new Error('query must be a string up to 500 characters.');
    }
    if (threadId !== undefined) validateId(threadId, 'session');

    const effectiveWorkspace = input !== undefined ? scope(input) : (allowed ?? null);
    const trimmedQuery = typeof query === 'string' ? query.trim() : '';

    const projectsResult = await listRecentProjects({ limit: 20, sessionsPerProject: 1, archived });
    let sessions = [];
    let nextCursor = null;

    if (trimmedQuery) {
      const searchResult = await searchSessions({
        query: trimmedQuery,
        ...(effectiveWorkspace ? { workspace: effectiveWorkspace } : {}),
        archived,
        limit: 15,
      });
      sessions = searchResult.matches;
    } else if (effectiveWorkspace) {
      const listResult = await listSessions({
        workspace: effectiveWorkspace,
        limit: 20,
        archived,
      });
      sessions = listResult.sessions;
      nextCursor = listResult.nextCursor;
    } else {
      const listResult = await codexRequest('thread/list', {
        limit: 25,
        sortKey: 'updated_at',
        archived,
      });
      sessions = (listResult.data ?? [])
        .filter(thread => isAllowedCandidate(thread.cwd))
        .map(sessionMetadata);
      nextCursor = listResult.nextCursor ?? null;
    }

    let initialSession = null;
    if (threadId) {
      const matchedSession = sessions.find(session => session.id === threadId);
      let targetWorkspace = effectiveWorkspace ?? matchedSession?.workspace ?? null;
      if (!targetWorkspace) {
        const readRes = await codexRequest('thread/read', { threadId });
        if (readRes?.thread?.cwd && isAllowedCandidate(readRes.thread.cwd)) {
          targetWorkspace = readRes.thread.cwd;
        }
      }
      if (targetWorkspace) {
        initialSession = await readSession({
          workspace: targetWorkspace,
          threadId,
          limit: 5,
          includeActions: true,
        });
      }
    }

    const updateStatus = await syncService.check_codex_updates({
      ...(effectiveWorkspace ? { workspace: effectiveWorkspace } : {}),
      archived,
    });

    return {
      workspace: effectiveWorkspace,
      restrictedWorkspace: allowed ?? null,
      query: trimmedQuery,
      archived,
      selectedThreadId: threadId ?? null,
      projects: projectsResult.projects,
      sessions,
      initialSession,
      nextCursor,
      updateStatus,
    };
  }

  return {
    list_codex_sessions: listSessions,
    read_codex_session: readSession,
    read_codex_turn: readTurn,
    search_codex_sessions: searchSessions,
    list_recent_codex_projects: listRecentProjects,
    open_codex_history: openHistory,
    ...syncService,
  };
}

export async function handleRequest(message, tools, options = {}) {
  const id = message?.id;
  const envelope = { jsonrpc: '2.0', id: id ?? null };
  if (!message || typeof message !== 'object' || typeof message.method !== 'string') {
    return { ...envelope, error: { code: -32600, message: 'Invalid request' } };
  }
  if (id === undefined) return undefined;

  const readAppHtml = options.readAppHtml ?? defaultReadAppHtml;
  const { method, params } = message;
  let result;

  switch (method) {
    case 'initialize':
      result = {
        protocolVersion: protocolVersions.includes(params?.protocolVersion) ? params.protocolVersion : protocolVersions[0],
        serverInfo: { name: 'codex-history', version: '0.3.0' },
        capabilities: { tools: {}, resources: {} },
      };
      break;
    case 'ping':
      result = {};
      break;
    case 'tools/list':
      result = { tools: toolDefinitions };
      break;
    case 'resources/list':
      result = {
        resources: [
          {
            uri: APP_RESOURCE_URI,
            name: 'Codex History Browser',
            description: 'Interactive local Codex session browser and handoff viewer.',
            mimeType: APP_MIME_TYPE,
            _meta: { ui: { prefersBorder: false } },
          },
        ],
      };
      break;
    case 'resources/read': {
      const uri = params?.uri;
      if (uri !== APP_RESOURCE_URI) {
        return { ...envelope, error: { code: -32002, message: `Resource not found: ${uri ?? ''}` } };
      }
      try {
        const html = readAppHtml();
        result = {
          contents: [
            {
              uri: APP_RESOURCE_URI,
              mimeType: APP_MIME_TYPE,
              text: html,
              _meta: { ui: { prefersBorder: false } },
            },
          ],
        };
      } catch (error) {
        return { ...envelope, error: { code: -32603, message: `Failed to read MCP App UI: ${error.message}` } };
      }
      break;
    }
    case 'tools/call': {
      const definition = toolDefinitions.find(tool => tool.name === params?.name);
      if (!definition) return { ...envelope, error: { code: -32602, message: 'Unknown tool' } };
      try {
        const args = params.arguments ?? {};
        if (typeof args !== 'object' || Array.isArray(args) || Object.keys(args).some(key => !Object.hasOwn(definition.inputSchema.properties, key))) {
          throw new Error('Invalid tool arguments.');
        }
        const data = await tools[definition.name](args);
        result = {
          content: [{ type: 'text', text: JSON.stringify(data) }],
          structuredContent: data,
        };
      } catch (error) {
        result = { isError: true, content: [{ type: 'text', text: error.message }] };
      }
      break;
    }
    default:
      return { ...envelope, error: { code: -32601, message: 'Method not found' } };
  }

  return { ...envelope, result };
}

function parseCliArgs(argv) {
  const parsed = {};
  for (const arg of argv) {
    if (arg.startsWith('--data-dir=')) parsed.dataDir = arg.slice('--data-dir='.length);
    else if (arg.startsWith('--plugin-root=')) parsed.pluginRoot = arg.slice('--plugin-root='.length);
  }
  return parsed;
}

function run() {
  let client;
  let stdinClosed = false;
  let inFlight = 0;
  const cli = parseCliArgs(process.argv.slice(2));
  const tools = createHistoryTools((method, params) => {
    if (!client || client.closed) client = connectCodex();
    return client.request(method, params);
  }, {
    allowedWorkspace: process.env.CODEX_HISTORY_WORKSPACE,
    ...(cli.dataDir ? { dataDir: cli.dataDir } : {}),
    ...(cli.pluginRoot ? { pluginRoot: cli.pluginRoot } : {}),
  });
  const input = createInterface({ input: process.stdin });
  const send = response => process.stdout.write(`${JSON.stringify(response)}\n`);
  input.on('line', async line => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    inFlight += 1;
    try {
      const response = await handleRequest(message, tools);
      if (response) send(response);
    } finally {
      inFlight -= 1;
      if (stdinClosed && inFlight === 0) client?.close();
    }
  });
  input.on('close', () => {
    stdinClosed = true;
    if (inFlight === 0) client?.close();
  });
}

if (isMainModule(import.meta.url)) run();
