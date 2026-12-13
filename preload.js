const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('fm', { call: (op, arg) => ipcRenderer.invoke('call', op, arg) })
