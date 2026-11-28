import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const DEFAULT_UPDATE_REPO = 'Satulalala/Codravity';

/**
 * Parse a semantic version string such as "v0.6.0" or "0.6.0-beta.1".
 */
export function parseSemver(raw) {
  if (typeof raw !== 'string') return null;
  const match = raw.trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] || null,
  };
}

/**
 * Compare two semantic versions, returning 1 if a > b, -1 if a < b, or 0 if equal.
 */
export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;

  for (const key of ['major', 'minor', 'patch']) {
    if (pa[key] > pb[key]) return 1;
    if (pa[key] < pb[key]) return -1;
  }

  if (pa.prerelease === pb.prerelease) return 0;
  if (!pa.prerelease && pb.prerelease) return 1;
  if (pa.prerelease && !pb.prerelease) return -1;
  return String(pa.prerelease).localeCompare(String(pb.prerelease));
}

/**
 * Validate that a release download URL uses HTTPS on github.com or *.githubusercontent.com.
 */
export function isAllowedReleaseDownloadUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'github.com'
      || host.endsWith('.github.com')
      || host === 'githubusercontent.com'
      || host.endsWith('.githubusercontent.com')
    );
  } catch {
    return false;
  }
}

/**
 * Pick the best Windows asset from GitHub Release assets (preferring portable .exe over .zip).
 */
export function selectWindowsReleaseAsset(assets) {
  const list = Array.isArray(assets) ? assets : [];
  const candidates = list
    .filter(a => a && typeof a.name === 'string' && isAllowedReleaseDownloadUrl(a.browser_download_url))
    .map(a => ({
      name: a.name,
      size: Number.isFinite(a.size) ? a.size : 0,
      downloadUrl: a.browser_download_url,
    }));

  return (
    candidates.find(a => /-portable\.exe$/i.test(a.name))
    || candidates.find(a => /-win-x64\.zip$/i.test(a.name))
    || candidates.find(a => /\.exe$/i.test(a.name))
    || candidates.find(a => /\.zip$/i.test(a.name))
    || null
  );
}

/**
 * Check GitHub Releases API for a newer version of Codravity. Never throws on network errors.
 */
export async function checkForUpdates({
  currentVersion = '0.6.0',
  repo = DEFAULT_UPDATE_REPO,
  fetchFn = fetch,
  timeoutMs = 8000,
} = {}) {
  const checkedAt = new Date().toISOString();
  const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();

  try {
    const response = await fetchFn(apiUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `Codravity/${currentVersion}`,
      },
    });

    if (!response.ok) {
      return {
        ok: false,
        hasUpdate: false,
        currentVersion,
        error: `GitHub API returned HTTP ${response.status}`,
        checkedAt,
      };
    }

    const release = await response.json();
    const tagName = typeof release?.tag_name === 'string' ? release.tag_name : '';
    const latestVersion = tagName.replace(/^v/i, '') || tagName;
    const hasUpdate = Boolean(parseSemver(latestVersion) && parseSemver(currentVersion) && compareSemver(latestVersion, currentVersion) > 0);
    const releaseNotes = typeof release?.body === 'string'
      ? release.body.trim().slice(0, 1800)
      : '';

    return {
      ok: true,
      hasUpdate,
      currentVersion: String(currentVersion).replace(/^v/i, ''),
      latestVersion,
      tagName: tagName || `v${latestVersion}`,
      releaseName: typeof release?.name === 'string' && release.name ? release.name : `Codravity ${tagName}`,
      releaseNotes,
      publishedAt: typeof release?.published_at === 'string' ? release.published_at : null,
      releaseUrl: typeof release?.html_url === 'string' && release.html_url
        ? release.html_url
        : `https://github.com/${repo}/releases/latest`,
      asset: selectWindowsReleaseAsset(release?.assets),
      checkedAt,
    };
  } catch (error) {
    return {
      ok: false,
      hasUpdate: false,
      currentVersion,
      error: error?.name === 'AbortError' ? '检查更新超时，请检查网络连接' : (error?.message || String(error)),
      checkedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Safely download a GitHub Release asset into targetDir with atomic temporary-file rename.
 */
export async function downloadReleaseAsset({
  downloadUrl,
  fileName,
  targetDir,
  fetchFn = fetch,
  timeoutMs = 120000,
} = {}) {
  if (!isAllowedReleaseDownloadUrl(downloadUrl)) {
    throw new Error('Unsupported or untrusted release download URL.');
  }
  const rawName = typeof fileName === 'string' ? fileName.trim() : '';
  if (
    !rawName
    || rawName.includes('/')
    || rawName.includes('\\')
    || rawName.includes('..')
    || rawName.includes('\0')
    || path.basename(rawName) !== rawName
  ) {
    throw new Error('Invalid release asset filename.');
  }
  if (!targetDir) {
    throw new Error('targetDir is required.');
  }

  mkdirSync(targetDir, { recursive: true });
  const finalPath = path.join(targetDir, rawName);
  const tmpPath = `${finalPath}.downloading`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();

  try {
    const response = await fetchFn(downloadUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Codravity-Updater',
      },
    });
    if (!response.ok || !response.body) {
      throw new Error(`Download failed with HTTP ${response.status}`);
    }

    const readable = typeof response.body.getReader === 'function'
      ? Readable.fromWeb(response.body)
      : response.body;
    await pipeline(readable, createWriteStream(tmpPath));
    renameSync(tmpPath, finalPath);
    return {
      ok: true,
      filePath: finalPath,
      bytes: statSync(finalPath).size,
    };
  } catch (error) {
    if (existsSync(tmpPath)) {
      try {
        rmSync(tmpPath, { force: true });
      } catch {
        // Ignore cleanup failure.
      }
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
