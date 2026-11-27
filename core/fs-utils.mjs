import { randomBytes } from 'node:crypto';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Write UTF-8 content to a file atomically via a temporary sibling file and rename.
 */
export function writeFileAtomic(filePath, content) {
  const dir = path.dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  writeFileSync(tmpPath, content, 'utf8');
  renameSync(tmpPath, filePath);
}

/**
 * Strip Windows extended-length path prefixes (`\\?\` or `\\?\UNC\`).
 */
export function stripExtendedPathPrefix(rawPath) {
  if (typeof rawPath !== 'string') return '';
  if (rawPath.startsWith('\\\\?\\UNC\\')) return `\\\\${rawPath.slice(8)}`;
  if (rawPath.startsWith('\\\\?\\')) return rawPath.slice(4);
  return rawPath;
}

/**
 * Truncate UTF-8 text along line boundaries so byte length never exceeds maxBytes.
 */
export function truncateUtf8ByLines(text, maxBytes) {
  const str = String(text ?? '');
  if (Buffer.byteLength(str, 'utf8') <= maxBytes) return str;
  if (maxBytes <= 0) return '';

  const lines = str.split(/\r?\n/);
  const kept = [];
  let usedBytes = 0;

  for (const line of lines) {
    const piece = kept.length === 0 ? line : `\n${line}`;
    const pieceBytes = Buffer.byteLength(piece, 'utf8');
    if (usedBytes + pieceBytes <= maxBytes) {
      kept.push(line);
      usedBytes += pieceBytes;
    } else {
      break;
    }
  }

  if (kept.length === 0 && lines[0]) {
    let acc = '';
    for (const ch of lines[0]) {
      if (Buffer.byteLength(acc + ch, 'utf8') > maxBytes) break;
      acc += ch;
    }
    return acc;
  }

  return kept.join('\n');
}
