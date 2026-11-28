import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

const DEFAULT_REQUEST_TIMEOUT_MS = 30000;
const DEFAULT_IDLE_TIMEOUT_MS = 300000;
const MAX_STDERR_LINES = 20;
const MAX_STDERR_LINE_LENGTH = 400;

function parsePositiveInt(value, fallback) {
  if (value === undefined || value === '') return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseNonNegativeInt(value, fallback) {
  if (value === undefined || value === '') return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function codexCommand(options = {}) {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const exists = options.existsSyncFn ?? existsSync;

  if (env.CODRAVITY_CODEX_BIN || env.CODEX_HISTORY_CODEX_BIN) {
    return [env.CODRAVITY_CODEX_BIN || env.CODEX_HISTORY_CODEX_BIN];
  }
  if (platform !== 'win32') return ['codex'];

  const targetTriple = arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
  const platformPkg = arch === 'arm64' ? 'codex-win32-arm64' : 'codex-win32-x64';

  const directories = (env.PATH ?? '').split(path.delimiter).map(directory => directory.replace(/^"|"$/g, ''));
  for (const directory of directories.filter(dir => path.isAbsolute(dir))) {
    const executable = path.join(directory, 'codex.exe');
    if (exists(executable)) return [executable];
    if (!exists(path.join(directory, 'codex.cmd'))) continue;

    // Prefer native vendor codex.exe directly so spawning with windowsHide: true avoids a visible console popup.
    const nativeCandidates = [
      path.join(directory, 'node_modules', '@openai', 'codex', 'node_modules', '@openai', platformPkg, 'vendor', targetTriple, 'bin', 'codex.exe'),
      path.join(directory, 'node_modules', '@openai', platformPkg, 'vendor', targetTriple, 'bin', 'codex.exe'),
      path.join(directory, 'node_modules', '@openai', 'codex', 'vendor', targetTriple, 'bin', 'codex.exe'),
    ];
    for (const candidate of nativeCandidates) {
      if (exists(candidate)) return [candidate];
    }

    const npmEntry = path.join(directory, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    if (exists(npmEntry)) return [process.execPath, npmEntry];
  }
  return ['codex.exe'];
}

export function connectCodex(options = {}) {
  const spawnFn = options.spawnFn ?? spawn;
  const resolvedCommand = options.command
    ? (Array.isArray(options.command) ? options.command : [options.command])
    : [...codexCommand(), 'app-server', '--listen', 'stdio://'];
  const [executable, ...spawnArgs] = resolvedCommand;
  const requestTimeoutMs = options.requestTimeoutMs ?? parsePositiveInt(
    process.env.CODRAVITY_REQUEST_TIMEOUT_MS || process.env.CODEX_HISTORY_REQUEST_TIMEOUT_MS,
    DEFAULT_REQUEST_TIMEOUT_MS,
  );
  const idleTimeoutMs = options.idleTimeoutMs ?? parseNonNegativeInt(
    process.env.CODRAVITY_IDLE_MS || process.env.CODEX_HISTORY_IDLE_MS,
    DEFAULT_IDLE_TIMEOUT_MS,
  );

  const spawnEnv = process.versions?.electron && executable === process.execPath
    ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    : process.env;

  const child = spawnFn(executable, spawnArgs, {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    env: spawnEnv,
  });

  const pending = new Map();
  const lines = createInterface({ input: child.stdout });
  const stderrLines = child.stderr ? createInterface({ input: child.stderr }) : null;
  const stderrBuffer = [];
  let nextId = 0;
  let failure;
  let idleTimer = null;

  function pushStderr(line) {
    const trimmed = String(line).trim();
    if (!trimmed) return;
    stderrBuffer.push(trimmed.slice(0, MAX_STDERR_LINE_LENGTH));
    if (stderrBuffer.length > MAX_STDERR_LINES) stderrBuffer.shift();
  }

  function getRecentStderr(limit = 6) {
    return stderrBuffer.slice(-limit);
  }

  function formatStderr() {
    const recent = getRecentStderr(6);
    return recent.length ? `\nCodex stderr:\n${recent.join('\n')}` : '';
  }

  function clearIdleTimer() {
    if (!idleTimer) return;
    clearTimeout(idleTimer);
    idleTimer = null;
  }

  function scheduleIdleTimer() {
    clearIdleTimer();
    if (failure || idleTimeoutMs <= 0 || pending.size > 0) return;
    idleTimer = setTimeout(() => {
      if (pending.size === 0) close(new Error('Codex App Server closed after idle timeout.'));
    }, idleTimeoutMs);
    idleTimer.unref?.();
  }

  function close(error = new Error('Codex App Server connection closed.')) {
    if (failure) return;
    failure = error;
    clearIdleTimer();
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    pending.clear();
    lines.close();
    stderrLines?.close();
    child.stdin?.destroy();
    child.kill();
  }

  function send(message) {
    if (failure) throw failure;
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  }

  function request(method, params) {
    return new Promise((resolve, reject) => {
      if (failure) return reject(failure);
      clearIdleTimer();
      const id = ++nextId;
      const timer = setTimeout(() => {
        close(new Error(`Codex App Server timed out on ${method}.${formatStderr()}`));
      }, requestTimeoutMs);
      pending.set(id, { resolve, reject, timer, method });
      try {
        send({ id, method, params });
      } catch (error) {
        clearTimeout(timer);
        pending.delete(id);
        reject(error);
        scheduleIdleTimer();
      }
    });
  }

  stderrLines?.on('line', pushStderr);
  child.stderr?.on('error', () => {});
  child.on('error', error => {
    close(new Error(`Could not start Codex (${error.code || 'process error'}). Set CODRAVITY_CODEX_BIN to the executable path.${formatStderr()}`));
  });
  child.on('close', code => {
    close(new Error(`Codex App Server exited (${code ?? 'signal'}).${formatStderr()}`));
  });
  child.stdin?.on('error', () => close(new Error(`Codex App Server stdin closed.${formatStderr()}`)));
  child.stdout?.on('error', () => close(new Error(`Codex App Server stdout closed.${formatStderr()}`)));

  lines.on('line', line => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      close(new Error(`Codex App Server returned invalid JSON.${formatStderr()}`));
      return;
    }
    if (!message || typeof message !== 'object') return;
    if (message.method) {
      if (message.id !== undefined) send({ id: message.id, error: { code: -32601, message: 'Unsupported server request' } });
      return;
    }
    const waiting = pending.get(message.id);
    if (!waiting) return;
    clearTimeout(waiting.timer);
    pending.delete(message.id);
    if (message.error) {
      const detail = message.error.message ? `: ${message.error.message}` : '';
      waiting.reject(new Error(`Codex App Server rejected ${waiting.method} (code ${message.error.code}${detail}).`));
    } else {
      waiting.resolve(message.result);
    }
    scheduleIdleTimer();
  });

  const ready = request('initialize', {
    clientInfo: { name: 'codravity', title: 'Codravity', version: '0.6.0' },
  }).then(() => {
    send({ method: 'initialized' });
    scheduleIdleTimer();
  });

  return {
    async request(method, params) {
      await ready;
      return request(method, params);
    },
    close,
    get closed() { return Boolean(failure); },
    getRecentStderr,
  };
}
