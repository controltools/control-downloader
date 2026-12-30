'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const INVOKE_RE = /^(app|settings|bin|dl|conv|vault|shell|dialog|clipboard|update):[\w]+$/;
const EVENTS = new Set([
  'dl:update', 'dl:removed', 'dl:removedMany', 'conv:update', 'conv:removed', 'bin:status', 'update:status', 'theme', 'toast', 'nav', 'clipboard:url'
]);

contextBridge.exposeInMainWorld('api', {
  invoke(channel, ...args) {
    if (!INVOKE_RE.test(channel)) return Promise.reject(new Error(`Blocked channel ${channel}`));
    return ipcRenderer.invoke(channel, ...args);
  },
  on(channel, cb) {
    if (!EVENTS.has(channel)) return () => {};
    const listener = (_e, payload) => cb(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
  pathForFile(file) {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return null;
    }
  }
});
