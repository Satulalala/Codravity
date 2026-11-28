import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { loadSettings, resetSettings, saveSettings } from '../core/settings-store.mjs';
import {
  checkForUpdates,
  compareSemver,
  downloadReleaseAsset,
  isAllowedReleaseDownloadUrl,
  selectWindowsReleaseAsset,
} from '../core/update-checker.mjs';

test('compareSemver compares releases and prereleases accurately', () => {
  assert.equal(compareSemver('0.6.0', '0.5.0'), 1);
  assert.equal(compareSemver('v0.6.0', '0.6.0'), 0);
  assert.equal(compareSemver('0.5.0', '0.6.0'), -1);
  assert.equal(compareSemver('1.0.0', '0.9.9'), 1);
  assert.equal(compareSemver('0.6.0', '0.6.0-beta.1'), 1);
});

test('selectWindowsReleaseAsset prefers portable exe over zip and enforces HTTPS GitHub URLs', () => {
  assert.equal(isAllowedReleaseDownloadUrl('https://github.com/Satulalala/Codravity/releases/download/v0.6.0/Codravity-0.6.0-win-x64-portable.exe'), true);
  assert.equal(isAllowedReleaseDownloadUrl('https://objects.githubusercontent.com/github-production-release-asset/foo.exe'), true);
  assert.equal(isAllowedReleaseDownloadUrl('http://github.com/evil.exe'), false);
  assert.equal(isAllowedReleaseDownloadUrl('https://evil.example.com/Codravity.exe'), false);

  const selected = selectWindowsReleaseAsset([
    { name: 'SHA256SUMS.txt', size: 197, browser_download_url: 'https://github.com/Satulalala/Codravity/releases/download/v0.6.0/SHA256SUMS.txt' },
    { name: 'Codravity-0.6.0-win-x64.zip', size: 150000000, browser_download_url: 'https://github.com/Satulalala/Codravity/releases/download/v0.6.0/Codravity-0.6.0-win-x64.zip' },
    { name: 'Codravity-0.6.0-win-x64-portable.exe', size: 100000000, browser_download_url: 'https://github.com/Satulalala/Codravity/releases/download/v0.6.0/Codravity-0.6.0-win-x64-portable.exe' },
  ]);
  assert.equal(selected?.name, 'Codravity-0.6.0-win-x64-portable.exe');

  const zipFallback = selectWindowsReleaseAsset([
    { name: 'Codravity-0.6.0-win-x64.zip', size: 150000000, browser_download_url: 'https://github.com/Satulalala/Codravity/releases/download/v0.6.0/Codravity-0.6.0-win-x64.zip' },
  ]);
  assert.equal(zipFallback?.name, 'Codravity-0.6.0-win-x64.zip');
});

test('checkForUpdates handles newer release, up-to-date release, and network errors cleanly', async () => {
  const newer = await checkForUpdates({
    currentVersion: '0.5.0',
    fetchFn: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        tag_name: 'v0.6.0',
        name: 'Codravity v0.6.0',
        body: 'Added update notifications.',
        published_at: '2026-11-28T04:00:00Z',
        html_url: 'https://github.com/Satulalala/Codravity/releases/tag/v0.6.0',
        assets: [
          {
            name: 'Codravity-0.6.0-win-x64-portable.exe',
            size: 100000000,
            browser_download_url: 'https://github.com/Satulalala/Codravity/releases/download/v0.6.0/Codravity-0.6.0-win-x64-portable.exe',
          },
        ],
      }),
    }),
  });
  assert.equal(newer.ok, true);
  assert.equal(newer.hasUpdate, true);
  assert.equal(newer.latestVersion, '0.6.0');
  assert.equal(newer.asset?.name, 'Codravity-0.6.0-win-x64-portable.exe');

  const same = await checkForUpdates({
    currentVersion: '0.6.0',
    fetchFn: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ tag_name: 'v0.6.0', assets: [] }),
    }),
  });
  assert.equal(same.ok, true);
  assert.equal(same.hasUpdate, false);

  const offline = await checkForUpdates({
    currentVersion: '0.6.0',
    fetchFn: async () => {
      throw new Error('ECONNREFUSED');
    },
  });
  assert.equal(offline.ok, false);
  assert.equal(offline.hasUpdate, false);
  assert.match(offline.error, /ECONNREFUSED/);
});

test('downloadReleaseAsset writes atomically and rejects unsafe paths/URLs', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'codravity-dl-'));
  try {
    await assert.rejects(
      downloadReleaseAsset({
        downloadUrl: 'https://evil.example.com/a.exe',
        fileName: 'a.exe',
        targetDir: root,
      }),
      /Unsupported or untrusted/,
    );

    await assert.rejects(
      downloadReleaseAsset({
        downloadUrl: 'https://github.com/Satulalala/Codravity/releases/download/v0.6.0/a.exe',
        fileName: '../escape.exe',
        targetDir: root,
      }),
      /Invalid release asset filename/,
    );

    const payload = Buffer.from('MZ-mock-codravity-release');
    const res = await downloadReleaseAsset({
      downloadUrl: 'https://github.com/Satulalala/Codravity/releases/download/v0.6.0/Codravity-0.6.0-win-x64-portable.exe',
      fileName: 'Codravity-0.6.0-win-x64-portable.exe',
      targetDir: root,
      fetchFn: async () => ({
        ok: true,
        status: 200,
        body: Readable.from([payload]),
      }),
    });
    assert.equal(res.ok, true);
    assert.equal(res.bytes, payload.length);
    assert.equal(existsSync(res.filePath), true);
    assert.equal(existsSync(`${res.filePath}.downloading`), false);
    assert.equal(readFileSync(res.filePath).toString(), payload.toString());
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('settings-store validates autoCheckUpdates and dismissedUpdateVersion', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'codravity-upd-settings-'));
  try {
    const initial = loadSettings(root);
    assert.equal(initial.autoCheckUpdates, true);
    assert.equal(initial.dismissedUpdateVersion, null);

    const updated = saveSettings(root, {
      autoCheckUpdates: false,
      dismissedUpdateVersion: '0.6.1',
    });
    assert.equal(updated.autoCheckUpdates, false);
    assert.equal(updated.dismissedUpdateVersion, '0.6.1');

    const reset = resetSettings(root);
    assert.equal(reset.autoCheckUpdates, true);
    assert.equal(reset.dismissedUpdateVersion, null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
