// The only things the page may ask the desktop app to do.
const { contextBridge, ipcRenderer } = require('electron');
const ask = (name, arg) => ipcRenderer.invoke(`clink:${name}`, arg);
const on = (name) => (fn) => { ipcRenderer.removeAllListeners(`clink:${name}`); ipcRenderer.on(`clink:${name}`, (_, x) => fn(x)); };
contextBridge.exposeInMainWorld('clink', {
  platform: process.platform,
  status: () => ask('status'), connect: (x) => ask('connect', x), update: (x) => ask('update', x), disconnect: () => ask('disconnect'), installPlugin: () => ask('install'),
  pickFolder: () => ask('folder'), getClaude: () => ask('getClaude'), oauth: (p) => ask('oauth', p), signedOut: () => ask('disconnect'), show: () => ask('show'), badge: (n) => ask('badge', n),
  onSignin: on('signin'), onState: on('state'), makePrompt: (x) => ask('prompt', x),
  client: { open: () => ask('client'), send: (c) => ask('command', c), session: (chat) => ask('session', chat), folder: (chat) => ask('chatfolder', chat), on: on('runner') },
});
