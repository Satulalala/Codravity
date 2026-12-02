const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('codravityApi', {
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: patch => ipcRenderer.invoke('settings:update', patch),
  resetSettings: () => ipcRenderer.invoke('settings:reset'),
  getAccountsInfo: () => ipcRenderer.invoke('accounts:info'),
  getEnvStatus: () => ipcRenderer.invoke('env:status'),
  installIntegrations: () => ipcRenderer.invoke('env:install'),
  listProjects: () => ipcRenderer.invoke('projects:list'),
  getCustomProjects: () => ipcRenderer.invoke('projects:custom'),
  addProject: dirPath => ipcRenderer.invoke('projects:add', dirPath),
  pickProjectDir: () => ipcRenderer.invoke('projects:pickDir'),
  removeProject: dirPath => ipcRenderer.invoke('projects:remove', dirPath),
  inspectProject: workspace => ipcRenderer.invoke('project:inspect', workspace),
  listRecentSessions: opts => ipcRenderer.invoke('sessions:list', opts),
  loadCodexSessionDetail: threadId => ipcRenderer.invoke('codex:sessionDetail', threadId),
  previewSync: payload => ipcRenderer.invoke('sync:preview', payload),
  runSync: payload => ipcRenderer.invoke('sync:run', payload),
  runSyncAll: opts => ipcRenderer.invoke('sync:runAll', opts),
  getLiveSnapshot: opts => ipcRenderer.invoke('monitor:snapshot', opts),
  checkForUpdates: opts => ipcRenderer.invoke('update:check', opts),
  downloadUpdate: payload => ipcRenderer.invoke('update:download', payload),
  openPath: targetPath => ipcRenderer.invoke('shell:openPath', targetPath),
  openExternal: url => ipcRenderer.invoke('shell:openExternal', url),
  copyText: text => ipcRenderer.invoke('clipboard:write', text),
  notifyReady: summary => ipcRenderer.send('console:ready', summary),
  onWorkspaceChanged: listener => {
    const wrapped = (_event, data) => listener(data);
    ipcRenderer.on('workspace:changed', wrapped);
    return () => ipcRenderer.removeListener('workspace:changed', wrapped);
  },
  onMonitorActivity: listener => {
    const wrapped = (_event, data) => listener(data);
    ipcRenderer.on('monitor:activity', wrapped);
    return () => ipcRenderer.removeListener('monitor:activity', wrapped);
  },
  onSyncAllProgress: listener => {
    const wrapped = (_event, data) => listener(data);
    ipcRenderer.on('sync:allProgress', wrapped);
    return () => ipcRenderer.removeListener('sync:allProgress', wrapped);
  },
  onOpenUpdateModal: listener => {
    const wrapped = (_event, data) => listener(data);
    ipcRenderer.on('update:openModal', wrapped);
    return () => ipcRenderer.removeListener('update:openModal', wrapped);
  },
});
