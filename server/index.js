import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { openDb } from './db.js';
import { Fail, readCode, token, sha, checkPassword, hashPassword, limiter, providers, enabledProviders, exchange } from './auth.js';
import { makeCore } from './core.js';
import { makeProject } from './project.js';
import { makeStore } from './store.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.dirname(HERE);
const MAX_FILE = Number(process.env.MAX_FILE_MB || 8) * 1048576, MAX_OWN = Number(process.env.MAX_OWN_MB || 2048) * 1048576, SESSION_DAYS = 90;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm', '.json': 'application/json', '.onnx': 'application/octet-stream', '.mjs': 'text/javascript', '.webmanifest': 'application/manifest+json' };
// Used only to introduce two computers to each other for a direct file transfer
const ICE = JSON.parse(process.env.ICE_SERVERS || '[{"urls":"stun:stun.l.google.com:19302"}]');
const INLINE = /^(image\/(png|jpeg|gif|webp|avif)|audio\/(webm|mp4|mpeg|ogg|wav|x-wav|aac)|video\/(mp4|webm|quicktime))$/;
const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval' clinkfile:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: clinkfile:; media-src 'self' blob: clinkfile:; connect-src 'self' clinkfile:; font-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

export async function startServer({ port = Number(process.env.PORT || 4800), host = process.env.HOST || '127.0.0.1', data = process.env.CLINK_DATA || path.join(ROOT, 'data'), url = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL, db } = {}) {
  db ??= await openDb({ dir: path.join(data, 'db') });
  const { q, one } = db;
  const store = makeStore(db, path.join(data, 'files'));
  const trustProxy = process.env.TRUST_PROXY === '1';
  let base = url;
  const secure = () => base.startsWith('https:');

  // Every server hears about every change through the database, so people on
  // different servers still reach each other.
  const publish = (e) => db.notify('clink', JSON.stringify(e)).catch((x) => console.error('notify:', x.message));
  const core = makeCore(db, publish), project = makeProject(db, core, publish);
  const sockets = new Map(); // user id -> Set of sockets on this server

  const tell = (uid, data) => { for (const ws of sockets.get(uid) || []) { if (ws.bufferedAmount > 4e6) ws.terminate(); else ws.send(data); } };
  await db.listen('clink', async (raw) => {
    try {
      const { c, u, ...e } = JSON.parse(raw);
      if (u) {
        const s = JSON.stringify(e); return u.forEach((x) => tell(x, s));
      }
      if (!sockets.size) return;
      const here = (await q('select user_id, since_id from members where chat_id = $1', [c])).filter((m) => sockets.has(m.user_id));
      if (!here.length) return;
      let s = JSON.stringify({ ...e, chat: c });
      if (e.t === 'msg') { const m = await core.view(e.id); if (!m) return; s = JSON.stringify({ t: 'msg', chat: c, change: e.change, m }); }
      for (const m of here) if (e.user !== m.user_id || e.t !== 'typing' || e.kind === 'claude') tell(m.user_id, s);
    } catch (x) { console.error('event:', x.message); }
  });

  const ipOf = (req) => (trustProxy && String(req.headers['x-forwarded-for'] || '').split(',').at(-1).trim()) || req.socket.remoteAddress;
  const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(/; */).map((c) => { const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)]; }));
  const cookie = (name, value, age) => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure() ? '; Secure' : ''}`;
  async function session(raw) {
    if (!raw) return null;
    const s = await one(`select hash, user_id as "user", kind, used < now() - interval '1 hour' as stale from sessions where hash = $1 and used > now() - interval '${SESSION_DAYS} days'`, [sha(raw)]);
    if (s?.stale) await q('update sessions set used = now() where hash = $1', [s.hash]);
    return s;
  }
  async function identify(req) {
    const h = (req.headers.authorization || '').match(/^Bearer (.+)$/);
    const s = await session(h ? h[1] : cookies(req).clink);
    if (!s || (h && s.kind !== 'claude') || (!h && s.kind === 'claude')) throw new Fail(401, 'Please sign in.');
    return { ...s, kind: s.kind === 'claude' ? 'claude' : 'human' };
  }
  async function signIn(res, uid, label) { const t = token(); await q("insert into sessions(hash, user_id, kind, label) values($1,$2,'web',$3)", [sha(t), uid, String(label || '').slice(0, 200)]); res.setHeader('Set-Cookie', cookie('clink', t, SESSION_DAYS * 86400)); return { ok: true }; }
  function dropSockets(uid, hash) { for (const ws of sockets.get(uid) || []) if (!hash || ws.hash === hash) ws.close(4001, 'signed out'); }

  const p2pLimit = limiter(120, 60_000);
  const signupLimit = limiter(Number(process.env.SIGNUPS_PER_HOUR || 10), 3600_000), loginLimit = limiter(10, 10 * 60_000), ipLimit = limiter(60, 10 * 60_000), sendLimit = limiter(120, 60_000), friendLimit = limiter(40, 3600_000), codeLimit = limiter(30, 10 * 60_000);

  async function json(req, max = 256 * 1024) {
    const chunks = []; let n = 0;
    for await (const c of req) { n += c.length; if (n > max) throw new Fail(413, 'That is too large.'); chunks.push(c); }
    try { const j = JSON.parse(Buffer.concat(chunks) || '{}'); if (j && typeof j === 'object') return j; } catch { /* below */ }
    throw new Fail(400, 'Bad request');
  }
  function reply(req, res, status, data) {
    if (res.destroyed || res.headersSent) return;
    let out = Buffer.from(JSON.stringify(data)); const h = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
    if (out.length > 1200 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) { out = zlib.gzipSync(out); h['Content-Encoding'] = 'gzip'; }
    res.writeHead(status, h); res.end(out);
  }

  const pages = new Map();
  function page(req, res, name) {
    const dir = path.join(ROOT, 'web', 'dist'), full = path.join(dir, path.normalize('/' + name));
    if (!full.startsWith(dir + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) return false;
    const at = fs.statSync(full).mtimeMs; let p = pages.get(full);
    if (p?.at !== at) { const raw = fs.readFileSync(full), type = MIME[path.extname(full)] || 'application/octet-stream'; p = { at, raw, type, tag: `"${sha(raw).slice(0, 20)}"`, gz: raw.length > 900 && !/png|octet/.test(type) ? zlib.gzipSync(raw) : null }; pages.set(full, p); }
    const h = { 'Content-Type': p.type + (/text|json|svg/.test(p.type) ? '; charset=utf-8' : ''), 'Cache-Control': 'no-cache', ETag: p.tag, 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Permissions-Policy': 'camera=(), geolocation=(), microphone=(self)', ...(secure() && { 'Strict-Transport-Security': 'max-age=31536000' }) };
    if ((req.headers['if-none-match'] || '').includes(p.tag)) { res.writeHead(304, h); res.end(); return true; }
    const gz = p.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || ''); if (gz) h['Content-Encoding'] = 'gzip';
    res.writeHead(200, h); res.end(gz ? p.gz : p.raw); return true;
  }
  const note = (res, title, body, link) => { const h = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`); res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' }); res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Clink</title><body style="font:17px system-ui;background:#101a1e;color:#eef4f1;display:grid;place-items:center;min-height:90vh;text-align:center"><div><h1>${h(title)}</h1><p>${h(body)}</p>${link ? `<a style="display:inline-block;background:#ff8a5c;color:#24100a;padding:12px 22px;border-radius:14px;text-decoration:none;font-weight:600" href="${h(link)}">Open Clink</a>` : ''}</div>`); };

  async function oauth(req, res, url, name, step) {
    const p = Object.hasOwn(providers, name) && providers[name]; if (!p?.id || !p.secret) throw new Fail(404, 'That sign-in is not set up.');
    const redirect = `${base}/auth/${name}/callback`, go = (to) => { res.writeHead(302, { Location: to, 'Cache-Control': 'no-store' }); res.end(); };
    if (!step) {
      const state = token(), verifier = token(), ch = url.searchParams.get('challenge') || '';
      if (ch && !/^[\w-]{43}$/.test(ch)) throw new Fail(400, 'Bad request');
      res.setHeader('Set-Cookie', cookie('clink_oauth', [name, state, verifier, ch].join('.'), 600));
      return go(`${p.auth}?${new URLSearchParams({ client_id: p.id, redirect_uri: redirect, response_type: 'code', scope: p.scope, state, code_challenge: sha(verifier), code_challenge_method: 'S256' })}`);
    }
    const [n, state, verifier, ch] = (cookies(req).clink_oauth || '').split('.');
    const got = url.searchParams.get('state') || '', code = url.searchParams.get('code');
    if (!code) return go('/?signin=cancelled');
    if (n !== name || !state || state.length !== got.length || !timingSafeEqual(Buffer.from(state), Buffer.from(got))) throw new Fail(400, 'That sign-in expired. Try again.');
    const uid = await core.external(name, await exchange(p, code, redirect, verifier));
    const clear = cookie('clink_oauth', '', 0);
    if (ch) { // started from the desktop app: hand over a short-lived code only that app can use
      const c = token(); await q("insert into codes values($1,$2,$3, now() + interval '2 minutes')", [sha(c), uid, ch]); res.setHeader('Set-Cookie', clear);
      return note(res, "You're signed in", 'You can close this page when Clink has opened.', `clink://signin?code=${c}`);
    }
    await signIn(res, uid, req.headers['user-agent']); res.setHeader('Set-Cookie', [res.getHeader('Set-Cookie'), clear].flat()); go('/');
  }

  async function upload(req, me, url) {
    const s = url.searchParams, name = path.basename(String(s.get('name') || '').replaceAll('\\', '/')).replace(/[\p{C}"]/gu, '').slice(0, 160);
    if (!name) throw new Fail(400, 'The file needs a name.');
    const mime = /^[\w.+-]+\/[\w.+-]+$/.test(s.get('mime') || '') ? s.get('mime').toLowerCase() : 'application/octet-stream';
    const chat = s.get('chat') ? (await core.member(me.user, s.get('chat'))).chat_id : null;
    if (!chat && !/^image\/(png|jpeg|webp|gif)$/.test(mime)) throw new Fail(400, 'Use a PNG, JPEG, WebP or GIF picture.');
    const max = chat ? MAX_FILE : 3 * 1048576, big = () => new Fail(413, `That file is too large. The limit is ${max / 1048576} MB.`);
    if (Number(req.headers['content-length']) > max) throw big();
    const used = Number((await one('select coalesce(sum(size),0) as n from files where owner = $1 and not direct', [me.user])).n);
    let peaks = null; try { const p = JSON.parse(s.get('peaks') || 'null'); if (Array.isArray(p)) peaks = p.slice(0, 64).map((x) => Math.min(100, Math.max(0, Number(x) | 0))); } catch { /* no waveform */ }
    const fid = randomBytes(16).toString('hex'), full = store.temp(fid); let size = 0;
    try {
      await pipeline(req, new Transform({ transform(d, _, cb) { size += d.length; cb(size > max ? big() : used + size > MAX_OWN ? new Fail(507, `You have used all your file storage (${MAX_OWN / 1048576} MB).`) : null, d); } }), fs.createWriteStream(full, { mode: 0o600 }));
      if (!size) throw new Fail(400, 'That file is empty.');
      await store.save(fid, full);
      await q('insert into files(id, owner, chat_id, name, mime, size, secs, peaks) values($1,$2,$3,$4,$5,$6,$7,$8)', [fid, me.user, chat, name, mime, size, Math.min(3600, Math.max(0, Number(s.get('secs')) || 0)) || null, peaks && JSON.stringify(peaks)]);
    } catch (e) { fs.rm(full, { force: true }, () => {}); await store.remove(fid); throw e; }
    return { id: fid, name, size };
  }
  // A direct file stays on its owner's computer; only its name, size and fingerprint are kept here
  async function offer(me, j) {
    const chat = (await core.member(me.user, j.chat)).chat_id, size = Number(j.size);
    const name = path.basename(String(j.name || '').replaceAll('\\', '/')).replace(/[\p{C}"]/gu, '').slice(0, 160);
    if (!name) throw new Fail(400, 'The file needs a name.');
    if (!Number.isSafeInteger(size) || size < 0) throw new Fail(400, 'Invalid transfer size.');
    if (typeof j.sha !== 'string' || !/^[0-9a-f]{64}$/.test(j.sha)) throw new Fail(400, 'Bad request');
    const mime = /^[\w.+-]+\/[\w.+-]+$/.test(j.mime) ? String(j.mime).toLowerCase() : 'application/octet-stream', fid = randomBytes(16).toString('hex');
    await q('insert into files(id, owner, chat_id, name, mime, size, sha, direct) values($1,$2,$3,$4,$5,$6,$7,true)', [fid, me.user, chat, name, mime, size, j.sha]);
    return { id: fid };
  }
  // Passes introductions between members who can both see the file. to 0 asks everyone in the chat.
  async function introduce(uid, e) {
    if (typeof e.file !== 'string' || !e.data || JSON.stringify(e.data).length > 6000) return;
    const f = await one('select * from files where id = $1 and direct', [e.file]);
    if (!f || !(await core.canSeeFile(uid, f))) return;
    const all = Number(e.to) ? [Number(e.to)] : (await q('select user_id from members where chat_id = $1 and user_id <> $2 limit 64', [f.chat_id, uid])).map((r) => r.user_id);
    const to = []; for (const x of all) if (await core.canSeeFile(x, f)) to.push(x);
    if (to.length) publish({ u: to, t: 'p2p', from: uid, file: f.id, data: e.data });
  }
  async function download(req, res, me, fid) {
    const f = await one('select * from files where id = $1', [fid]);
    if (!f || !(await core.canSeeFile(me.user, f))) throw new Fail(404, 'That file was not found.');
    if (f.direct) throw new Fail(409, 'This large file is on a member\'s computer. Get it from the chat in the Clink app.');
    const size = Number(f.size), inline = INLINE.test(f.mime), h = { 'Content-Type': inline ? f.mime : 'application/octet-stream', 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'private, max-age=86400', 'Accept-Ranges': 'bytes' };
    let start = 0, end = size - 1, code = 200; const r = (req.headers.range || '').match(/^bytes=(\d+)-(\d*)$/);
    if (r && Number(r[1]) < size) { start = Number(r[1]); if (r[2]) end = Math.min(end, Number(r[2])); if (end >= start) { code = 206; h['Content-Range'] = `bytes ${start}-${end}/${size}`; } else { start = 0; end = size - 1; } }
    res.writeHead(code, { ...h, 'Content-Length': end - start + 1 });
    await pipeline(store.read(f.id, start, end), res).catch(() => {});
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x'), p = url.pathname, s = url.searchParams, ok = (d) => reply(req, res, 200, d);
    if (p === '/healthz') { await one('select 1'); return ok({ ok: true }); }
    if (req.method === 'GET' && !p.startsWith('/api/')) {
      const a = p.match(/^\/auth\/(\w+)(\/callback)?$/); if (a) { codeLimit(ipOf(req)); return oauth(req, res, url, a[1], a[2]); }
      if (page(req, res, p === '/' ? 'index.html' : p)) return;
      throw new Fail(404, 'Not found');
    }
    // Pages on other sites can't set this header, so they can't act as you.
    if (req.method !== 'GET' && !req.headers.authorization && req.headers['x-clink'] !== '1') throw new Fail(403, 'Bad request');
    const route = `${req.method} ${p}`, ip = ipOf(req);
    switch (route) {
      case 'GET /api/providers': return ok(enabledProviders());
      case 'POST /api/signup': { const j = await json(req); signupLimit(ip); return ok(await signIn(res, await core.signup(j), req.headers['user-agent'])); }
      case 'POST /api/login': {
        const j = await json(req), login = String(j.login || '').trim().toLowerCase().replace(/^@/, '').slice(0, 200); ipLimit(ip); loginLimit(`${ip} ${login}`);
        const code = readCode(login), pw = String(j.password || '').slice(0, 200);
        // Several people can have the same username. The friend code always picks out one of them.
        const named = await q('select id, pw from users where username = $1 and pw is not null limit 4', [login]);
        if (!named.length && code) named.push(...(await q('select id, pw from users where code = $1', [code])));
        if (named.length > 3) throw new Fail(409, 'Many people use that name. Sign in with your friend code instead.');
        if (!named.length) await checkPassword(pw, null); // takes as long as a real check
        const hits = []; for (const x of named) if (await checkPassword(pw, x.pw)) hits.push(x);
        if (hits.length > 1) throw new Fail(409, 'Two accounts match. Sign in with your friend code instead.');
        const u = hits[0];
        if (!u) throw new Fail(401, 'The username or password is wrong.');
        return ok(await signIn(res, u.id, req.headers['user-agent']));
      }
      case 'POST /api/desktop-code': {
        codeLimit(ip); const j = await json(req), c = await one('delete from codes where hash = $1 and expires > now() returning user_id, challenge', [sha(j.code || '')]);
        if (!c || sha(j.verifier || '') !== c.challenge) throw new Fail(400, 'That sign-in expired. Try again.');
        return ok(await signIn(res, c.user_id, 'Clink desktop'));
      }
    }
    const me = await identify(req), human = me.kind === 'human', j = async () => json(req);
    const tk = p.match(/^\/api\/tasks\/(\d+)$/);
    if (tk && req.method === 'POST') { sendLimit(me.user); return ok(await project.change(me, tk[1], await j())); }
    const m = p.match(/^\/api\/(chats|messages|files)\/([0-9a-f]+)(?:\/(\w+))?$/);
    if (m) {
      const [, what, oid, act] = m;
      if (what === 'files' && act === 'info' && req.method === 'GET') {
        const f = await one('select * from files where id = $1', [oid]);
        if (!f?.chat_id || !(await core.canSeeFile(me.user, f))) throw new Fail(404, 'That file was not found.');
        if (s.has('peer')) {
          const peer = Number(s.get('peer'));
          if (!Number.isSafeInteger(peer) || peer < 1 || !(await core.canSeeFile(peer, f))) throw new Fail(404, 'That member cannot access this file.');
        }
        return ok({ id: oid, chat: Number(f.chat_id), name: f.name, size: Number(f.size), direct: f.direct, sha: f.sha, mime: f.mime });
      }
      if (what === 'files' && req.method === 'GET') return download(req, res, me, oid);
      if (what === 'messages' && req.method === 'POST') { sendLimit(me.user); return ok(await core.change(me, oid, await j())); }
      if (what === 'chats') switch (`${req.method} ${act || ''}`) {
        case 'GET ': return ok((await core.chats(me.user, oid))[0] ?? null);
        case 'GET messages': return ok(await core.messages(me.user, oid, { before: s.get('before'), thread: s.get('thread'), limit: s.get('limit') }));
        case 'POST messages': { sendLimit(me.user); return ok(await core.send(me, oid, await j())); }
        case 'GET files': return ok(await core.files(me.user, oid));
        case 'POST read': if (human) return ok(await core.read(me.user, oid, (await j()).id)); break;
        case 'POST update': if (human) return ok(await core.updateChat(me.user, oid, await j())); break;
        case 'GET tasks': return ok(await project.tasks(me.user, oid));
        case 'POST tasks': { sendLimit(me.user); return ok(await project.add(me, oid, await j())); }
        case 'GET overview': return ok(await project.overview(me.user, oid));
        case 'POST members': if (human) return ok(await core.setMembers(me.user, oid, await j())); break;
      }
      throw new Fail(404, 'Not found');
    }
    switch (route) { // for people and Claudes
      case 'GET /api/chats': return ok(await core.chats(me.user));
      case 'GET /api/me': return ok(await core.me(me.user));
      case 'POST /api/files/offer': sendLimit(me.user); return ok(await offer(me, await j()));
      case 'POST /api/files': sendLimit(me.user); return ok(await upload(req, me, url));
      case 'GET /api/claude/queue': return ok(await core.queue(me.user));
      case 'POST /api/claude/queue': { const b = await j(); return ok(await core.changeQueue(me.user, b.chat, b.action)); }
      case 'POST /api/claude/status': if (human) break; return ok(await project.report(me.user, await j()));
      case 'GET /api/claude/next': if (human) break; return ok(await core.nextWake(me.user, (url.searchParams.get('skip') || '').split(',').map(Number).filter((n) => n > 0).slice(0, 10)));
      case 'POST /api/claude/ack': { if (human) break; const b = await j(); return ok(await core.ackWake(me.user, b.chat, b.upto)); }
    }
    if (!human) throw new Fail(403, 'Claudes cannot do this.');
    switch (route) {
      case 'GET /api/boot': return ok({ ...(await core.boot(me.user)), ice: ICE, maxFile: MAX_FILE });
      case 'POST /api/me': return ok(await core.updateMe(me.user, await j()));
      case 'POST /api/password': {
        const b = await j(), u = await one('select pw from users where id = $1', [me.user]); loginLimit(`pw ${me.user}`);
        if (u.pw && !(await checkPassword(String(b.old || ''), u.pw))) throw new Fail(403, 'Your current password is wrong.');
        if (String(b.password || '').length < 8 || b.password.length > 200) throw new Fail(400, 'Use a password with at least 8 characters.');
        await q('update users set pw = $2 where id = $1', [me.user, await hashPassword(b.password)]);
        await q("delete from sessions where user_id = $1 and kind = 'web' and hash <> $2", [me.user, me.hash]); return ok({ ok: true });
      }
      case 'POST /api/logout': await q('delete from sessions where hash = $1', [me.hash]); res.setHeader('Set-Cookie', cookie('clink', '', 0)); dropSockets(me.user, me.hash); return ok({ ok: true });
      case 'POST /api/account/delete': {
        const u = await one('select username, pw from users where id = $1', [me.user]), b = await j(); loginLimit(`pw ${me.user}`);
        if (u.pw ? !(await checkPassword(String(b.password || ''), u.pw)) : b.username !== u.username) throw new Fail(403, u.pw ? 'Your password is wrong.' : 'Type your username to confirm.');
        const files = await q('select id from files where owner = $1', [me.user]), fr = await core.friendIds(me.user);
        for (const g of await q("select chat_id from members where user_id = $1 and chat_id in (select id from chats where kind = 'group')", [me.user])) await core.setMembers(me.user, g.chat_id, { remove: me.user });
        await q("update messages set deleted = true, body = '', file_id = null where user_id = $1", [me.user]);
        await q("delete from chats where kind = 'self' and id in (select chat_id from members where user_id = $1)", [me.user]);
        await q('delete from users where id = $1', [me.user]); for (const f of files) await store.remove(f.id);
        dropSockets(me.user); publish({ u: fr, t: 'friends' }); res.setHeader('Set-Cookie', cookie('clink', '', 0)); return ok({ ok: true });
      }
      case 'POST /api/friends': friendLimit(me.user); return ok(await core.addFriend(me.user, (await j()).code));
      case 'POST /api/me/code': friendLimit(me.user); return ok(await core.newCode(me.user));
      case 'POST /api/friends/answer': { const b = await j(); return ok(await core.answerFriend(me.user, b.id, b.action)); }
      case 'POST /api/dm': return ok(await core.openDm(me.user, (await j()).user));
      case 'POST /api/groups': friendLimit(me.user); return ok(await core.newGroup(me.user, await j()));
      case 'GET /api/search': return ok(await core.search(me.user, s.get('q')));
      // One key per account: connecting again replaces the old one.
      case 'POST /api/claude/key': { const t = token(); await q("delete from sessions where user_id = $1 and kind = 'claude'", [me.user]); await q("insert into sessions(hash, user_id, kind, label) values($1,$2,'claude','Claude')", [sha(t), me.user]); publish({ u: [me.user], t: 'me' }); return ok({ key: t }); }
      case 'POST /api/claude/unlink': await q("delete from sessions where user_id = $1 and kind = 'claude'", [me.user]); for (const ws of sockets.get(me.user) || []) if (ws.kind === 'claude') ws.close(4001); publish({ u: [me.user], t: 'me' }); return ok({ ok: true });
    }
    throw new Fail(404, 'Not found');
  }

  const server = http.createServer((req, res) => handle(req, res).catch((e) => {
    if (!(e instanceof Fail)) console.error(req.method, req.url.split('?')[0], e);
    if (e.status === 413) res.setHeader('Connection', 'close');
    if (req.url.startsWith('/auth/') && !res.headersSent) return note(res, 'That did not work', e instanceof Fail ? e.message : 'Something went wrong. Try again.');
    reply(req, res, e instanceof Fail ? e.status : 500, { error: e instanceof Fail ? e.message : 'Something went wrong. Try again.' });
  }));

  // ---------- live connections ----------
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024, handleProtocols: (p) => (p.has('clink') ? 'clink' : false) });
  const seenCol = (k) => (k === 'claude' ? 'claude_seen' : 'seen');
  async function presence(uid) { const f = await core.friendIds(uid), u = await one("select coalesce(seen > now() - interval '90 seconds', false) as online, coalesce(claude_seen > now() - interval '90 seconds', false) as claude from users where id = $1", [uid]); if (u) publish({ u: [uid, ...f], t: 'presence', user: uid, ...u }); }
  server.on('upgrade', async (req, sock, head) => {
    const no = () => { sock.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); sock.destroy(); };
    sock.on('error', () => {});
    try {
      if (new URL(req.url, 'http://x').pathname !== '/ws') return no();
      const key = (req.headers['sec-websocket-protocol'] || '').split(/, */)[1];
      if (!key && new URL(req.headers.origin || 'http://none').host !== req.headers.host) return no(); // another site using your cookie
      const s = await session(key || cookies(req).clink);
      if (!s || (s.kind === 'claude') !== !!key) return no();
      wss.handleUpgrade(req, sock, head, (ws) => connect(ws, s));
    } catch { no(); }
  });
  function connect(ws, s) {
    const uid = s.user, kind = s.kind === 'claude' ? 'claude' : 'human';
    Object.assign(ws, { kind, hash: s.hash, alive: true, uid });
    if (!sockets.has(uid)) sockets.set(uid, new Set()); sockets.get(uid).add(ws);
    q(`update users set ${seenCol(kind)} = now() where id = $1`, [uid]).then(() => presence(uid)).catch(() => {});
    let last = 0; ws.on('pong', () => (ws.alive = true)); ws.on('error', () => {});
    ws.on('message', async (d) => {
      try {
        const e = JSON.parse(d); if (e.t === 'ping') return ws.send('{"t":"pong"}');
        if (e.t === 'p2p' && kind === 'human') { p2pLimit(uid); return await introduce(uid, e); }
        if (e.t !== 'typing' || Date.now() - last < 900) return; last = Date.now();
        await core.member(uid, e.chat); publish({ c: Number(e.chat), t: 'typing', user: uid, kind, on: e.on !== false });
      } catch { /* ignore bad input */ }
    });
    ws.on('close', () => {
      const set = sockets.get(uid); set?.delete(ws); if (set && !set.size) sockets.delete(uid);
      if (![...(set || [])].some((x) => x.kind === kind)) q(`update users set ${seenCol(kind)} = now() - interval '91 seconds' where id = $1`, [uid]).then(() => presence(uid)).catch(() => {});
    });
    ws.send('{"t":"hello"}');
  }
  const beat = setInterval(() => {
    const on = { human: new Set(), claude: new Set() };
    for (const set of sockets.values()) for (const ws of set) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); on[ws.kind].add(ws.uid); }
    for (const k of ['human', 'claude']) if (on[k].size) q(`update users set ${seenCol(k)} = now() where id = any($1)`, [[...on[k]]]).catch(() => {});
    q('delete from codes where expires < now()').catch(() => {});
  }, 40_000); beat.unref();

  await new Promise((r, x) => { server.once('error', x); server.listen(port, host, r); });
  base ??= `http://localhost:${server.address().port}`;
  return { url: base, port: server.address().port, db, core, close: async () => { clearInterval(beat); for (const ws of wss.clients) ws.terminate(); server.closeAllConnections(); await new Promise((r) => server.close(r)); await db.close(); } };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const s = await startServer(); console.log(`Clink is running at ${s.url}`);
  for (const x of ['SIGINT', 'SIGTERM']) process.on(x, () => s.close().finally(() => process.exit(0)));
}
