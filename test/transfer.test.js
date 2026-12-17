import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import T from '../plugin/clink/bin/transfer.cjs';
import { pull, serve } from '../web/src/wire.js';

function fixture(t) {
  const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pieces-')), dir = path.join(home, 'out');
  fs.mkdirSync(dir);
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return { home, dir };
}
async function copy(home, dir, entry, limit = T.PART) {
  const read = T.sender(entry, limit);
  const d = await T.receive(home, dir, entry.info, await read(-1, 0), undefined, limit);
  for (let n = d.next(); !n.done; n = d.next()) await d.put(n.index, await read(n.index, n.part));
  return d.finish();
}

test('15 GB boundaries and rejoining numbered parts without overwriting a zip', async (t) => {
  const parts = T.layout([{ names: [], size: 30_000_000_001 }]).pieces;
  assert.deepEqual([1, 2, 3].map((n) => parts.filter((p) => p.part === n).reduce((s, p) => s + p.length, 0)), [15e9, 15e9, 1]);
  const { home, dir } = fixture(t), file = path.join(home, 'f.zip'), data = Buffer.from('PK\x03\x04zip bytes');
  fs.writeFileSync(file, data); fs.writeFileSync(path.join(dir, 'f.zip'), 'keep');
  const entry = await T.prepare(file, false, 5);
  const out = await copy(home, dir, entry, 5);
  assert.deepEqual(fs.readFileSync(out.root), data);
  assert.equal(fs.readFileSync(path.join(dir, 'f.zip'), 'utf8'), 'keep');
  assert.deepEqual(await T.sender(out, 5)(2, 3), data.subarray(10));
});

test('folder structure, empty entries and serving a completed copy', async (t) => {
  const { home, dir } = fixture(t), folder = path.join(home, 'photos');
  fs.mkdirSync(path.join(folder, 'sub', 'empty'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'sub', 'a'), 'abcdef');
  fs.writeFileSync(path.join(folder, 'b'), ''); fs.writeFileSync(path.join(folder, 'c'), 'xyz');
  const first = await copy(home, dir, await T.prepare(folder, true, 4), 4);
  fs.rmSync(folder, { recursive: true });
  const again = await copy(home, dir, first, 4);
  assert.ok(fs.statSync(path.join(again.root, 'sub', 'empty')).isDirectory());
  assert.equal(fs.readFileSync(path.join(again.root, 'sub', 'a'), 'utf8'), 'abcdef');
  assert.equal(fs.statSync(path.join(again.root, 'b')).size, 0);
  assert.equal(fs.readFileSync(path.join(again.root, 'c'), 'utf8'), 'xyz');
});

test('resume after interruption, reject duplicated, short, oversized and damaged pieces', async (t) => {
  const { home, dir } = fixture(t), file = path.join(home, 'movie');
  fs.writeFileSync(file, Buffer.alloc(T.PIECE + 3, 42));
  const entry = await T.prepare(file), read = T.sender(entry), raw = await read(-1, 0);
  const open = () => T.receive(home, dir, entry.info, Uint8Array.from(raw));
  const d = await open();
  await d.put(0, await read(0, 1));
  await assert.rejects(d.put(0, Buffer.alloc(1)), /twice/);
  const restarted = await open();
  assert.equal(restarted.next().index, 1);
  for (const n of [2, 3, 4]) await assert.rejects(restarted.put(1, Buffer.alloc(n)), /damaged/);
  assert.throws(() => restarted.finish(), /incomplete/);
  await restarted.put(1, await read(1, 1));
  assert.deepEqual(fs.readFileSync(restarted.finish().root), fs.readFileSync(file));
});

test('malicious names rejected even with a valid manifest digest, project links and secrets denied', async (t) => {
  const { home, dir } = fixture(t);
  for (const s of ['..', '.', '/tmp/x', 'a/b', 'a\\b', 'C:evil', 'NUL.txt', 'a.', 'name:ads', 'foo\0']) {
    const raw = Buffer.from(JSON.stringify({ v: 2, name: 'ok', entries: [{ names: [], size: null }, { names: [s], size: 0 }], hashes: [] }));
    await assert.rejects(T.receive(home, dir, { size: 0, sha: T.hash(raw) }, raw), /unsafe/);
  }
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.throws(() => T.projectPath('../escape', true, dir));
  fs.symlinkSync(home, path.join(dir, 'outside'), 'junction');
  assert.throws(() => T.projectPath('outside/saved', true, dir));
  fs.unlinkSync(path.join(dir, 'outside'));
  fs.writeFileSync(path.join(dir, '.env.local'), 'secret');
  await assert.rejects(T.prepare(dir, true), /password/);
  assert.throws(() => T.space(dir, Number.MAX_SAFE_INTEGER), /free disk/);
});

test('ordinary code names pass, secrets and instruction files do not', (t) => {
  const { dir } = fixture(t);
  for (const s of ['tokenizer.js', 'token.ts', 'keys.lua', 'Secretary.png', '.gitignore', 'auth.py']) assert.doesNotThrow(() => T.projectPath(s, true, dir), s);
  for (const s of ['secrets.py', 'token.json', 'api_key.txt', 'passwords.docx', '.env', '.git', '.ssh', 'id_rsa', 'server.pem']) assert.throws(() => T.projectPath(s, true, dir), /password/, s);
  for (const s of ['CLAUDE.md', 'claude.local.md', 'AGENTS.md']) assert.throws(() => T.projectPath(s, true, dir), /instructions/, s);
});

test('no file tools for CLINK_FILES=0', () => {
  const p = spawnSync(process.execPath, ['plugin/clink/bin/clink.mjs', 'mcp'], {
    env: { ...process.env, CLINK_FILES: '0' }, input: '{"id":1,"method":"tools/list"}\n', encoding: 'utf8',
  });
  assert.equal(p.status, 0); assert.match(p.stdout, /clink_chats/); assert.doesNotMatch(p.stdout, /clink_(share|get)_file/);
});

test('framing sends only the requested range, including a short final frame', async () => {
  const a = new EventTarget(), b = new EventTarget(), bytes = Buffer.alloc(T.PIECE, 99);
  for (const [x, y] of [[a, b], [b, a]]) {
    x.readyState = 'open';
    x.send = (d) => queueMicrotask(() => y.onmessage({ data: typeof d === 'string' ? d : Uint8Array.from(d).buffer }));
  }
  let reads = 0;
  serve(a, async () => { reads++; return bytes; }, assert.fail, () => {});
  const read = pull(b, assert.fail);
  assert.equal(reads, 0);
  const data = await read({ index: 1, part: 1, length: bytes.length });
  assert.deepEqual(Buffer.from(data), bytes); assert.equal(reads, 1);
});

test('resume rechecks the disk and refetches only corrupted ranges', async (t) => {
  const { home, dir } = fixture(t), f = path.join(home, 'source');
  fs.writeFileSync(f, 'abcdefghijk');
  const entry = await T.prepare(f, false, 4), read = T.sender(entry, 4), raw = await read(-1, 0);
  const open = () => T.receive(home, dir, entry.info, raw, 'target', 4);
  const d = await open();
  await d.put(0, await read(0, 1)); await d.put(1, await read(1, 2));
  const fd = fs.openSync(path.join(dir, fs.readdirSync(dir)[0], '0'), 'r+');
  fs.writeSync(fd, Buffer.from('!'), 0, 1, 0); fs.closeSync(fd);
  const after = await open();
  assert.equal(after.next().index, 0);
  assert.equal((await after.put(0, await read(0, 1))).index, 2);
  await after.put(2, await read(2, 3)); after.finish();
  assert.equal(fs.readFileSync(path.join(dir, 'target'), 'utf8'), 'abcdefghijk');
});
