import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APP_RESOURCE_URI, createHistoryTools, handleRequest } from '../server.mjs';

const workspace = process.platform === 'win32' ? 'D:\\Project\\Example' : '/projects/example';
const otherWorkspace = process.platform === 'win32' ? 'D:\\Project\\Private' : '/projects/private';
const subWorkspace = process.platform === 'win32' ? 'D:\\Project\\Example\\packages\\web' : '/projects/example/packages/web';
const worktreeWorkspace = process.platform === 'win32' ? 'D:\\Project\\Example-wt' : '/projects/example-wt';

const thread = {
  id: 'thread-a',
  name: 'Fix export',
  cwd: workspace,
  updatedAt: Math.floor(Date.now() / 1000) - 60,
  createdAt: Math.floor(Date.now() / 1000) - 3600,
  source: 'vscode',
  gitInfo: { branch: 'main' },
};

const noGit = async () => ({ gitRoot: null, worktrees: [] });

test('MCP initializes with tools and resources and exposes all 9 tools with proper hints', async () => {
  const initialize = await handleRequest({ id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } });
  assert.equal(initialize.result.protocolVersion, '2025-11-25');
  assert.deepEqual(initialize.result.capabilities, { tools: {}, resources: {} });

  const list = await handleRequest({ id: 2, method: 'tools/list' });
  assert.deepEqual(list.result.tools.map(tool => tool.name), [
    'list_codex_sessions',
    'read_codex_session',
    'read_codex_turn',
    'search_codex_sessions',
    'list_recent_codex_projects',
    'open_codex_history',
    'check_codex_updates',
    'sync_codex_records',
    'read_synced_codex_memory',
  ]);
  for (const tool of list.result.tools) {
    if (tool.name === 'sync_codex_records') {
      assert.equal(tool.annotations.readOnlyHint, false);
      assert.equal(tool.annotations.idempotentHint, true);
    } else {
      assert.equal(tool.annotations.readOnlyHint, true);
    }
  }

  const uiTool = list.result.tools.find(tool => tool.name === 'open_codex_history');
  assert.equal(uiTool._meta.ui.resourceUri, APP_RESOURCE_URI);
  assert.deepEqual(uiTool._meta['com.google.antigravity/ui'].entrypoints, [
    { type: 'aux_pane', title: 'Codex History' },
    { type: 'global', title: 'Codex History' },
  ]);
});

test('resources/list and resources/read serve ui://codex-history/app.html and reject unknown URIs', async () => {
  const listRes = await handleRequest({ id: 10, method: 'resources/list' });
  assert.equal(listRes.result.resources.length, 1);
  assert.equal(listRes.result.resources[0].uri, APP_RESOURCE_URI);
  assert.equal(listRes.result.resources[0].mimeType, 'text/html;profile=mcp-app');

  const readRes = await handleRequest(
    { id: 11, method: 'resources/read', params: { uri: APP_RESOURCE_URI } },
    null,
    { readAppHtml: () => '<!DOCTYPE html><html><body>OK</body></html>' },
  );
  assert.equal(readRes.result.contents[0].mimeType, 'text/html;profile=mcp-app');
  assert.ok(readRes.result.contents[0].text.includes('OK'));

  const missingRes = await handleRequest({ id: 12, method: 'resources/read', params: { uri: 'ui://codex-history/missing.html' } });
  assert.equal(missingRes.error.code, -32002);
});

test('session listing passes the exact project filter and excludes private metadata', async () => {
  const tools = createHistoryTools(async (method, params) => {
    assert.equal(method, 'thread/list');
    assert.equal(params.cwd, workspace);
    return { data: [{ ...thread, preview: 'private chat text' }, { ...thread, id: 'thread-b', cwd: otherWorkspace }] };
  }, { resolveGitContext: noGit });
  const result = await tools.list_codex_sessions({ workspace });
  assert.deepEqual(result.sessions.map(session => [session.id, session.title]), [['thread-a', 'Fix export']]);
  assert.ok(!JSON.stringify(result).includes('private chat text'));
});

test('a session from another project is rejected before the transcript is fetched', async () => {
  const tools = createHistoryTools(async method => {
    assert.equal(method, 'thread/read');
    return { thread: { ...thread, cwd: otherWorkspace } };
  }, { resolveGitContext: noGit });
  await assert.rejects(tools.read_codex_session({ workspace, threadId: 'thread-a' }), /does not belong/);
});

test('an explicitly restricted workspace is checked before making any Codex request', async () => {
  const tools = createHistoryTools(async () => assert.fail('unexpected Codex request'), workspace);
  await assert.rejects(tools.list_codex_sessions({ workspace: otherWorkspace }), /configured workspace/);
});

test('reading returns bounded visible messages in order and excludes tool output by default', async () => {
  const tools = createHistoryTools(async method => {
    if (method === 'thread/read') return { thread };
    assert.equal(method, 'thread/turns/list');
    return {
      nextCursor: 'older-1',
      data: [
        { id: 'turn-2', items: [{ type: 'agentMessage', text: 'x'.repeat(6000) }] },
        {
          id: 'turn-1',
          items: [
            { type: 'userMessage', content: [{ type: 'text', text: 'Fix export' }, { type: 'localImage', path: '/private' }] },
            { type: 'commandExecution', command: 'npm test', status: 'completed', exitCode: 0, aggregatedOutput: 'hidden tool output' },
            { type: 'agentMessage', text: 'Export was fixed.' },
          ],
        },
      ],
    };
  }, { resolveGitContext: noGit });
  const result = await tools.read_codex_session({ workspace, threadId: 'thread-a' });
  assert.deepEqual(result.turns.map(turn => turn.id), ['turn-1', 'turn-2']);
  assert.deepEqual(result.turns[0].messages.map(message => message.text), ['Fix export', 'Export was fixed.']);
  assert.equal(result.turns[1].messages[0].truncated, true);
  assert.equal(result.nextCursor, 'older-1');
  assert.ok(!JSON.stringify(result).includes('hidden tool output'));
});

test('read_codex_session with includeActions extracts file changes, commands, mcpToolCall, webSearch and summary', async () => {
  const tools = createHistoryTools(async method => {
    if (method === 'thread/read') return { thread };
    return {
      data: [
        {
          id: 'turn-1',
          items: [
            { type: 'userMessage', content: [{ type: 'text', text: 'Run checks' }] },
            {
              type: 'fileChange',
              status: 'completed',
              changes: [
                { path: 'src/a.js', kind: { type: 'update', move_path: null }, diff: '+ok' },
                { path: 'src/b.js', kind: 'create' },
              ],
            },
            {
              type: 'fileChange',
              status: 'completed',
              changes: [{ path: 'src/a.js', kind: { type: 'update', move_path: null } }],
            },
            {
              type: 'commandExecution',
              command: 'npm test',
              cwd: workspace,
              status: 'failed',
              exitCode: 1,
              durationMs: 120,
              aggregatedOutput: 'Assertion failed in test',
            },
            { type: 'mcpToolCall', server: 'git', tool: 'status', status: 'completed' },
            { type: 'webSearch', query: 'node test runner' },
            { type: 'agentMessage', text: 'Tests failed.' },
          ],
        },
      ],
    };
  }, { resolveGitContext: noGit });

  const result = await tools.read_codex_session({ workspace, threadId: 'thread-a', includeActions: true });
  assert.deepEqual(result.summary, {
    filesChanged: ['src/a.js', 'src/b.js'],
    commandCount: 1,
    failedCommandCount: 1,
  });
  const actions = result.turns[0].actions;
  assert.equal(actions.length, 5);
  assert.equal(actions[0].files[0].kind, 'update');
  assert.equal(actions[0].files[1].kind, 'create');
  assert.equal(actions[1].files[0].kind, 'update');
  assert.equal(actions[2].outputExcerpt, 'Assertion failed in test');
  assert.equal(actions[3].type, 'mcpToolCall');
  assert.equal(actions[4].query, 'node test runner');
});

test('read_codex_turn locates a turn across pages and supports charOffset/maxChars paging', async () => {
  const longText = 'A'.repeat(150) + 'B'.repeat(150);
  const tools = createHistoryTools(async (method, params) => {
    if (method === 'thread/read') return { thread };
    if (!params.cursor) {
      return { nextCursor: 'page-2', data: [{ id: 'turn-2', items: [{ type: 'agentMessage', text: 'newer' }] }] };
    }
    return {
      nextCursor: null,
      data: [{
        id: 'turn-1',
        items: [
          { type: 'agentMessage', text: longText },
          { type: 'fileChange', status: 'completed', changes: [{ path: 'src/a.js', kind: 'update', diff: '@@ -1 +1 @@\n+hello' }] },
        ],
      }],
    };
  }, { resolveGitContext: noGit });

  const first = await tools.read_codex_turn({ workspace, threadId: 'thread-a', turnId: 'turn-1', charOffset: 0, maxChars: 150 });
  assert.equal(first.turn.id, 'turn-1');
  assert.equal(first.turn.messages[0].text, 'A'.repeat(150));
  assert.equal(first.turn.truncated, true);
  assert.equal(first.turn.nextCharOffset, 150);
  assert.equal(first.turn.actions[0].files[0].diff, '@@ -1 +1 @@\n+hello');

  const second = await tools.read_codex_turn({ workspace, threadId: 'thread-a', turnId: 'turn-1', charOffset: 150, maxChars: 150 });
  assert.equal(second.turn.messages[0].text, 'B'.repeat(150));
  assert.equal(second.turn.truncated, false);
  assert.equal(second.turn.nextCharOffset, null);
});

test('search_codex_sessions matches messages and actions and falls back if searchTerm is unsupported', async () => {
  const tools = createHistoryTools(async (method, params) => {
    if (method === 'thread/list') {
      if (params.searchTerm) throw new Error('unknown field searchTerm');
      return {
        data: [
          { ...thread, id: 'thread-1', name: 'UI polish', updatedAt: 100 },
          { ...thread, id: 'thread-2', name: 'Misc', updatedAt: 200 },
        ],
      };
    }
    if (params.threadId === 'thread-1') {
      return { data: [{ id: 't1', items: [{ type: 'agentMessage', text: 'Updated button spacing' }] }] };
    }
    return {
      data: [{
        id: 't2',
        items: [
          { type: 'userMessage', content: [{ type: 'text', text: 'Investigate ECONNREFUSED error' }] },
          { type: 'fileChange', status: 'completed', changes: [{ path: 'src/retry-client.mjs', kind: 'update' }] },
        ],
      }],
    };
  }, { resolveGitContext: noGit });

  const result = await tools.search_codex_sessions({ query: 'ECONNREFUSED', workspace });
  assert.equal(result.matches.length, 1);
  assert.equal(result.matches[0].id, 'thread-2');
  assert.ok(result.matches[0].snippets[0].snippet.includes('ECONNREFUSED'));

  const restricted = createHistoryTools(async () => assert.fail('unexpected call'), workspace);
  await assert.rejects(restricted.search_codex_sessions({ query: 'test', workspace: otherWorkspace }), /configured workspace/);
});

test('list_recent_codex_projects groups by workspace, filters by sinceDays, and respects lock', async () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const tools = createHistoryTools(async () => ({
    data: [
      { id: 't1', name: 'Recent A1', cwd: workspace, updatedAt: nowSec - 100 },
      { id: 't2', name: 'Recent A2', cwd: workspace, updatedAt: nowSec - 200 },
      { id: 't3', name: 'Old B', cwd: otherWorkspace, updatedAt: nowSec - (20 * 86400) },
      { id: 't4', name: 'Recent B', cwd: otherWorkspace, updatedAt: nowSec - 50 },
    ],
  }));

  const recent = await tools.list_recent_codex_projects({ sinceDays: 7 });
  assert.equal(recent.projects.length, 2);
  assert.equal(recent.projects[0].workspace, otherWorkspace);
  assert.equal(recent.projects[0].sessionCount, 1);
  assert.equal(recent.projects[1].workspace, workspace);
  assert.equal(recent.projects[1].sessionCount, 2);

  const locked = createHistoryTools(async (method, params) => {
    assert.equal(params.cwd, workspace);
    return { data: [{ id: 't1', name: 'Recent A1', cwd: workspace, updatedAt: nowSec - 100 }] };
  }, workspace);
  const lockedRes = await locked.list_recent_codex_projects();
  assert.equal(lockedRes.restrictedWorkspace, workspace);
  assert.equal(lockedRes.projects.length, 1);
});

test('open_codex_history works with empty arguments and returns content + structuredContent + updateStatus', async () => {
  const tools = createHistoryTools(async method => {
    if (method === 'thread/list') return { data: [thread] };
    throw new Error(`Unexpected method: ${method}`);
  }, {
    resolveGitContext: noGit,
    dataDir: process.platform === 'win32' ? 'Z:\\nonexistent-codex-history-test-dir' : '/nonexistent-codex-history-test-dir',
    codexHome: process.platform === 'win32' ? 'Z:\\nonexistent-codex-home-test-dir' : '/nonexistent-codex-home-test-dir',
  });

  const response = await handleRequest({
    id: 50,
    method: 'tools/call',
    params: { name: 'open_codex_history', arguments: {} },
  }, tools);

  assert.equal(response.result.isError, undefined);
  assert.equal(response.result.structuredContent.sessions.length, 1);
  assert.equal(response.result.structuredContent.projects.length, 1);
  assert.equal(response.result.structuredContent.updateStatus.hasUpdates, true);
  assert.equal(response.result.structuredContent.updateStatus.counts.newSessions, 1);
  assert.equal(JSON.parse(response.result.content[0].text).sessions[0].id, 'thread-a');
});

test('list_codex_sessions supports worktrees, subdirs, and nearbyWorkspaces fallback', async () => {
  const tools = createHistoryTools(async (method, params) => {
    assert.equal(method, 'thread/list');
    assert.equal(params.cwd, undefined);
    return {
      data: [
        { id: 'w1', name: 'Worktree work', cwd: worktreeWorkspace, updatedAt: 300 },
        { id: 's1', name: 'Subdir work', cwd: subWorkspace, updatedAt: 200 },
        { id: 'o1', name: 'Other', cwd: otherWorkspace, updatedAt: 100 },
      ],
    };
  }, {
    resolveGitContext: async () => ({ gitRoot: workspace, worktrees: [workspace, worktreeWorkspace] }),
  });

  const withWorktrees = await tools.list_codex_sessions({ workspace, includeWorktrees: true, includeSubdirs: false });
  assert.deepEqual(withWorktrees.sessions.map(s => s.id), ['w1']);

  const withSubdirs = await tools.list_codex_sessions({ workspace, includeWorktrees: true, includeSubdirs: true });
  assert.deepEqual(withSubdirs.sessions.map(s => s.id), ['w1', 's1']);

  const emptyTools = createHistoryTools(async () => ({
    data: [{ id: 's1', name: 'Subdir work', cwd: subWorkspace, updatedAt: 200 }],
  }), { resolveGitContext: noGit });
  const emptyRes = await emptyTools.list_codex_sessions({ workspace, includeWorktrees: false, includeSubdirs: false });
  assert.equal(emptyRes.sessions.length, 0);
  assert.equal(emptyRes.nearbyWorkspaces[0].workspace, subWorkspace);
  assert.equal(emptyRes.nearbyWorkspaces[0].relation, 'subdir');
});
