// The only things the page may ask the desktop app to do.
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const ask = (name, arg) => ipcRenderer.invoke(`clink:${name}`, arg);
const on = (name) => (fn) => { ipcRenderer.removeAllListeners(`clink:${name}`); ipcRenderer.on(`clink:${name}`, (_, x) => fn(x)); };
contextBridge.exposeInMainWorld('clink', {
  platform: process.platform,
  // The page hands over a file you picked; it can never name a path of its own
  files: {
    hashing: on('hashing'), prepare: (file) => ask('file-prepare', webUtils.getPathForFile(file)), folder: () => ask('file-prepare', null),
    keep: (id, token) => ask('file-keep', { id, token }), have: (id) => ask('file-have', id), reveal: (id) => ask('file-reveal', id),
    serve: (id, peer) => ask('file-serve', { id, peer }), read: (key, index, part) => ask('file-read', { key, index, part }), stop: (key) => ask('file-stop', key),
    begin: (id, ticket, raw) => ask('file-begin', { id, ticket, raw }), write: (key, index, data) => ask('file-write', { key, index, data }),
    end: (key) => ask('file-end', key), abort: (key) => ask('file-abort', key),
    jobs: () => ask('file-jobs'), result: (ticket, error) => ask('file-result', { ticket, error }),
  },
  sessionMenu: (chat, name) => ask('sessionmenu', { chat, name }),
  status: () => ask('status'), connect: (x) => ask('connect', x), update: (x) => ask('update', x), disconnect: () => ask('disconnect'), installPlugin: () => ask('install'),
  pickFolder: () => ask('folder'), getClaude: () => ask('getClaude'), oauth: (p) => ask('oauth', p), signedOut: () => ask('disconnect'), show: () => ask('show'), badge: (n) => ask('badge', n),
  onSignin: on('signin'), onState: on('state'), makePrompt: (x) => ask('prompt', x),
  client: { open: () => ask('client'), send: (c) => ask('command', c), session: (chat) => ask('session', chat), folder: (chat) => ask('chatfolder', chat), on: on('runner') },
});
