const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld(
  'prism',
  Object.freeze({
    startup: (value) => ipcRenderer.invoke('startup', value),
    resume: (pid) => ipcRenderer.invoke('resume', pid),
    detectedDevice: (pid) => ipcRenderer.invoke('detected-device', pid),
    deviceActive: (active) => ipcRenderer.invoke('device-active', active),
    liveWait: (ms) => ipcRenderer.invoke('live-wait', ms),
    appInfo: () => ipcRenderer.invoke('app-info'),
    checkUpdates: () => ipcRenderer.invoke('check-updates'),
    installUpdate: (version) => ipcRenderer.invoke('install-update', version),
    onVisibility: (listener) => {
      ipcRenderer.on('window-visible', (_, visible) => listener(visible));
    },
  }),
);
