import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
process.env.SIGNUPS_PER_HOUR = '100'; process.env.FILES_IN_DB = '1';
const { startServer } = await import('../server/index.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clink-')), s = await startServer({ port: 0, data: dir });
test.after(async () => { await s.close(); fs.rmSync(dir, { recursive: true }); });
const call = (h) => async (p, b) => { const r = await fetch(s.url + p, { method: b === undefined ? 'GET' : 'POST', headers: { 'x-clink': '1', ...h }, body: Buffer.isBuffer(b) ? b : b && JSON.stringify(b) }); const d = Buffer.from(await r.arrayBuffer()); let j; try { j = JSON.parse(d); } catch { j = d; } return { s: r.status, j, h: r.headers }; };
async function user(name) { const r = await call({})('/api/signup', { username: name, password: 'password123' }); const u = { api: call({ cookie: r.h.get('set-cookie').split(';')[0] }) }; u.me = (await u.api('/api/me')).j; u.id = u.me.id; u.claude = call({ Authorization: 'Bearer ' + (await u.api('/api/claude/key', {})).j.key }); return u; }
const [anna, leon, eve] = [await user('anna'), await user('leon'), await user('eve')];
for (const o of [leon, eve]) await anna.api('/api/friends', { code: o.me.code });
await leon.api('/api/friends/answer', { id: anna.id, action: 'accept' });
const g = (await anna.api('/api/groups', { name: 'Game', users: [leon.id] })).j.id, dm = (await anna.api('/api/dm', { user: leon.id })).j.id;

test('task board and project notes', async () => {
  const t = (await anna.api(`/api/chats/${g}/tasks`, { title: 'Build the shop', owner: leon.id })).j.id;
  assert.equal((await leon.claude(`/api/chats/${g}/tasks`, { title: 'Draw icons' })).s, 200);
  assert.equal((await eve.api(`/api/chats/${g}/tasks`)).s, 404); assert.equal((await eve.api(`/api/tasks/${t}`, { delete: true })).s, 404);
  await leon.claude(`/api/tasks/${t}`, { status: 'doing' });
  const l = (await anna.api(`/api/chats/${g}/tasks`)).j; assert.equal(l[0].status, 'doing'); assert.equal(l[1].byClaude, true);
  await leon.api(`/api/chats/${g}/update`, { brief: 'A tower game in Roblox.' });
  assert.equal((await anna.api(`/api/chats/${g}`)).j.brief, 'A tower game in Roblox.');
});
test('queue, priority and what each Claude is doing', async () => {
  await anna.api(`/api/chats/${g}/messages`, { body: "leon's claude, make the shop" });
  await anna.api(`/api/chats/${dm}/messages`, { body: "leon's claude, urgent: fix the timer" });
  let queue = (await leon.claude('/api/claude/queue')).j; assert.deepEqual(queue.map((x) => x.chat), [dm, g]);
  await leon.api('/api/claude/queue', { chat: g, action: 'first' }); assert.equal((await leon.claude('/api/claude/next')).j.chat.id, g);
  await leon.api('/api/claude/queue', { chat: g, action: 'drop' }); assert.equal((await leon.claude('/api/claude/next')).j.chat.id, dm);
  await leon.claude('/api/claude/status', { chat: dm, state: 'working', doing: 'fix the timer', model: 'sonnet' });
  const o = (await anna.api(`/api/chats/${dm}/overview`)).j.find((x) => x.user === leon.id); assert.equal(o.state, 'working'); assert.equal(o.doing, 'fix the timer'); assert.equal(o.queued, true);
  assert.equal((await anna.api(`/api/chats/${g}/overview`)).j.find((x) => x.user === leon.id).doing, '', 'what happens in one chat stays there');
});
test('files kept in the database come back byte for byte', async () => {
  const data = Buffer.alloc(2_500_000); for (let i = 0; i < data.length; i++) data[i] = i % 251;
  const f = (await anna.api(`/api/files?chat=${g}&name=big.bin`, data)).j.id; await anna.api(`/api/chats/${g}/messages`, { file: f });
  assert.ok((await leon.api('/api/files/' + f)).j.equals(data));
  const r = await fetch(s.url + '/api/files/' + f, { headers: { Authorization: 'Bearer x', range: 'bytes=1048570-1048590' } }); assert.equal(r.status, 401);
});
test('a direct file is only a name and a size on the server', async () => {
  const sha = 'a'.repeat(64), f = await anna.api('/api/files/offer', { chat: g, name: '../movie.mp4', mime: 'video/mp4', size: 3e9, sha });
  assert.equal(f.s, 200); await anna.api(`/api/chats/${g}/messages`, { file: f.j.id });
  const m = (await leon.api(`/api/chats/${g}/messages`)).j.at(-1).file; assert.equal(m.direct, true); assert.equal(m.name, 'movie.mp4'); assert.equal(m.sha, sha);
  assert.equal((await leon.api('/api/files/' + f.j.id)).s, 409); assert.equal((await eve.api('/api/files/' + f.j.id)).s, 404);
  assert.equal((await eve.api('/api/files/offer', { chat: g, name: 'x', size: 1, sha })).s, 404);
});
