// Big files go straight between computers. The renderer only handles tickets and bytes.
const { protocol, shell, app, dialog, session } = require('electron');
const fs = require('node:fs'), path = require('node:path'), { randomBytes } = require('node:crypto'), { Readable } = require('node:stream');
const cc = require('./claude.cjs');

const transfer = require(path.join(app.isPackaged ? process.resourcesPath : path.dirname(__dirname), 'plugin/clink/bin/transfer.cjs'));
const picked = new Map(), incoming = new Map(), sending = new Map();
const record = (group, id, value) => transfer.record(cc.HOME, group, id, value);
const token = () => randomBytes(16).toString('hex');

protocol.registerSchemesAsPrivileged([{ scheme: 'clinkfile', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

// Only what can be shown, never anything that could run in the page
const MEDIA = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };
function serve(dist) {
  protocol.handle('clinkfile', (req) => {
    const u = new URL(req.url), p = decodeURIComponent(u.pathname.slice(1)); let file, type;
    if (u.host === 'app' && /^(models|ort)\//.test(p)) { file = path.join(dist, p); if (!file.startsWith(dist + path.sep)) file = null; type = /\.m?js$/.test(p) ? 'text/javascript' : /\.wasm$/.test(p) ? 'application/wasm' : /\.json$/.test(p) ? 'application/json' : 'application/octet-stream'; }
    if (u.host === 'file' && /^[a-f0-9]{32}$/.test(p)) { const e = record('shares', p); type = e && MEDIA[path.extname(e.root).slice(1).toLowerCase()]; if (type && fs.lstatSync(e.root, { throwIfNoEntry: false })?.isFile()) file = e.root; }
    let size; try { size = fs.statSync(file).size; } catch { return new Response('Not found', { status: 404, headers: { 'access-control-allow-origin': '*' } }); }
    const r = (req.headers.get('range') || '').match(/^bytes=(\d+)-(\d*)$/); let start = 0, end = size - 1;
    if (r && Number(r[1]) < size) { start = Number(r[1]); if (r[2]) end = Math.min(end, Number(r[2])); }
    return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), { status: r ? 206 : 200, headers: { 'content-type': type, 'content-length': String(end - start + 1), 'accept-ranges': 'bytes', 'access-control-allow-origin': '*', ...(r && { 'content-range': `bytes ${start}-${end}/${size}` }) } });
  });
}

function job(ticket) {
  const j = record('requests', ticket);
  if (!j || j.until < Date.now()) throw new Error('Claude stopped waiting. Ask it to retry the same path.');
  return j;
}
function explain(e) {
  if (e.code === 'ENOSPC') return 'The disk filled up. Free some space and try again.';
  if (e.code === 'EEXIST') return 'A name is already in use. Choose another or check for duplicate names.';
  if (e.code === 'ENOENT') return 'A file moved or was removed. Ask for a new share.';
  if (e.code) return 'Clink could not access the file. Check permissions and disk space.';
  return e.message;
}
module.exports = (register, origin, progress = () => {}) => {
  const on = (name, fn) => register('file-' + name, async (x) => {
    try { return await fn(x); } catch (e) { throw new Error(explain(e)); }
  });
  async function metadata(id, peer) {
    if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id)) throw new Error('Invalid file id.');
    const r = await session.defaultSession.fetch(`${origin}/api/files/${id}/info${peer === undefined ? '' : '?peer=' + Number(peer)}`, { cache: 'no-store', redirect: 'error' });
    if (!r.ok) throw new Error('You no longer have access to this file.');
    const info = await r.json();
    if (!info.direct) throw new Error('This file is stored on the server.');
    return info;
  }
  on('prepare', async (file) => {
    if (file === null) {
      const r = await dialog.showOpenDialog({ title: 'Share a folder', properties: ['openDirectory'] });
      if (r.canceled) return null;
      file = r.filePaths[0];
    }
    if (!file) throw new Error('Choose a file from your computer.');
    let percent = -1;
    const entry = await transfer.prepare(file, false, transfer.PART, (p) => {
      if (Math.floor(p * 100) !== percent) { percent = Math.floor(p * 100); progress(p); }
    }), key = token();
    picked.set(key, entry); setTimeout(() => picked.delete(key), 300_000).unref();
    return { token: key, ...entry.info };
  });
  on('keep', async ({ id, token }) => {
    const e = picked.get(token), info = await metadata(id);
    if (!e || info.sha !== e.info.sha || info.size !== e.info.size) throw new Error('Pick the file again.');
    record('shares', id, e); picked.delete(token);
  });
  on('have', (id) => {
    const e = record('shares', id);
    return !!e && fs.existsSync(e.root);
  });
  on('reveal', (id) => { const e = record('shares', id); if (e) shell.showItemInFolder(e.root); });
  on('serve', async ({ id, peer }) => {
    const info = await metadata(id, peer), e = record('shares', id);
    if (!e || info.sha !== e.info.sha || sending.size >= 8) throw new Error('This copy is unavailable.');
    const key = token(), read = transfer.sender(e);
    // Renew membership during long transfers without involving the host in every piece.
    let checked = Date.now(), last = 0;
    sending.set(key, async (index, part) => {
      if (Date.now() - checked > 30_000 || (last && last !== part)) {
        await metadata(id, peer); checked = Date.now();
      }
      last = part;
      return read(index, part);
    });
    return key;
  });
  on('read', ({ key, index, part }) => sending.get(key)(index, part));
  on('stop', (key) => sending.delete(key));

  // The page gets a ticket, never a project path. An active MCP process renews it.
  on('jobs', () => {
    const dir = cc.at('requests'), jobs = [];
    if (fs.existsSync(dir)) for (const ticket of fs.readdirSync(dir)) {
      if (!/^[a-f0-9]{32}$/.test(ticket)) continue;
      const j = record('requests', ticket), result = record('results', ticket);
      if (j?.until >= Date.now() && !result?.done && !result?.error) jobs.push({ ticket, file: j.info });
    }
    return jobs;
  });
  on('result', ({ ticket, error }) => {
    job(ticket);
    record('results', ticket, error ? { error: String(error).slice(0, 300) } : { waiting: true });
  });
  on('begin', async ({ id, ticket, raw }) => {
    const info = await metadata(id), key = token();
    let dir, saveAs;
    if (ticket) {
      const j = job(ticket);
      if (j.info.id !== id || j.info.sha !== info.sha || fs.realpathSync(j.root) !== j.root) throw new Error('The project or transfer changed.');
      const full = transfer.projectPath(j.saveAs, true, j.root);
      dir = path.dirname(full); saveAs = path.basename(full);
    } else {
      dir = path.join(process.env.CLINK_DOWNLOADS || app.getPath('downloads'), 'Clink');
      fs.mkdirSync(dir, { recursive: true });
    }
    if ([...incoming.values()].some((d) => d.dir === dir && d.sha === info.sha)) throw new Error('This download is already running.');
    const d = { dir, sha: info.sha, id, ticket }; incoming.set(key, d);
    try {
      d.writer = await transfer.receive(cc.HOME, dir, info, raw, saveAs);
      return { key, next: d.writer.next() };
    } catch (e) { incoming.delete(key); throw e; }
  });
  on('write', ({ key, index, data }) => {
    const d = incoming.get(key); if (d.ticket) job(d.ticket);
    return d.writer.put(index, data);
  });
  on('end', (key) => {
    const d = incoming.get(key);
    if (d.ticket) job(d.ticket);
    const entry = d.writer.finish(); incoming.delete(key);
    record('shares', d.id, entry);
    if (d.ticket) record('results', d.ticket, { done: true });
  });
  on('abort', (key) => incoming.delete(key));
};
module.exports.serve = serve;
module.exports.reset = () => { picked.clear(); sending.clear(); incoming.clear(); };
