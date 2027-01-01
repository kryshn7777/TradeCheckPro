/** PITCH - app/preload.cjs: all the game may ask of the program round it */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('app', { quit: () => ipcRenderer.send('quit') });
