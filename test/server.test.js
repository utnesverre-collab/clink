import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createHash } from 'node:crypto';
import WebSocket from 'ws';
import { providers } from '../server/auth.js';
process.env.SIGNUPS_PER_HOUR = '100';
const { startServer } = await import('../server/index.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clink-')), s = await startServer({ port: 0, data: dir });
test.after(async () => { await s.close(); fs.rmSync(dir, { recursive: true }); });

const call = (h) => async (p, body, method = body === undefined ? 'GET' : 'POST') => { const r = await fetch(s.url + p, { method, headers: { 'x-clink': '1', ...h }, body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body), redirect: 'manual' }); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { s: r.status, j, h: r.headers }; };
const codes = {};
async function user(name) { const r = await call({})('/api/signup', { username: name, password: 'password123', name: name[0].toUpperCase() + name.slice(1) }); assert.equal(r.s, 200, JSON.stringify(r.j)); const cookie = r.h.get('set-cookie').split(';')[0], u = { cookie, api: call({ cookie }) }; u.me = (await u.api('/api/boot')).j.me; u.id = u.me.id; u.code = u.me.code; codes[name] = u.code; u.claude = call({ Authorization: 'Bearer ' + (u.key = (await u.api('/api/claude/key', {})).j.key) }); return u; }
const [anna, leon, mia, eve] = [await user('anna'), await user('leon'), await user('mia'), await user('eve')];
const befriend = async (a, b, n) => { await a.api('/api/friends', { code: codes[n] }); assert.equal((await b.api('/api/friends/answer', { id: a.id, action: 'accept' })).s, 200); };
let dm, group;

test('sign-up and login', async () => {
  const a = call({});
  assert.equal((await a('/api/signup', { username: 'x', password: 'password123' })).s, 400);
  assert.equal((await a('/api/signup', { username: 'shorty', password: '123' })).s, 400);
  assert.equal((await a('/api/login', { login: 'Anna', password: 'nope' })).s, 401);
  assert.equal((await a('/api/login', { login: 'Anna', password: 'password123' })).s, 200);
  assert.equal((await a('/api/boot')).s, 401);
  const r = await fetch(s.url + '/api/logout', { method: 'POST', headers: { cookie: anna.cookie } }); assert.equal(r.status, 403, 'needs the app header');
  for (let i = 0; i < 12; i++) await a('/api/login', { login: 'leon', password: 'x' });
  assert.equal((await a('/api/login', { login: 'leon', password: 'password123' })).s, 429);
});
test('two people can have the same name', async () => {
  const a = call({}), made = [];
  for (const password of ['first-password', 'second-password']) { const r = await a('/api/signup', { username: 'Sam', password }); assert.equal(r.s, 200); made.push((await call({ cookie: r.h.get('set-cookie').split(';')[0] })('/api/me')).j); }
  assert.notEqual(made[0].code, made[1].code);
  for (const [i, password] of ['first-password', 'second-password'].entries()) { const r = await a('/api/login', { login: 'sam', password }); assert.equal(r.s, 200); assert.equal((await call({ cookie: r.h.get('set-cookie').split(';')[0] })('/api/me')).j.id, made[i].id); }
  assert.equal((await a('/api/login', { login: made[1].code.replace('-', '').toLowerCase(), password: 'second-password' })).s, 200);
  assert.equal((await eve.api('/api/friends', { code: 'sam' })).s, 404, 'names are not enough to add someone');
});
test('friends come before chats', async () => {
  assert.equal((await anna.api('/api/dm', { user: leon.id })).s, 403);
  await befriend(anna, leon, 'leon'); await befriend(anna, mia, 'mia');
  dm = (await anna.api('/api/dm', { user: leon.id })).j.id; assert.equal((await leon.api('/api/dm', { user: anna.id })).j.id, dm);
  assert.equal((await anna.api('/api/groups', { name: 'G', users: [eve.id] })).s, 403);
  group = (await anna.api('/api/groups', { name: 'Game', users: [leon.id, mia.id] })).j.id;
});
test('others cannot read, write or fetch files', async () => {
  for (const p of [`/api/chats/${dm}/messages`, `/api/chats/${dm}/files`]) assert.equal((await eve.api(p)).s, 404);
  assert.equal((await eve.api(`/api/chats/${dm}/messages`, { body: 'hi' })).s, 404);
  const f = (await anna.api(`/api/files?chat=${dm}&name=a.html&mime=text/html`, Buffer.from('<script>'))).j.id;
  assert.equal((await leon.api('/api/files/' + f)).s, 404, 'not sent yet');
  await anna.api(`/api/chats/${dm}/messages`, { file: f });
  const g = await leon.api('/api/files/' + f); assert.equal(g.s, 200); assert.match(g.h.get('content-disposition'), /^attachment/); assert.equal(g.h.get('content-type'), 'application/octet-stream');
  assert.equal((await eve.api('/api/files/' + f)).s, 404);
  assert.equal((await leon.api(`/api/chats/${dm}/messages`, { file: f })).s, 400, 'only the owner can send it');
});
test('who wakes a Claude', async () => {
  const w = async (u, body, want, extra) => { const r = await u.api(`/api/chats/${group}/messages`, { body, ...extra }); assert.equal(r.j.woken, want, body); return r.j.id; };
  await w(anna, 'lol nice', 0); await w(anna, 'claude make a menu', 1); await w(anna, "hey leons claude, fix it", 1); await w(anna, "Leon's Claude fix it", 1);
  await w(anna, '@claudes go', 3);
});
test('claude_who and claude switch', async () => {
  await mia.api('/api/me', { claudeWho: 'me' });
  assert.equal((await anna.api(`/api/chats/${group}/messages`, { body: "mia's claude hi" })).j.woken, 0);
  await leon.api(`/api/chats/${group}/update`, { claudeOn: false });
  assert.equal((await anna.api(`/api/chats/${group}/messages`, { body: "@Leon's Claude hi" })).j.woken, 0);
  assert.equal((await leon.claude(`/api/chats/${group}/messages`, { body: 'x' })).s, 403);
  await leon.api(`/api/chats/${group}/update`, { claudeOn: true });
});
test('backstage waits for the next wake', async () => {
  while ((await leon.claude('/api/claude/next')).j) { const n = (await leon.claude('/api/claude/next')).j; await leon.claude('/api/claude/ack', { chat: n.chat.id, upto: n.upto }); }
  const r = await anna.claude(`/api/chats/${group}/messages`, { body: "@claudes @Leon's Claude plan: shop first", thread: 'backstage' });
  assert.equal(r.j.woken, 0); assert.equal((await leon.claude('/api/claude/next')).j, null);
  assert.equal((await anna.api(`/api/chats/${group}/messages`, { body: 'x', thread: 'backstage' })).s, 403);
  await anna.api(`/api/chats/${group}/messages`, { body: "leon's claude, start" });
  const n = (await leon.claude('/api/claude/next')).j; assert.ok(n.messages.some((m) => m.thread === 'backstage')); assert.ok(n.messages.some((m) => /start/.test(m.body)));
  await leon.claude('/api/claude/ack', { chat: n.chat.id, upto: n.upto }); assert.equal((await leon.claude('/api/claude/next')).j, null);
  assert.equal((await leon.api('/api/boot')).j.me.wakesToday >= 1, true);
});
test('Claudes calling each other stop by themselves', async () => {
  let woken = 0; for (let i = 0; i < 16; i++) woken += (await anna.claude(`/api/chats/${group}/messages`, { body: "@Leon's Claude again" })).j.woken;
  assert.ok(woken >= 10 && woken < 16, String(woken));
});
test('a Claude key cannot manage the account', async () => { for (const [p, b] of [['/api/boot'], ['/api/me', { name: 'x' }], ['/api/friends', { code: 'x' }], ['/api/account/delete', {}], ['/api/claude/key', {}]]) assert.equal((await anna.claude(p, b)).s, 403, p); });
test('groups: late joiners, roles, removal', async () => {
  await befriend(anna, eve, 'eve'); assert.equal((await leon.api(`/api/chats/${group}/members`, { add: [anna.id] })).s, 403);
  assert.equal((await anna.api(`/api/chats/${group}/members`, { add: [eve.id] })).s, 200);
  const l = (await eve.api(`/api/chats/${group}/messages`)).j; assert.equal(l.length, 1); assert.match(l[0].body, /added Eve/);
  assert.equal((await leon.api(`/api/chats/${group}/members`, { remove: eve.id })).s, 403);
  await anna.api(`/api/chats/${group}/members`, { remove: eve.id }); assert.equal((await eve.api(`/api/chats/${group}/messages`)).s, 404);
});
test('edit, delete, react', async () => {
  const id = (await anna.api(`/api/chats/${dm}/messages`, { body: 'helo' })).j.id;
  assert.equal((await leon.api('/api/messages/' + id, { body: 'x' })).s, 403); assert.equal((await leon.api('/api/messages/' + id, { delete: true })).s, 403); assert.equal((await eve.api('/api/messages/' + id, { emoji: '👍' })).s, 404);
  await anna.api('/api/messages/' + id, { body: 'hello' }); await leon.api('/api/messages/' + id, { emoji: '👍' });
  let m = (await leon.api(`/api/chats/${dm}/messages`)).j.at(-1); assert.equal(m.body, 'hello'); assert.ok(m.edited); assert.equal(m.reactions.length, 1);
  await anna.api('/api/messages/' + id, { delete: true }); m = (await leon.api(`/api/chats/${dm}/messages`)).j.at(-1); assert.equal(m.body, ''); assert.ok(m.deleted);
});
test('live messages, only to members', async () => {
  const open = (u, o = s.url) => new Promise((r, x) => { const w = new WebSocket(s.url.replace('http', 'ws') + '/ws', { headers: { cookie: u.cookie, origin: o } }); w.got = []; w.on('message', (d) => { const e = JSON.parse(d); w.got.push(e); if (e.t === 'hello') r(w); }); w.on('error', x); });
  await assert.rejects(open(anna, 'https://evil.example')); const [l, e] = [await open(leon), await open(eve)];
  await anna.api(`/api/chats/${dm}/messages`, { body: 'live!' }); await new Promise((r) => setTimeout(r, 300));
  assert.ok(l.got.some((x) => x.t === 'msg' && x.m.body === 'live!')); assert.ok(!e.got.some((x) => x.t === 'msg')); l.close(); e.close();
});
test('direct offers and introductions require chat access, including Claude metadata requests', async (t) => {
  const meta = { chat: dm, name: 'folder', size: 80e9, sha: 'a'.repeat(64) };
  const f = await anna.claude('/api/files/offer', meta);
  assert.equal(f.s, 200);
  const file = f.j.id;
  assert.equal((await anna.claude(`/api/chats/${dm}/messages`, { file })).s, 200);
  assert.equal((await leon.claude(`/api/files/${file}/info`)).j.size, meta.size);
  assert.equal((await eve.claude(`/api/files/${file}/info`)).s, 404);
  assert.equal((await anna.api(`/api/files/${file}/info?peer=${eve.id}`)).s, 404);
  assert.equal((await anna.api(`/api/files/${file}/info?peer=${leon.id}`)).s, 200);
  const open = (u) => new Promise((resolve, reject) => {
    const w = new WebSocket(s.url.replace('http', 'ws') + '/ws', { headers: { cookie: u.cookie, origin: s.url } });
    t.after(() => w.terminate()); w.on('error', reject);
    w.once('message', () => resolve(w));
  });
  const [owner, member, outsider] = await Promise.all([anna, leon, eve].map(open));
  const got = [];
  owner.on('message', (d) => { const e = JSON.parse(d); if (e.t === 'p2p') got.push(e.from); });
  for (const w of [outsider, member]) w.send(JSON.stringify({ t: 'p2p', to: anna.id, file, data: { v: 2, want: 1, conn: 'test' } }));
  await new Promise((r) => setTimeout(r, 500));
  assert.deepEqual(got, [leon.id]);
});
test('blocking stops messages', async () => { await leon.api('/api/friends/answer', { id: anna.id, action: 'block' }); assert.equal((await anna.api(`/api/chats/${dm}/messages`, { body: 'x' })).s, 403); assert.ok((await anna.api('/api/friends', { code: leon.code })).j.sent); assert.ok(!(await leon.api('/api/boot')).j.friends.some((f) => f.status === 'pending')); });
test('sign-in with another service, in the browser and from the desktop app', async () => {
  const p = providers.google, real = globalThis.fetch; p.id = 'id'; p.secret = 'sec';
  globalThis.fetch = async (u, o) => (String(u) === p.tokenUrl ? new Response(JSON.stringify({ access_token: 't' })) : String(u).includes('userinfo') ? new Response(JSON.stringify({ sub: '42', name: 'Gina G', email: 'g@x.no', email_verified: true })) : real(u, o));
  try {
    const go = async (q) => { const a = await call({})('/auth/google' + q), c = a.h.get('set-cookie').split(';')[0], st = new URL(a.h.get('location')).searchParams.get('state'); return { c, st }; };
    const x = await go(''); assert.match((await call({ cookie: x.c })('/auth/google/callback?code=1&state=wrong')).j, /expired/);
    const r = await call({ cookie: x.c })(`/auth/google/callback?code=1&state=${x.st}`); assert.equal(r.s, 302);
    const v = 'verifier', ch = createHash('sha256').update(v).digest('base64url'), d = await go('?challenge=' + ch), pg = (await call({ cookie: d.c })(`/auth/google/callback?code=1&state=${d.st}`)).j, code = pg.match(/code=([\w-]+)/)[1];
    assert.equal((await call({})('/api/desktop-code', { code, verifier: 'stolen' })).s, 400);
    const d2 = await go('?challenge=' + ch), code2 = (await call({ cookie: d2.c })(`/auth/google/callback?code=1&state=${d2.st}`)).j.match(/code=([\w-]+)/)[1];
    const ok = await call({})('/api/desktop-code', { code: code2, verifier: v }); assert.equal(ok.s, 200);
    assert.equal((await call({ cookie: ok.h.get('set-cookie').split(';')[0] })('/api/boot')).j.me.username, 'ginag'); assert.equal((await call({})('/api/desktop-code', { code: code2, verifier: v })).s, 400);
  } finally { globalThis.fetch = real; p.id = p.secret = undefined; }
});
test('settings are checked, accounts can be deleted', async () => {
  const r = await mia.api('/api/me', { settings: { accent: 'sky', backdrop: '<script>', evil: 1 } }); assert.deepEqual(r.j.settings, { accent: 'sky' });
  assert.equal((await mia.api('/api/account/delete', { password: 'no' })).s, 403); assert.equal((await mia.api('/api/account/delete', { password: 'password123' })).s, 200); assert.equal((await mia.api('/api/boot')).s, 401);
});
