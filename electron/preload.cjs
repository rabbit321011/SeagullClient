const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  notify: (payload) => ipcRenderer.invoke('notify', payload),
  onOpenConv: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('open-conv', handler);
    return () => ipcRenderer.removeListener('open-conv', handler);
  },
  readStateSync: () => ipcRenderer.sendSync('read-state-sync'),
  writeState: (data) => ipcRenderer.invoke('write-state', data),
  readMsgCache: (account) => ipcRenderer.invoke('read-msg-cache', account),
  writeMsgCache: (account, data) => ipcRenderer.invoke('write-msg-cache', account, data),
  writeMsgCacheSync: (account, data) => ipcRenderer.sendSync('write-msg-cache-sync', account, data),
  clearMsgCache: (account) => ipcRenderer.invoke('clear-msg-cache', account),
  onStateChanged: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('state-file-changed', handler);
    return () => ipcRenderer.removeListener('state-file-changed', handler);
  },
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || '';
    } catch {
      return '';
    }
  },
  copyImage: (src) => ipcRenderer.invoke('copy-image', src),
  deepseekChat: (req) => ipcRenderer.invoke('deepseek-chat', req),
  quit: () => ipcRenderer.invoke('quit-app'),
});
