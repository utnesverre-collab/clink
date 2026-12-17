const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, session, shell, systemPreferences } = require('electron');
const fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process'), { randomBytes, createHash } = require('node:crypto'), { pathToFileURL } = require('node:url');
const cc = require('./claude.cjs');
const files = require('./files.cjs');

const root = path.join(__dirname, '..');
const pluginSource = app.isPackaged ? path.join(process.resourcesPath, 'plugin') : path.join(root, 'plugin');
let clientWin, win, tray, server, origin, runner, runnerState = { state: 'stopped' }, verifier, pickedFolder, quitting = false, restart;

// Which Clink to open. A published build has the address of the hosted server in
// package.json ("clinkServer"). Without one, the app runs its own server on this computer.
// The project's GitHub page holds the address (server.json), so moving the server needs no new installer.
async function findServer() {
  const pkg = require(path.join(root, 'package.json'));
  let set = process.env.CLINK_URL || pkg.clinkServer;
  if (!set && pkg.clinkDirectory) {
    try { const r = await fetch(pkg.clinkDirectory, { signal: AbortSignal.timeout(6000), cache: 'no-store' }); set = (await r.json()).url; if (set) cc.save('server.json', { url: set }); else cc.save('server.json', {}); }
    catch { set = cc.load('server.json')?.url; } // offline or GitHub down: use what worked last time
  }
  if (set) { const u = new URL(set); if (u.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) throw new Error('The server address must start with https://'); return u.origin; }
  local = true;
  const { startServer } = await import(pathToFileURL(path.join(root, 'server', 'index.js')));
  const data = path.join(app.getPath('userData'), 'data');
  const port = Number(process.env.CLINK_PORT || 4800);
  try { server = await startServer({ port, data }); return server.url; }
  catch (e) { if (e.code !== 'EADDRINUSE') throw e; return `http://localhost:${port}`; }
}

const send = (name, x, to = win) => to && !to.isDestroyed() && to.webContents.send(`clink:${name}`, x);
const command = (c) => runner?.stdin.writable && runner.stdin.write(JSON.stringify(c) + '\n');
let local = false;
const status = () => { const c = cc.load('config.json'); return { local, claude: !!cc.findClaude(), connected: !!c?.key && c.url === origin, folder: pickedFolder ?? c?.folder ?? '', mode: c?.mode, plugin: !!c?.plugin, state: runnerState.state, message: runnerState.message }; };
const tellState = () => send('state', status());

function stopRunner() { clearTimeout(restart); const r = runner; runner = null; r?.kill(); runnerState = { state: 'stopped' }; }
function startRunner() {
  stopRunner(); const c = cc.load('config.json'); if (!c?.key || c.url !== origin) return;
  const script = path.join(cc.preparePlugin(pluginSource, process.execPath), 'clink', 'bin', 'clink.mjs');
  const p = (runner = spawn(process.execPath, [script, 'run'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', CLINK_HOME: cc.HOME, CLINK_APP: '1' }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }));
  let buf = '';
  p.stdout.on('data', (d) => { buf += d; const l = buf.split('\n'); buf = l.pop(); for (const x of l) try { const e = JSON.parse(x); if (e.event === 'session') showSession(e.id); if (e.event) send('runner', e, clientWin); else { runnerState = e; tellState(); } } catch { /* not ours */ } });
  p.stderr.on('data', (d) => console.error('claude runner:', String(d).trim()));
  p.on('exit', () => { if (p !== runner) return; runner = null; if (runnerState.state !== 'signed-out' && !quitting) { runnerState = { state: 'offline' }; restart = setTimeout(startRunner, 10_000); } tellState(); });
}

// Hands-free lets other people's requests create files, so it is confirmed here, outside the web page.
async function allowAuto(folder) {
  const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Cancel', 'Turn on hands-free'], defaultId: 0, cancelId: 0, message: 'Let friends ask your Claude to make things?', detail: `Your Claude will read, create and change files in:\n${folder}\nwhen people in your chats ask, without asking you first. It cannot run programs.` });
  return r.response === 1;
}
const safeFolder = (f) => { if (!f) return false; const home = app.getPath('home'), rel = path.relative(f, home); return !(rel === '' || !rel.startsWith('..')); }; // not your whole home folder or above it

function handlers() {
  const on = (name, fn) => ipcMain.handle(`clink:${name}`, (e, x) => { if (new URL(e.senderFrame.url).origin !== origin) throw new Error('Not allowed'); return fn(x); });
  on('status', status);
  files(on, origin, (p) => send('hashing', p));
  on('client', () => openClient(true));
  on('command', (c) => { if (['stop', 'wipe', 'model', 'state'].includes(c?.cmd)) command({ cmd: c.cmd, chat: Number(c.chat) || null, model: String(c.model || '') }); });
  on('session', openInApp);
  on('sessionmenu', sessionMenu);
  on('chatfolder', async (chat) => { // one folder per group keeps two jobs out of each other's way
    const r = await dialog.showOpenDialog(clientWin || win, { title: 'Folder for this group', properties: ['openDirectory', 'createDirectory'] });
    const dir = r.filePaths[0]; if (r.canceled || !dir) return '';
    if (!safeFolder(dir)) return 'That folder holds too much. Pick a project folder.';
    command({ cmd: 'folder', chat: Number(chat), folder: dir }); return '';
  });
  on('prompt', makePrompt);
  on('folder', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], message: 'Pick the folder your Claude may work in' });
    if (r.canceled) return null;
    if (!safeFolder(r.filePaths[0])) { dialog.showMessageBox(win, { message: 'Pick a folder inside your home folder, not the whole of it.' }); return null; }
    return (pickedFolder = r.filePaths[0]);
  });
  on('connect', async ({ key, mode }) => {
    const folder = pickedFolder || cc.load('config.json')?.folder || '';
    const auto = mode === 'auto' && !!folder && (await allowAuto(folder));
    const plugin = await cc.installPlugin(pluginSource, process.execPath);
    cc.save('config.json', { url: origin, key: String(key), mode: auto ? 'auto' : 'ask', folder, plugin: plugin.ok });
    if (!plugin.ok) console.error('plugin:', plugin.why);
    startRunner(); return status();
  });
  on('update', async (x) => {
    const c = cc.load('config.json'); if (!c) return status();
    const folder = pickedFolder || c.folder; let mode = c.mode;
    if (x?.mode === 'ask') mode = 'ask';
    if ((x?.mode === 'auto' || (x?.folder && mode === 'auto' && folder !== c.folder))) mode = folder && (await allowAuto(folder)) ? 'auto' : 'ask';
    cc.save('config.json', { ...c, folder, mode }); startRunner(); return status();
  });
  on('install', async () => { const r = await cc.installPlugin(pluginSource, process.execPath); const c = cc.load('config.json'); if (c) cc.save('config.json', { ...c, plugin: r.ok }); if (!r.ok) throw new Error(r.why); return status(); });
  on('disconnect', async () => { stopRunner(); const c = cc.load('config.json'); if (c?.key) { delete c.key; cc.save('config.json', c); } return status(); });
  on('getClaude', () => shell.openExternal('https://claude.com/claude-code'));
  on('show', () => { win.show(); win.focus(); });
  on('badge', (n) => app.setBadgeCount(Math.max(0, Number(n) | 0)));
  // Google and friends refuse to sign people in inside app windows, so this opens the real browser.
  on('oauth', (provider) => {
    if (!/^[a-z]{2,20}$/.test(provider)) return;
    verifier = randomBytes(32).toString('base64url');
    shell.openExternal(`${origin}/auth/${provider}?challenge=${createHash('sha256').update(verifier).digest('base64url')}`);
  });
}

async function deepLink(link) {
  win?.show(); win?.focus();
  let u; try { u = new URL(link); } catch { return; }
  const code = u.protocol === 'clink:' && u.searchParams.get('code'); if (!code || !verifier) return;
  try {
    const r = await session.defaultSession.fetch(`${origin}/api/desktop-code`, { method: 'POST', headers: { 'x-clink': '1' }, credentials: 'include', body: JSON.stringify({ code, verifier }) });
    send('signin', r.ok ? {} : { error: (await r.json()).error });
  } catch { send('signin', { error: 'Sign-in did not finish. Try again.' }); }
  verifier = null;
}

// The "Clink client" window, where you watch and steer your Claude
function openClient(front = true) {
  if (clientWin && !clientWin.isDestroyed()) { if (front) { clientWin.show(); clientWin.focus(); } return; }
  clientWin = new BrowserWindow({ width: 940, height: 640, minWidth: 640, minHeight: 420, show: false, backgroundColor: '#000000', title: 'Clink client', autoHideMenuBar: true, webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false } });
  // Opening by itself never takes the keyboard away from what you are doing
  clientWin.once('ready-to-show', () => (front ? clientWin.show() : clientWin.showInactive()));
  clientWin.loadURL(`${origin}/?client=1`);
}
// Every chat's Claude session lives in the Claude desktop app, under the chat's name
const appLink = (id) => (/^[0-9a-f-]{36}$/i.test(id || '') ? `claude://resume?session=${id}` : null);
const showSession = (id, front = false) => appLink(id) && shell.openExternal(appLink(id), { activate: front }).catch(() => openClient(false));
function openInApp(chat) {
  const session = cc.load('chats.json')?.[Number(chat)]?.session;
  if (!session) return 'This chat has no session yet. It starts when someone calls your Claude here.';
  showSession(session.first, true); return '';
}
// Right-click on a chat. A native menu and dialog, so the web page cannot pick a session by itself.
async function sessionMenu({ chat, name } = {}) {
  chat = Number(chat); if (!chat) return;
  const say = (message, detail) => dialog.showMessageBox(win, { message, detail });
  if (!cc.load('config.json')?.key) return say('Connect your Claude first', 'Open Settings, then Claude.');
  const title = String(name || 'this chat').replace(/\p{C}/gu, '').slice(0, 60);
  const { appSessions } = await import(pathToFileURL(path.join(pluginSource, 'clink', 'bin', 'clink.mjs')));
  const now = cc.load('chats.json')?.[chat]?.session, choices = appSessions().filter((s) => safeFolder(s.cwd)).slice(0, 20);
  const label = (s) => `${s.title}  (${path.basename(s.cwd)})`.replaceAll('&', '&&');
  const use = async (s) => {
    const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Cancel', 'Use this session'], defaultId: 0, cancelId: 0, message: `Continue “${s.title}” in ${title}?`, detail: `People in this chat will be able to ask your Claude about everything in that session. In hands-free mode their requests can also change files in:\n${s.cwd}\n\nA long session uses more of your limit each time. Don't work in it in the Claude app while your Claude is answering here.` });
    if (r.response === 1) command({ cmd: 'use', chat, first: s.first, id: s.id, cwd: s.cwd });
  };
  Menu.buildFromTemplate([
    { label: 'Claude session for this chat', enabled: false },
    ...(choices.length ? choices.map((s) => ({ label: label(s), type: 'checkbox', checked: now?.first === s.first, click: () => use(s) })) : [{ label: 'No sessions found in the Claude app', enabled: false }]),
    { type: 'separator' },
    { label: 'Start a new session next time', click: () => command({ cmd: 'wipe', chat }) },
    { label: 'Open the current session', enabled: !!now, click: () => openInApp(chat) },
  ]).popup({ window: win });
}
// One answer, no tools: the prompt maker
async function makePrompt(idea) {
  const bin = cc.findClaude(); if (!bin) throw new Error('Claude Code is not installed.');
  const { runClaude } = await import(pathToFileURL(path.join(pluginSource, 'clink', 'bin', 'clink.mjs')));
  const cwd = cc.at('quiet'); fs.mkdirSync(cwd, { recursive: true });
  const rules = cc.at('prompt-skill.md'); fs.writeFileSync(rules, fs.readFileSync(path.join(pluginSource, 'clink', 'skills', 'clink-prompt', 'SKILL.md'), 'utf8'));
  const r = await runClaude(['-p', '--output-format', 'json', '--setting-sources', 'project', '--strict-mcp-config', '--append-system-prompt-file', rules, '--tools', '', '--no-session-persistence'], { cwd, input: `Write the prompt for this:\n\n${String(idea).slice(0, 4000)}`, timeout: 180_000 });
  let j; try { j = JSON.parse(r.out); } catch { j = null; }
  if (!j || j.is_error) throw new Error(String(j?.result || 'Claude did not answer.').slice(0, 200));
  return j.result;
}

function createWindow() {
  win = new BrowserWindow({ width: 1180, height: 780, minWidth: 380, minHeight: 560, backgroundColor: '#0b1517', title: 'Clink', ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' } : { autoHideMenuBar: true }), webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true, backgroundThrottling: false } });
  const out = (url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); };
  win.webContents.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument) files.reset(); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith(`${origin}/api/files/`)) return { action: 'allow', overrideBrowserWindowOptions: { webPreferences: { sandbox: true } } }; out(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (new URL(url).origin !== origin) { e.preventDefault(); out(url); } });
  // Closing keeps Clink running, so your Claude keeps answering and others can get your files.
  win.on('close', (e) => { if (!quitting) { e.preventDefault(); win.hide(); } });
  win.loadURL(origin).catch(() => win.loadURL(`data:text/html,<body style="font:17px system-ui;background:%230b1517;color:%23eee;display:grid;place-items:center;height:95vh">Can't reach Clink. Check your internet and reopen the app.`));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  if (app.isPackaged) app.setAsDefaultProtocolClient('clink');
  app.on('open-url', (e, url) => { e.preventDefault(); deepLink(url); });
  app.on('second-instance', (_, argv) => { win?.show(); win?.focus(); const l = argv.find((a) => a.startsWith('clink://')); if (l) deepLink(l); });
  app.on('before-quit', () => { quitting = true; stopRunner(); server?.close(); });
  app.on('activate', () => win?.show());
  app.whenReady().then(async () => {
    files.serve(path.join(root, 'web', 'dist'));
    origin = await findServer();
    const allowed = ['media', 'notifications', 'clipboard-sanitized-write'];
    session.defaultSession.setPermissionRequestHandler(async (wc, permission, done, details) => {
      if (!allowed.includes(permission) || new URL(details.requestingUrl || wc.getURL()).origin !== origin) return done(false);
      if (permission === 'media' && details.mediaTypes?.includes('video')) return done(false);
      if (permission === 'media' && process.platform === 'darwin') return done(await systemPreferences.askForMediaAccess('microphone'));
      done(true);
    });
    handlers(); createWindow(); startRunner();
    const icon = path.join(__dirname, 'tray.png');
    if (fs.existsSync(icon)) { tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 18, height: 18 })); tray.setToolTip('Clink'); tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Open Clink', click: () => win.show() }, { label: 'Quit', click: () => app.quit() }])); tray.on('click', () => win.show()); }
  }).catch((e) => { dialog.showErrorBox('Clink could not start', String(e.message || e)); app.quit(); });
}
