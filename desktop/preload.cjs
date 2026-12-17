// The only things the page may ask the desktop app to do.
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const ask = (name, arg) => ipcRenderer.invoke(`clink:${name}`, arg);
const on = (name) => (fn) => { ipcRenderer.removeAllListeners(`clink:${name}`); ipcRenderer.on(`clink:${name}`, (_, x) => fn(x)); };
contextBridge.exposeInMainWorld('clink', {
  platform: process.platform,
  // The page hands over a file you picked; it can never name a path of its own
  files: {
    prepare: (file) => ask('file-prepare', webUtils.getPathForFile(file)), keep: (id, token) => ask('file-keep', { id, token }), have: (id) => ask('file-have', id), read: (id, at) => ask('file-read', { id, at }),
    begin: (id, name, size) => ask('file-begin', { id, name, size }), write: (id, data) => ask('file-write', { id, data }), end: (id, sha) => ask('file-end', { id, sha }), abort: (id) => ask('file-abort', id), reveal: (id) => ask('file-reveal', id),
  },
  status: () => ask('status'), connect: (x) => ask('connect', x), update: (x) => ask('update', x), disconnect: () => ask('disconnect'), installPlugin: () => ask('install'),
  pickFolder: () => ask('folder'), getClaude: () => ask('getClaude'), oauth: (p) => ask('oauth', p), signedOut: () => ask('disconnect'), show: () => ask('show'), badge: (n) => ask('badge', n),
  onSignin: on('signin'), onState: on('state'), makePrompt: (x) => ask('prompt', x),
  client: { open: () => ask('client'), send: (c) => ask('command', c), session: (chat) => ask('session', chat), folder: (chat) => ask('chatfolder', chat), on: on('runner') },
});
