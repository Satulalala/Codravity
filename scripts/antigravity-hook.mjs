import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX_LOG_BYTES = 2 * 1024 * 1024;
const EDIT_TOOL_NAMES = new Set([
  'edit_file',
  'write_file',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
]);

function isIgnoredGeneratedFile(filePath) {
  const norm = String(filePath || '').replace(/\\/g, '/');
  return (
    norm.includes('/.agent-sync/')
    || norm.endsWith('/.agent-sync')
    || norm.includes('/.agents/rules/codravity-handoff.md')
    || norm.includes('/.agents/rules/codex-history-memory.md')
    || norm.includes('/.agents/skills/agent-sync/')
  );
}

function extractEditedFiles(toolCall) {
  const name = toolCall?.name;
  if (!EDIT_TOOL_NAMES.has(name)) return [];
  const args = toolCall?.args;
  if (!args || typeof args !== 'object') return [];
  const raw = args.Path || args.TargetFile || args.AbsolutePath || args.path || args.filePath;
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const resolved = path.isAbsolute(raw) ? path.resolve(raw) : raw.trim();
  return isIgnoredGeneratedFile(resolved) ? [] : [resolved];
}

function trimLogIfOversized(logPath) {
  try {
    if (!existsSync(logPath)) return;
    const stat = statSync(logPath);
    if (stat.size <= MAX_LOG_BYTES) return;
    const lines = readFileSync(logPath, 'utf8').split(/\r?\n/).filter(Boolean);
    const kept = lines.slice(-600);
    writeFileSync(logPath, kept.join('\n') + '\n', 'utf8');
  } catch {
    // Never fail hook execution on log rotation.
  }
}

export function processHookPayload(rawStdin, options = {}) {
  const trimmed = String(rawStdin ?? '').trim();
  if (!trimmed) return { recorded: false };

  let payload;
  try {
    payload = JSON.parse(trimmed);
  } catch {
    return { recorded: false };
  }

  const dataDir = path.resolve(
    options.dataDir
      || process.env.CODRAVITY_DATA_DIR
      || path.join(os.homedir(), '.codravity'),
  );

  const eventName = payload.hookEventName || 'Unknown';
  const toolName = payload.toolCall?.name || null;
  const editedFiles = extractEditedFiles(payload.toolCall);
  const commandLine = toolName === 'run_command' && payload.toolCall?.args?.CommandLine
    ? String(payload.toolCall.args.CommandLine).slice(0, 300)
    : null;

  // For PostToolUse edits, skip if only generated handoff/rule files were touched.
  if (eventName === 'PostToolUse' && EDIT_TOOL_NAMES.has(toolName) && editedFiles.length === 0) {
    return { recorded: false, ignored: true };
  }

  const record = {
    timestampMs: Date.now(),
    hookEventName: eventName,
    conversationId: payload.conversationId || null,
    workspacePaths: Array.isArray(payload.workspacePaths) ? payload.workspacePaths : [],
    cwd: payload.cwd || null,
    transcriptPath: payload.transcriptPath || null,
    lastUserInput: typeof payload.lastUserInput === 'string' ? payload.lastUserInput.slice(0, 400) : '',
    toolName,
    editedFiles,
    commandLine,
    error: payload.error ? String(payload.error).slice(0, 240) : null,
    terminationReason: payload.terminationReason || null,
  };

  mkdirSync(dataDir, { recursive: true });
  const logPath = path.join(dataDir, 'antigravity-events.jsonl');
  trimLogIfOversized(logPath);
  appendFileSync(logPath, `${JSON.stringify(record)}\n`, 'utf8');
  return { recorded: true, logPath, record };
}

function main() {
  try {
    const input = readFileSync(0, 'utf8');
    processHookPayload(input);
  } catch {
    // Hook must stay fail-safe so it never blocks Antigravity.
  }
  process.stdout.write('{}\n');
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isEntry) main();
