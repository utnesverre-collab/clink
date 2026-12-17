// Big files go straight between computers. This is the only code that reads or writes them.
const { protocol, shell, app } = require('electron');
const fs = require('node:fs'), path = require('node:path'), { createHash, randomBytes } = require('node:crypto'), { Readable } = require('node:stream');
const cc = require('./claude.cjs');

const CHUNK = 65536, TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };
const picked = new Map(), incoming = new Map(); // files chosen but not yet sent; downloads under way
const list = () => cc.load('shared.json') || {};
const keep = (id, entry) => cc.save('shared.json', { ...list(), [id]: entry });
const found = (id) => { const e = list()[id]; try { return e && fs.statSync(e.path).size === e.size ? e : null; } catch { return null; } };

protocol.registerSchemesAsPrivileged([{ scheme: 'clinkfile', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

// clinkfile://file/<id> shows a picture or video you have; clinkfile://app/... is what ships inside Clink
function serve(dist) {
  protocol.handle('clinkfile', (req) => {
    const u = new URL(req.url), p = decodeURIComponent(u.pathname.slice(1)); let file, type;
    if (u.host === 'app' && /^(models|ort)\//.test(p)) { file = path.join(dist, p); if (!file.startsWith(dist + path.sep)) file = null; type = /\.m?js$/.test(p) ? 'text/javascript' : /\.wasm$/.test(p) ? 'application/wasm' : /\.json$/.test(p) ? 'application/json' : 'application/octet-stream'; }
    else if (u.host === 'file') { const e = found(p); type = e && TYPES[e.path.split('.').pop().toLowerCase()]; if (type) file = e.path; }
    let size; try { size = fs.statSync(file).size; } catch { return new Response('Not found', { status: 404, headers: { 'access-control-allow-origin': '*' } }); }
    const r = (req.headers.get('range') || '').match(/^bytes=(\d+)-(\d*)$/); let start = 0, end = size - 1;
    if (r && Number(r[1]) < size) { start = Number(r[1]); if (r[2]) end = Math.min(end, Number(r[2])); }
    return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), { status: r ? 206 : 200, headers: { 'content-type': type, 'content-length': String(end - start + 1), 'accept-ranges': 'bytes', 'access-control-allow-origin': '*', ...(r && { 'content-range': `bytes ${start}-${end}/${size}` }) } });
  });
}

// A name that is safe to create in Downloads, never replacing what is there
function free(name) {
  const dir = path.join(process.env.CLINK_DOWNLOADS || app.getPath('downloads'), 'Clink'); fs.mkdirSync(dir, { recursive: true });
  const clean = path.basename(String(name).replace(/[\\/:*?"<>|\p{C}]/gu, '_')).replace(/^\.+/, '') || 'file', ext = path.extname(clean), stem = clean.slice(0, clean.length - ext.length);
  for (let i = 0; ; i++) { const full = path.join(dir, i ? `${stem} (${i})${ext}` : clean); if (!fs.existsSync(full) && !fs.existsSync(`${full}.part`)) return full; }
}

module.exports = (on) => {
  on('file-prepare', async (file) => { // the path comes from the file you picked, see preload.cjs
    const st = fs.statSync(String(file)); if (!st.isFile() || !st.size) throw new Error('That file is empty.');
    const hash = createHash('sha256'); for await (const d of fs.createReadStream(file)) hash.update(d);
    const token = randomBytes(12).toString('hex'); picked.set(token, { path: String(file), size: st.size });
    return { token, size: st.size, sha: hash.digest('hex') };
  });
  on('file-keep', ({ id, token }) => { const e = picked.get(token); if (e) { keep(id, e); picked.delete(token); } });
  on('file-have', (id) => !!found(id));
  on('file-read', ({ id, at }) => { const e = found(id); if (!e) throw new Error('That file is gone.'); const fd = fs.openSync(e.path, 'r'), b = Buffer.alloc(CHUNK); try { return b.subarray(0, fs.readSync(fd, b, 0, CHUNK, at)); } finally { fs.closeSync(fd); } });
  const abort = (id) => { const d = incoming.get(id); if (!d) return; incoming.delete(id); fs.closeSync(d.fd); fs.rmSync(`${d.path}.part`, { force: true }); };
  on('file-begin', ({ id, name, size }) => { abort(id); const full = free(name); incoming.set(id, { path: full, size: Number(size), got: 0, hash: createHash('sha256'), fd: fs.openSync(`${full}.part`, 'wx') }); });
  on('file-write', ({ id, data }) => { const d = incoming.get(id); if (!d) throw new Error('Not downloading that.'); d.got += data.length; if (d.got > d.size) { abort(id); throw new Error('The file was larger than announced.'); } fs.writeSync(d.fd, data); d.hash.update(data); });
  on('file-end', ({ id, sha }) => {
    const d = incoming.get(id); if (!d) throw new Error('Not downloading that.');
    if (d.got !== d.size || d.hash.digest('hex') !== sha) { abort(id); throw new Error('The file arrived damaged. Try again.'); }
    incoming.delete(id); fs.closeSync(d.fd); fs.renameSync(`${d.path}.part`, d.path); keep(id, { path: d.path, size: d.size });
  });
  on('file-abort', abort);
  on('file-reveal', (id) => { const e = found(id); if (e) shell.showItemInFolder(e.path); }); // shown, never opened
};
module.exports.serve = serve;
