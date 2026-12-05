'use strict';
// Fixed API only: no ipcRenderer, no generic send/invoke, no Node APIs.
const { contextBridge, ipcRenderer } = require('electron');

const listeners = {};
for (const ch of ['pty:data', 'pty:exit', 'menu']) ipcRenderer.on(ch, (_e, arg) => listeners[ch]?.(arg));
const invoke = (ch) => (arg) => ipcRenderer.invoke(ch, ...(arg === undefined ? [] : [String(arg)]));

contextBridge.exposeInMainWorld('api', {
  newFile: invoke('file:new'),
  newArticle: invoke('file:newArticle'),
  openFile: invoke('file:open'),
  save: invoke('file:save'),
  saveAs: invoke('file:saveAs'),
  openFolder: invoke('folder:open'),
  listFolder: invoke('folder:list'),     // folder id issued by main
  refreshFolder: invoke('folder:refresh'),
  pull: invoke('git:pull'),
  publish: invoke('git:publish'),        // main asks for confirmation itself
  openTreeFile: invoke('folder:openFile'), // file id issued by main
  onMenu: (fn) => { listeners.menu = fn; },
  pty: {
    start: (cols, rows) => ipcRenderer.send('pty:start', cols, rows),
    write: (data) => ipcRenderer.send('pty:input', String(data)),
    resize: (cols, rows) => ipcRenderer.send('pty:resize', cols, rows),
    onData: (fn) => { listeners['pty:data'] = fn; },
    onExit: (fn) => { listeners['pty:exit'] = fn; },
  },
});
