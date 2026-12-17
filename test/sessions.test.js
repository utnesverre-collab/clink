import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn } from 'node:child_process';
import { appSessions } from '../plugin/clink/bin/clink.mjs';
process.env.SIGNUPS_PER_HOUR = '100';
const { startServer } = await import('../server/index.js');

const tmp = (t) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clink-s-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const id = (n) => `${n}0000000-0000-4000-8000-000000000000`;
// What the Claude desktop app keeps for each session it shows
function record(app, n, more) {
  const dir = path.join(app, 'claude-code-sessions', 'account', 'org'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `local_${id(n)}.json`), JSON.stringify({ cliSessionId: id(n + 1), cwd: app, title: `Session ${n}`, lastActivityAt: n, ...more }));
}

test('the sessions offered are the open ones with a folder, newest first', (t) => {
  const app = tmp(t); process.env.CLAUDE_APP_DIR = app; t.after(() => delete process.env.CLAUDE_APP_DIR);
  record(app, 1); record(app, 3); record(app, 5, { isArchived: true }); record(app, 7, { cwd: path.join(app, 'gone') });
  assert.deepEqual(appSessions().map((s) => [s.title, s.first, s.id]), [['Session 3', id(3), id(4)], ['Session 1', id(1), id(2)]]);
});

test('a picked session is the one that answers, in its own folder, and is kept', { skip: process.platform === 'win32' }, async (t) => {
  const dir = tmp(t), project = path.join(dir, 'project'), home = path.join(dir, 'home'), seen = path.join(dir, 'seen.jsonl'), fake = path.join(dir, 'claude');
  fs.mkdirSync(project); fs.mkdirSync(home);
  // Stands in for Claude Code, so no account or usage is needed. It reports a very large memory.
  fs.writeFileSync(fake, `#!${process.execPath}
const fs = require('fs'), a = process.argv, id = a[a.indexOf('--resume') + 1] || a[a.indexOf('--session-id') + 1];
fs.appendFileSync(${JSON.stringify(seen)}, JSON.stringify({ args: a.slice(2), cwd: process.cwd() }) + '\\n');
console.log(JSON.stringify({ type: 'result', session_id: id, result: 'done', usage: { input_tokens: 900000 } }));
`, { mode: 0o755 });
  const s = await startServer({ port: 0, data: path.join(dir, 'data') }); t.after(() => s.close());
  const call = (h) => async (p, b) => { const r = await fetch(s.url + p, { method: b === undefined ? 'GET' : 'POST', headers: { 'x-clink': '1', ...h }, body: b && JSON.stringify(b) }); return [await r.json(), r]; };
  const [, r] = await call({})('/api/signup', { username: 'mia', password: 'password123' });
  const api = call({ cookie: r.headers.get('set-cookie').split(';')[0] }), chat = (await api('/api/chats'))[0].find((c) => c.kind === 'self').id;
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ url: s.url, key: (await api('/api/claude/key', {}))[0].key }));

  const runner = spawn(process.execPath, ['plugin/clink/bin/clink.mjs', 'run'], { env: { ...process.env, CLINK_HOME: home, CLINK_CLAUDE: fake, CLINK_APP: '1' }, stdio: ['pipe', 'pipe', 'ignore'] });
  t.after(() => runner.kill());
  runner.stdin.write(JSON.stringify({ cmd: 'use', chat, first: id(1), id: id(2), cwd: project }) + '\n');
  const turns = () => (fs.existsSync(seen) ? fs.readFileSync(seen, 'utf8').trim().split('\n').map(JSON.parse) : []);
  const until = async (ok) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise((go) => setTimeout(go, 100)); assert.ok(ok()); };
  const chats = () => { try { return JSON.parse(fs.readFileSync(path.join(home, 'chats.json'), 'utf8'))[chat]; } catch { return null; } };
  await until(() => chats()?.session?.kept);
  for (const n of [1, 2]) {
    await api(`/api/chats/${chat}/messages`, { body: `carry on ${n}` });
    await until(() => turns().length === n);
    await new Promise((go) => setTimeout(go, 500));
  }
  for (const turn of turns()) {
    assert.equal(turn.args[turn.args.indexOf('--resume') + 1], id(2));
    assert.equal(turn.cwd, project);
  }
  assert.equal(chats().session.first, id(1), 'a large memory does not drop a session you picked');
});
