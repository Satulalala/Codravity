import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, Notification, shell } from 'electron';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConsoleService } from '../core/console-service.mjs';
import { checkForUpdates, DEFAULT_UPDATE_REPO, downloadReleaseAsset } from '../core/update-checker.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const appVersion = (() => {
  try {
    return JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))?.version || '0.8.0';
  } catch {
    return '0.8.0';
  }
})();
const smokeScreenshotPath = process.env.CODRAVITY_SMOKE_SCREENSHOT || process.env.AGENT_SYNC_SMOKE_SCREENSHOT || '';
const smokeVisibleCheck = process.env.CODRAVITY_SMOKE_VISIBLE_CHECK === '1' || process.env.AGENT_SYNC_SMOKE_VISIBLE_CHECK === '1';
const smokeInitialView = process.env.CODRAVITY_SMOKE_VIEW || 'workbench';
const smokeInitialSection = process.env.CODRAVITY_SMOKE_SECTION || '';
const smokeOpenLogModal = process.env.CODRAVITY_SMOKE_MODAL === '1';
const iconPath = path.join(__dirname, 'assets', 'icon.ico');

function reportStartupError(label, err) {
  const detail = err?.stack || err?.message || String(err);
  console.error(`${label}:`, detail);
  if (!smokeScreenshotPath && !smokeVisibleCheck && app.isReady()) {
    dialog.showErrorBox('Codravity 启动错误', `${label}\n\n${detail}`);
  }
}

process.on('uncaughtException', err => reportStartupError('Uncaught Exception', err));
process.on('unhandledRejection', err => reportStartupError('Unhandled Rejection', err));

let mainWindow = null;
const consoleService = createConsoleService({ repoRoot });
const hasSingleInstanceLock = (smokeScreenshotPath || smokeVisibleCheck) ? true : app.requestSingleInstanceLock();

function ensureWindowVisible(win) {
  if (!win || win.isDestroyed() || smokeScreenshotPath) return;
  if (win.isMinimized()) win.restore();
  win.show();
  // Integrated terminals (ConPTY) on Windows pass STARTUPINFO.wShowWindow = SW_HIDE,
  // causing Electron's very first show() (SW_SHOWDEFAULT) to stay invisible.
  if (!win.isVisible()) {
    win.show();
  }
  win.setAlwaysOnTop(true);
  win.focus();
  win.setAlwaysOnTop(false);
}

if (!hasSingleInstanceLock) {
  app.quit();
} else if (!smokeScreenshotPath && !smokeVisibleCheck) {
  app.on('second-instance', () => {
    ensureWindowVisible(mainWindow);
  });
}

function createWindow() {
  Menu.setApplicationMenu(null);
  const isSmokeShot = Boolean(smokeScreenshotPath);
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1060,
    minHeight: 680,
    ...(isSmokeShot ? { x: -32000, y: -32000, skipTaskbar: true } : { center: true }),
    title: 'Codravity · Codex 和 Antigravity 的桥梁',
    backgroundColor: '#f7f8f9',
    show: isSmokeShot ? true : !smokeVisibleCheck,
    ...(existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (smokeVisibleCheck && mainWindow && !mainWindow.isDestroyed()) {
      ensureWindowVisible(mainWindow);
      console.log(JSON.stringify({ visible: mainWindow.isVisible(), bounds: mainWindow.getBounds() }));
      app.quit();
      return;
    }
    ensureWindowVisible(mainWindow);
  });

  mainWindow.webContents.once('did-finish-load', () => {
    if (!smokeScreenshotPath && !smokeVisibleCheck && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      ensureWindowVisible(mainWindow);
    }
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    console.error(`Renderer failed to load (${errorCode}): ${errorDescription} [${validatedURL}]`);
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('Renderer process exited unexpectedly:', details);
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  consoleService.startWatching(event => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (event?.type === 'session-log') {
      mainWindow.webContents.send('monitor:activity', event);
    } else {
      mainWindow.webContents.send('workspace:changed', event);
    }
  });
}

ipcMain.handle('app:info', () => ({
  name: 'Codravity',
  version: appVersion,
  repo: DEFAULT_UPDATE_REPO,
  tagline: 'Codex 和 Antigravity 的桥梁',
  dataDir: consoleService.getEnvironmentStatus().paths.dataDir,
  initialView: smokeInitialView,
  initialSection: smokeInitialSection,
  openLogModalOnBoot: smokeOpenLogModal,
  isSmokeMode: Boolean(smokeScreenshotPath || smokeVisibleCheck),
}));
ipcMain.handle('settings:get', () => consoleService.getSettings());
ipcMain.handle('settings:update', (_e, patch) => consoleService.updateSettings(patch));
ipcMain.handle('settings:reset', () => consoleService.resetSettings());
ipcMain.handle('accounts:info', () => consoleService.getAccountsInfo());
ipcMain.handle('env:status', () => consoleService.getEnvironmentStatus());
ipcMain.handle('env:install', () => consoleService.installIntegrations());
ipcMain.handle('projects:list', () => consoleService.listProjects());
ipcMain.handle('projects:custom', () => consoleService.getCustomProjects());
ipcMain.handle('projects:add', (_e, dirPath) => consoleService.addProject(dirPath));
ipcMain.handle('projects:remove', (_e, dirPath) => consoleService.removeProject(dirPath));
ipcMain.handle('projects:pickDir', async () => {
  if (!mainWindow) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    title: '选择项目工作区目录',
    properties: ['openDirectory'],
  });
  if (res.canceled || !res.filePaths?.[0]) return null;
  return consoleService.addProject(res.filePaths[0]);
});
ipcMain.handle('project:inspect', (_e, workspace) => consoleService.inspectProject(workspace));
ipcMain.handle('sessions:list', (_e, opts) => consoleService.listRecentSessions(opts));
ipcMain.handle('codex:sessionDetail', (_e, threadId) => consoleService.loadCodexSessionDetail(threadId));
ipcMain.handle('sync:preview', (_e, payload) => consoleService.previewSync(payload));
ipcMain.handle('sync:run', (_e, payload) => consoleService.runSync(payload));
ipcMain.handle('sync:runAll', (_e, opts) => consoleService.syncAllRecent({
  ...(opts || {}),
  onProgress: progress => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('sync:allProgress', progress);
    }
  },
}));
ipcMain.handle('monitor:snapshot', (_e, opts) => consoleService.getLiveSnapshot(opts || {}));
ipcMain.handle('update:check', async (_e, opts = {}) => {
  const res = await checkForUpdates({ currentVersion: appVersion });
  if (
    opts?.notify
    && res.ok
    && res.hasUpdate
    && !smokeScreenshotPath
    && !smokeVisibleCheck
    && Notification.isSupported()
  ) {
    const settings = consoleService.getSettings();
    if (settings.dismissedUpdateVersion !== res.latestVersion) {
      const notif = new Notification({
        title: `Codravity 发现新版本 v${res.latestVersion}`,
        body: '点击查看更新日志并下载最新安装包。',
        ...(existsSync(iconPath) ? { icon: iconPath } : {}),
      });
      notif.on('click', () => {
        ensureWindowVisible(mainWindow);
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('update:openModal', res);
        }
      });
      notif.show();
    }
  }
  return res;
});
ipcMain.handle('update:download', async (_e, payload = {}) => {
  const downloadsDir = app.getPath('downloads');
  const result = await downloadReleaseAsset({
    downloadUrl: payload.downloadUrl,
    fileName: payload.fileName,
    targetDir: downloadsDir,
  });
  shell.showItemInFolder(result.filePath);
  return result;
});
ipcMain.handle('shell:openPath', (_e, targetPath) => shell.openPath(targetPath));
ipcMain.handle('shell:openExternal', (_e, rawUrl) => {
  if (typeof rawUrl !== 'string' || !/^https?:\/\//i.test(rawUrl.trim())) {
    throw new Error('Only HTTP(S) URLs can be opened.');
  }
  return shell.openExternal(rawUrl.trim());
});
ipcMain.handle('clipboard:write', (_e, text) => {
  clipboard.writeText(String(text ?? ''));
  return { ok: true };
});

async function finalizeSmoke(summary) {
  if (!smokeScreenshotPath || !mainWindow || mainWindow.isDestroyed()) return;
  try {
    mainWindow.webContents.invalidate();
    await new Promise(resolve => setTimeout(resolve, 450));
    const image = await mainWindow.webContents.capturePage();
    mkdirSync(path.dirname(smokeScreenshotPath), { recursive: true });
    writeFileSync(smokeScreenshotPath, image.toPNG());
    console.log(JSON.stringify({ smoke: 'ok', screenshot: smokeScreenshotPath, summary }));
  } catch (error) {
    console.error('Smoke capture failed:', error);
    process.exitCode = 1;
  } finally {
    app.quit();
  }
}

ipcMain.on('console:ready', (_e, summary) => {
  if (smokeScreenshotPath) finalizeSmoke(summary);
});

if (hasSingleInstanceLock) {
  app.whenReady().then(() => {
    createWindow();
    if (smokeScreenshotPath) {
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          finalizeSmoke({ timeoutFallback: true });
        }
      }, 10000).unref();
    }
  });
}

app.on('window-all-closed', () => {
  consoleService.dispose();
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  consoleService.dispose();
});
