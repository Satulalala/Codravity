import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const desktopRoot = path.join(repoRoot, 'desktop');
const distDir = path.join(desktopRoot, 'dist');
const stageDir = path.join(desktopRoot, 'stage');

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', chunk => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function runCommand(command, args, cwd) {
  const res = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    windowsHide: true,
    shell: process.platform === 'win32' && command.endsWith('.cmd'),
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} exited with code ${res.status}`);
  }
}

async function main() {
  const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  const version = pkg.version || '0.5.0';

  rmSync(distDir, { recursive: true, force: true });
  rmSync(stageDir, { recursive: true, force: true });

  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  runCommand(npmCmd, ['--prefix', 'desktop', 'run', 'build:exe'], repoRoot);

  const portableName = `Codravity-${version}-win-x64-portable.exe`;
  const portablePath = path.join(distDir, portableName);
  const unpackedDir = path.join(distDir, 'win-unpacked');
  const unpackedExe = path.join(unpackedDir, 'Codravity.exe');
  const zipName = `Codravity-${version}-win-x64.zip`;
  const zipPath = path.join(distDir, zipName);

  if (!existsSync(portablePath)) {
    throw new Error(`Expected portable executable not found: ${portablePath}`);
  }
  if (!existsSync(unpackedExe)) {
    throw new Error(`Expected unpacked executable not found: ${unpackedExe}`);
  }

  if (process.platform !== 'win32') {
    throw new Error('ZIP packaging via Compress-Archive requires Windows.');
  }

  const psCmd = `Compress-Archive -Path '${unpackedDir.replace(/'/g, "''")}\\*' -DestinationPath '${zipPath.replace(/'/g, "''")}' -Force`;
  runCommand('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], repoRoot);

  if (!existsSync(zipPath)) {
    throw new Error(`Expected release zip not found: ${zipPath}`);
  }

  const artifacts = [portableName, zipName];
  const checksumLines = [];
  for (const name of artifacts) {
    const absPath = path.join(distDir, name);
    const hash = await sha256File(absPath);
    checksumLines.push(`${hash}  ${name}`);
    const sizeMb = (statSync(absPath).size / (1024 * 1024)).toFixed(2);
    console.log(`Release artifact: ${absPath} (${sizeMb} MB, sha256: ${hash})`);
  }

  const sumsPath = path.join(distDir, 'SHA256SUMS.txt');
  writeFileSync(sumsPath, checksumLines.join('\n') + '\n', 'utf8');
  console.log(`Checksums written: ${sumsPath}`);
}

main().catch(error => {
  console.error(error?.stack || error?.message || String(error));
  process.exit(1);
});
