// Pont sécurisé entre l'interface web et le processus principal (même contrat que la version Android).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('native', {
  connect: json => ipcRenderer.send('native:connect', json),
  disconnect: () => ipcRenderer.send('native:disconnect'),
  listPorts: () => ipcRenderer.send('native:listPorts'),
  sendRaw: text => ipcRenderer.send('native:sendRaw', text),
  sourceTable: json => ipcRenderer.send('native:sourceTable', json),
  saveFile: json => ipcRenderer.send('native:saveFile', json),
  autoBackup: json => ipcRenderer.send('native:autoBackup', json),
  printPdf: json => ipcRenderer.send('native:printPdf', json),
  appVersion: () => ipcRenderer.sendSync('native:appVersion'),
  store: () => (process.mas ? 'appstore' : ''),
  openExternal: url => ipcRenderer.send('native:openExternal', url)
});

// Événements natifs -> page (window.postMessage, lu par app.js)
ipcRenderer.on('native-event', (_e, msg) => window.postMessage(msg, '*'));
