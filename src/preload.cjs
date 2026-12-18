const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld(
  'prism',
  Object.freeze({
    startup: (value) => ipcRenderer.invoke('startup', value),
    resume: (pid) => ipcRenderer.invoke('resume', pid),
    detectedDevice: (pid) => ipcRenderer.invoke('detected-device', pid),
    claimTray: (pid) => ipcRenderer.invoke('claim-tray', pid),
    deviceActive: (active) => ipcRenderer.invoke('device-active', active),
    liveWait: (ms) => ipcRenderer.invoke('live-wait', ms),
    appInfo: () => ipcRenderer.invoke('app-info'),
    keepLive: (enabled) => ipcRenderer.send('keep-live', enabled),
    onBackground: (listener) => {
      ipcRenderer.on('to-background', () => listener());
    },
    background: (state) => ipcRenderer.invoke('background', state),
    checkUpdates: () => ipcRenderer.invoke('check-updates'),
    installUpdate: (version) => ipcRenderer.invoke('install-update', version),
    onVisibility: (listener) => {
      ipcRenderer.on('window-visible', (_, visible) => listener(visible));
    },
  }),
);
