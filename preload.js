const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // Auth
  login:  () => ipcRenderer.invoke('auth:login'),
  logout: () => ipcRenderer.invoke('auth:logout'),

  // Store
  storeGet:    (key)        => ipcRenderer.invoke('store:get', key),
  storeSet:    (key, value) => ipcRenderer.invoke('store:set', key, value),
  storeDelete: (key)        => ipcRenderer.invoke('store:delete', key),

  // Window controls
  minimize: () => ipcRenderer.send('window:minimize'),
  maximize: () => ipcRenderer.send('window:maximize'),
  close:    () => ipcRenderer.send('window:close'),

  // Auto-updater
  onUpdateAvailable:  (cb) => ipcRenderer.on('update:available',  (_, info) => cb(info)),
  onUpdateProgress:   (cb) => ipcRenderer.on('update:progress',   (_, prog) => cb(prog)),
  onUpdateDownloaded: (cb) => ipcRenderer.on('update:downloaded', (_, info) => cb(info)),
  checkUpdate:        ()   => ipcRenderer.invoke('update:check'),
  installUpdate:      ()   => ipcRenderer.invoke('update:install'),

  // Misc
  getAppVersion: () => ipcRenderer.invoke('app:version'),
  openExternal:  (url) => ipcRenderer.invoke('open:external', url),
});

