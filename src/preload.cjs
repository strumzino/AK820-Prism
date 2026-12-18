const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld(
  'prism',
  Object.freeze({
    startup: (value) => ipcRenderer.invoke('startup', value),
    resume: (pid) => ipcRenderer.invoke('resume', pid),
  }),
);
