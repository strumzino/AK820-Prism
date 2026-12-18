const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld(
  'prism',
  Object.freeze({
    startup: (value) => ipcRenderer.invoke('startup', value),
    resume: (pid) => ipcRenderer.invoke('resume', pid),
    deviceActive: (active) => ipcRenderer.invoke('device-active', active),
    appInfo: () => ipcRenderer.invoke('app-info'),
    checkUpdates: () => ipcRenderer.invoke('check-updates'),
    installUpdate: (version) => ipcRenderer.invoke('install-update', version),
    onVisibility: (listener) => {
      ipcRenderer.on('window-visible', (_, visible) => listener(visible));
    },
  }),
);
