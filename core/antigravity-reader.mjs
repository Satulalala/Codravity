import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWorkspaceMatcher, normalizeWorkspaceKey, sameWorkspace } from '../workspace.mjs';

const EDIT_TOOL_NAMES = new Set([
  'edit_file',
  'write_file',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
]);

const MAX_TRANSCRIPT_CACHE_ENTRIES = 120;
const transcriptParseCache = new Map();
const hookEventsCache = new Map();

function cloneTranscriptRecord(rec) {
  return {
    ...rec,
    userMessages: [...rec.userMessages],
    filesChanged: [...rec.filesChanged],
    commands: [...rec.commands],
  };
}

/**
 * Decode a file:// URI (including Windows percent-encoded drive colons) into a local absolute path.
 */
export function decodeFileUriToPath(uri) {
  if (typeof uri !== 'string' || !uri.startsWith('file://')) return null;
  try {
    const filePath = fileURLToPath(uri);
    return path.resolve(filePath);
  } catch {
    return null;
  }
}

/**
 * Discover registered Antigravity projects from ~/.gemini/config/projects/*.json.
 */
export function discoverAntigravityProjects({
  geminiConfigDir = path.join(os.homedir(), '.gemini', 'config'),
} = {}) {
  const projectsDir = path.join(geminiConfigDir, 'projects');
  if (!existsSync(projectsDir)) return [];

  const results = [];
  const seen = new Set();
  let files = [];
  try {
    files = readdirSync(projectsDir, { withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name.endsWith('.json'));
  } catch {
    return [];
  }

  for (const entry of files) {
    const fullPath = path.join(projectsDir, entry.name);
    try {
      const data = JSON.parse(readFileSync(fullPath, 'utf8'));
      const resources = data?.projectResources?.resources;
      if (!Array.isArray(resources)) continue;
      for (const res of resources) {
        const uri = res?.gitFolder?.folderUri || res?.localFolder?.folderUri || res?.folderUri;
        const workspace = decodeFileUriToPath(uri);
        if (!workspace || !existsSync(workspace)) continue;
        const key = normalizeWorkspaceKey(workspace);
        if (seen.has(key)) continue;
        seen.add(key);
        results.push({
          id: data.id || path.basename(entry.name, '.json'),
          name: data.name || path.basename(workspace),
          workspace,
          defaultBranch: res?.gitFolder?.defaultBranch || null,
          source: 'antigravity',
        });
      }
    } catch {
      // Skip malformed project config files.
    }
  }
  return results;
}

/**
 * Read captured Antigravity hook events from ${dataDir}/antigravity-events.jsonl.
 */
export function readHookEvents({
  dataDir = process.env.CODRAVITY_DATA_DIR || path.join(os.homedir(), '.codravity'),
  workspace = null,
  gitContext = null,
  limit = 200,
} = {}) {
  const eventsPath = path.join(dataDir, 'antigravity-events.jsonl');
  if (!existsSync(eventsPath)) {
    hookEventsCache.delete(eventsPath);
    return [];
  }

  let parsedAll;
  try {
    const stat = statSync(eventsPath);
    const cached = hookEventsCache.get(eventsPath);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      parsedAll = cached.events;
    } else {
      const lines = readFileSync(eventsPath, 'utf8').split(/\r?\n/).filter(Boolean);
      parsedAll = [];
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        try {
          parsedAll.push(JSON.parse(lines[i]));
        } catch {
          // Skip malformed JSONL lines.
        }
      }
      hookEventsCache.set(eventsPath, { mtimeMs: stat.mtimeMs, size: stat.size, events: parsedAll });
    }
  } catch {
    return [];
  }

  if (!workspace) {
    return parsedAll.slice(0, limit);
  }

  const matcher = buildWorkspaceMatcher(workspace, { includeWorktrees: true, includeSubdirs: true, gitContext });
  const events = [];
  for (let i = 0; i < parsedAll.length && events.length < limit; i += 1) {
    const ev = parsedAll[i];
    const paths = [
      ...(Array.isArray(ev.workspacePaths) ? ev.workspacePaths : []),
      ...(ev.cwd ? [ev.cwd] : []),
    ].filter(p => typeof p === 'string' && path.isAbsolute(p));
    const matchesWs = paths.some(p => matcher.matches(p));
    const matchesFile = Array.isArray(ev.editedFiles)
      && ev.editedFiles.some(f => typeof f === 'string' && path.isAbsolute(f) && matcher.matches(f));
    if (matchesWs || matchesFile) events.push(ev);
  }
  return events;
}

function extractUserRequestText(raw) {
  if (typeof raw !== 'string') return '';
  const match = raw.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
  return (match ? match[1] : raw).replace(/\s+/g, ' ').trim();
}

function extractToolFilePaths(toolCall) {
  const args = toolCall?.args;
  if (!args || typeof args !== 'object') return [];
  const raw = args.Path || args.TargetFile || args.AbsolutePath || args.path || args.filePath;
  if (typeof raw === 'string' && path.isAbsolute(raw)) return [path.resolve(raw)];
  return [];
}

/**
 * Parse an Antigravity conversation transcript JSONL file (preferring transcript_full.jsonl).
 */
export function parseAntigravityTranscript(transcriptPath, { maxBytes = 2 * 1024 * 1024 } = {}) {
  if (!transcriptPath || !existsSync(transcriptPath)) return null;
  let stat;
  try {
    stat = statSync(transcriptPath);
    if (!stat.isFile() || stat.size > maxBytes) return null;
  } catch {
    return null;
  }

  const cached = transcriptParseCache.get(transcriptPath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size && cached.maxBytes === maxBytes) {
    return cloneTranscriptRecord(cached.value);
  }

  const lines = readFileSync(transcriptPath, 'utf8').split(/\r?\n/).filter(Boolean);
  const filesSet = new Set();
  const commands = [];
  const userMessages = [];
  let lastAssistantText = '';
  let updatedAtMs = stat.mtimeMs;

  for (const line of lines) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }

    if (entry.created_at) {
      const parsed = Date.parse(entry.created_at);
      if (Number.isFinite(parsed) && parsed > updatedAtMs) updatedAtMs = parsed;
    }

    if (entry.type === 'USER_INPUT' && entry.content) {
      const txt = extractUserRequestText(typeof entry.content === 'string' ? entry.content : JSON.stringify(entry.content));
      if (txt) userMessages.push(txt);
    } else if (entry.type === 'PLANNER_RESPONSE') {
      if (typeof entry.content === 'string' && entry.content.trim()) {
        lastAssistantText = entry.content.trim();
      }
      if (Array.isArray(entry.tool_calls)) {
        for (const call of entry.tool_calls) {
          if (EDIT_TOOL_NAMES.has(call?.name)) {
            for (const fp of extractToolFilePaths(call)) filesSet.add(fp);
          } else if (call?.name === 'run_command' && call?.args?.CommandLine) {
            commands.push(String(call.args.CommandLine).slice(0, 240));
          }
        }
      }
    }
  }

  const conversationId = path.basename(path.dirname(path.dirname(path.dirname(transcriptPath))));
  const title = userMessages[0]?.slice(0, 140) || `Antigravity 会话 ${conversationId.slice(0, 8)}`;

  const value = {
    id: conversationId,
    agent: 'antigravity',
    title,
    updatedAt: Math.floor(updatedAtMs / 1000),
    userMessages,
    lastUserInput: userMessages[userMessages.length - 1] || '',
    summaryExcerpt: lastAssistantText.replace(/\s+/g, ' ').slice(0, 420),
    filesChanged: [...filesSet],
    commands: commands.slice(-8),
    transcriptPath,
  };

  if (transcriptParseCache.size >= MAX_TRANSCRIPT_CACHE_ENTRIES) {
    const oldestKey = transcriptParseCache.keys().next().value;
    if (oldestKey !== undefined) transcriptParseCache.delete(oldestKey);
  }
  transcriptParseCache.set(transcriptPath, {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    maxBytes,
    value,
  });

  return cloneTranscriptRecord(value);
}

/**
 * List Antigravity sessions for a workspace by combining Hook events and brain transcripts.
 */
export function listAntigravitySessions({
  dataDir = process.env.CODRAVITY_DATA_DIR || path.join(os.homedir(), '.codravity'),
  brainDir = path.join(os.homedir(), '.gemini', 'antigravity', 'brain'),
  workspace = null,
  gitContext = null,
  limit = 15,
} = {}) {
  const matcher = workspace
    ? buildWorkspaceMatcher(workspace, { includeWorktrees: true, includeSubdirs: true, gitContext })
    : null;

  const hookEvents = readHookEvents({ dataDir, workspace, gitContext, limit: 300 });
  const byConv = new Map();

  for (const ev of hookEvents) {
    const convId = ev.conversationId;
    if (!convId) continue;
    let rec = byConv.get(convId);
    if (!rec) {
      rec = {
        id: convId,
        agent: 'antigravity',
        title: (ev.lastUserInput || '').replace(/\s+/g, ' ').trim().slice(0, 140) || `Antigravity 会话 ${convId.slice(0, 8)}`,
        workspace: (Array.isArray(ev.workspacePaths) && ev.workspacePaths[0]) || ev.cwd || workspace || null,
        updatedAt: Math.floor((ev.timestampMs || Date.now()) / 1000),
        lastUserInput: ev.lastUserInput || '',
        summaryExcerpt: '',
        filesChanged: new Set(),
        commands: [],
        transcriptPath: ev.transcriptPath || null,
        hookEventCount: 0,
      };
      byConv.set(convId, rec);
    }
    rec.hookEventCount += 1;
    const evTs = Math.floor((ev.timestampMs || 0) / 1000);
    if (evTs > rec.updatedAt) rec.updatedAt = evTs;
    if (!rec.lastUserInput && ev.lastUserInput) {
      rec.lastUserInput = ev.lastUserInput;
      rec.title = ev.lastUserInput.replace(/\s+/g, ' ').trim().slice(0, 140);
    }
    if (Array.isArray(ev.editedFiles)) {
      for (const f of ev.editedFiles) rec.filesChanged.add(path.resolve(f));
    }
    if (ev.commandLine) rec.commands.push(ev.commandLine);
    if (!rec.transcriptPath && ev.transcriptPath) rec.transcriptPath = ev.transcriptPath;
  }

  // Enrich hook-tracked sessions with parsed transcript summaries/files if present.
  for (const rec of byConv.values()) {
    const fullPath = rec.transcriptPath
      ? rec.transcriptPath.replace(/transcript\.jsonl$/i, 'transcript_full.jsonl')
      : path.join(brainDir, rec.id, '.system_generated', 'logs', 'transcript_full.jsonl');
    const candidate = existsSync(fullPath)
      ? fullPath
      : (rec.transcriptPath || path.join(brainDir, rec.id, '.system_generated', 'logs', 'transcript.jsonl'));
    const parsed = parseAntigravityTranscript(candidate);
    if (parsed) {
      if (parsed.title && rec.title.startsWith('Antigravity 会话')) rec.title = parsed.title;
      if (parsed.summaryExcerpt) rec.summaryExcerpt = parsed.summaryExcerpt;
      if (parsed.updatedAt > rec.updatedAt) rec.updatedAt = parsed.updatedAt;
      for (const f of parsed.filesChanged) rec.filesChanged.add(f);
      if (parsed.commands.length && rec.commands.length === 0) rec.commands = parsed.commands;
      rec.transcriptPath = parsed.transcriptPath;
    }
  }

  // Fallback scan recent brain conversations so historical Antigravity sessions also show up.
  if (existsSync(brainDir)) {
    let dirs = [];
    try {
      dirs = readdirSync(brainDir, { withFileTypes: true })
        .filter(d => d.isDirectory() && d.name !== 'tempmediaStorage' && !byConv.has(d.name))
        .map(d => {
          const dirPath = path.join(brainDir, d.name);
          return { id: d.name, dirPath, mtimeMs: statSync(dirPath).mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs)
        .slice(0, 20);
    } catch {
      dirs = [];
    }

    for (const d of dirs) {
      const fullLog = path.join(d.dirPath, '.system_generated', 'logs', 'transcript_full.jsonl');
      const compactLog = path.join(d.dirPath, '.system_generated', 'logs', 'transcript.jsonl');
      const targetLog = existsSync(fullLog) ? fullLog : compactLog;
      const parsed = parseAntigravityTranscript(targetLog);
      if (!parsed) continue;
      if (matcher) {
        const matchesEdited = parsed.filesChanged.some(fp => matcher.matches(fp));
        if (!matchesEdited) continue;
      }
      byConv.set(d.id, {
        ...parsed,
        workspace: workspace || null,
        filesChanged: new Set(parsed.filesChanged),
        hookEventCount: 0,
      });
    }
  }

  return [...byConv.values()]
    .map(rec => ({
      ...rec,
      filesChanged: [...rec.filesChanged],
      commands: [...new Set(rec.commands)].slice(-8),
    }))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, limit);
}

/**
 * Normalize an arbitrary file path to a forward-slash relative path inside workspace if possible.
 */
export function toWorkspaceRelativePath(filePath, workspace) {
  if (typeof filePath !== 'string' || !filePath) return null;
  const resolvedWs = workspace ? path.resolve(workspace) : null;
  if (!path.isAbsolute(filePath)) {
    return filePath.replace(/\\/g, '/').replace(/^\.\//, '');
  }
  const resolvedFile = path.resolve(filePath);
  if (!resolvedWs) return resolvedFile.replace(/\\/g, '/');
  if (sameWorkspace(resolvedFile, resolvedWs)) return '.';
  const rel = path.relative(resolvedWs, resolvedFile);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return rel.replace(/\\/g, '/');
}
