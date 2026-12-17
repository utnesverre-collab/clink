// The same disk protocol runs in Electron and the project MCP process.
const fs = require('node:fs'), path = require('node:path'), { createHash, randomUUID } = require('node:crypto');
const PIECE = 4_000_000, PART = 15_000_000_000, MAX = 16 * 1024 ** 2;
const hash = (b) => createHash('sha256').update(b).digest('hex');
function check(ok, why = 'The transfer list is damaged or incompatible. Ask for a new share.') { if (!ok) throw new Error(why); }
function name(s) {
  check(typeof s === 'string' && s && Buffer.byteLength(s) <= 255 && !/[\\/:*?"<>|\p{C}]|[. ]$/u.test(s) &&
    !/^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(\.|$)/i.test(s), 'A file or folder has an unsafe name.');
  return s;
}
// Hidden settings and key files by name; words like "token" only count in data files,
// so that tokenizer.js or keys.ts can still be shared.
const PRIVATE = /^\.(git|github|git-credentials|claude|claude\.json|mcp|mcp\.json|vscode|idea|clink|ssh|aws|gnupg|azure|config|npmrc|netrc)$|^\.env|^id_(rsa|dsa|ed25519|ecdsa)|\.(pem|key|p12|pfx|keychain(-db)?|jks|kdbx|ppk|keystore)$/i;
const SECRET = /(^|[._ -])(passwords?|passwd|passphrase|credentials?|secrets?|private[-_ ]?keys?|api[-_ ]?keys?)([._ -]|$)/i;
const VAGUE = /(^|[._ -])(tokens?|keys?|auth|pwd)([._ -]|$)/i;
const DATA = /^[^.]*$|\.(txt|json|ya?ml|toml|ini|env|xml|csv|conf|cfg|properties|bak|md|rtf|pdf|docx?|xlsx?)$/i;
function projectName(s) {
  name(s);
  check(!PRIVATE.test(s) && !SECRET.test(s) && !(VAGUE.test(s) && DATA.test(s)),
    'This looks like a password, key or private settings file. Leave it out of the transfer.');
  return s;
}
// Claude obeys these files on its own, so a friend's copy is never written into a project.
function incomingName(s) {
  projectName(s);
  check(!/^(claude(\.local)?|agents)\.md$/i.test(s), 'This holds a file of instructions Claude would follow by itself. Get it in the chat and read it first.');
  return s;
}
function projectPath(p, writing = false, cwd = process.cwd()) {
  check(typeof p === 'string' && p && !path.isAbsolute(p), 'Choose a path inside the project folder.');
  const root = fs.realpathSync(cwd), parts = p.replace(/^\.([\\/])/, '').split(/[\\/]/);
  parts.forEach(writing ? incomingName : projectName);
  let full = root;
  for (const [i, s] of parts.entries()) {
    full = path.join(full, s);
    const st = fs.lstatSync(full, { throwIfNoEntry: false });
    if (writing && i === parts.length - 1) { check(!st, 'That name is already in use. Choose another.'); break; }
    if (!st && writing) fs.mkdirSync(full, { mode: 0o700 });
    else check(st && !st.isSymbolicLink() && (st.isDirectory() || (i === parts.length - 1 && st.isFile() && st.nlink === 1)),
      'Choose an existing project file or folder without links.');
  }
  return full;
}
function space(dir, bytes) {
  const s = fs.statfsSync(dir);
  check(s.bavail * s.bsize >= bytes, 'There is not enough free disk space. Free some space and try again.');
}
function record(home, group, id, value) {
  check(typeof id === 'string' && /^[a-f0-9]{32,64}$/.test(id));
  const dir = path.join(home, group), file = path.join(dir, id);
  if (value === undefined) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; return null; }
  }
  if (value === null) return fs.rmSync(file, { force: true });
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = file + '.' + randomUUID();
  fs.writeFileSync(tmp, JSON.stringify(value), { flag: 'wx', mode: 0o600 }); fs.renameSync(tmp, file);
}

// Parts are ranges in the concatenation of the files. No piece crosses either boundary.
function layout(entries, partSize = PART) {
  const pieces = []; let size = 0;
  check(Array.isArray(entries) && entries.length && entries.length <= 50000 && Number.isSafeInteger(partSize) && partSize > 0);
  const seen = new Map(), portable = new Set();
  for (const [i, e] of entries.entries()) {
    check(e && Array.isArray(e.names) && e.names.length <= 64 && (!i ? !e.names.length : e.names.length));
    e.names.forEach(name);
    const key = e.names.join('/');
    check((!i || seen.get(e.names.slice(0, -1).join('/')) === true) && !seen.has(key));
    const folded = key.normalize('NFC').toUpperCase();
    check(!portable.has(folded), 'Two names would collide on another computer. Rename one and share again.');
    portable.add(folded); seen.set(key, e.size === null);
    if (e.size === null) continue;
    check(Number.isSafeInteger(e.size) && e.size >= 0 && Number.isSafeInteger(size + e.size));
    for (let at = 0; at < e.size;) {
      const length = Math.min(PIECE, e.size - at, partSize - size % partSize);
      check(pieces.length < 240000, 'Too many pieces for one transfer. Share smaller folders.');
      pieces.push({ i, at, length, part: Math.floor(size / partSize) + 1 });
      at += length; size += length;
    }
  }
  return { pieces, size };
}
function unpack(raw, info, partSize = PART) {
  check(raw.length <= MAX && hash(raw) === info.sha, 'The transfer list did not match the message. Ask for a new share.');
  let m;
  try { m = JSON.parse(Buffer.from(raw).toString('utf8')); }
  catch { throw new Error('The transfer list could not be read. Ask for a new share.'); }
  check(m && typeof m === 'object' && hash(JSON.stringify(m)) === info.sha);
  const plan = layout(m.entries, partSize);
  name(m.name);
  check(!info.name || m.name === info.name, 'The file name did not match the message. Ask for a new share.');
  check(m.v === 2 && plan.size === info.size && Array.isArray(m.hashes) && m.hashes.length === plan.pieces.length &&
    m.hashes.every((h) => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h)));
  return { ...plan, m };
}
function source(root, names) {
  let p = root;
  for (const s of names) { check(fs.lstatSync(p).isDirectory(), 'The shared folder changed. Share it again.'); p = path.join(p, s); }
  return p;
}
function regular(p) {
  const s = fs.lstatSync(p);
  check(s.isFile() && s.nlink === 1, 'Links and special files cannot be transferred.');
  return s;
}
async function io(p, piece, data) {
  const { at, length } = piece, b = data || Buffer.alloc(length);
  const before = regular(p), f = await fs.promises.open(p, (data ? fs.constants.O_RDWR : fs.constants.O_RDONLY) | (fs.constants.O_NOFOLLOW || 0));
  try {
    const st = await f.stat(); check(st.ino === before.ino && st.dev === before.dev && st.nlink === 1);
    for (let n = 0; n < length;) {
      const done = data ? (await f.write(b, n, length - n, at + n)).bytesWritten : (await f.read(b, n, length - n, at + n)).bytesRead;
      check(done, 'The file changed or the disk stopped responding.'); n += done;
    }
    if (data) await f.sync();
    return b;
  } finally { await f.close(); }
}
async function prepare(root, project = false, partSize = PART, progress = () => {}) {
  check(path.basename(root).length <= 160, 'Shorten the top-level name to 160 characters and try again.');
  const entries = [], validate = project ? projectName : name;
  let budget = 0;
  async function visit(p, names) {
    validate(path.basename(p));
    const st = await fs.promises.lstat(p), dir = st.isDirectory();
    if (project) check(fs.realpathSync(p) === p, 'Choose a project path without links.');
    check(dir || (st.isFile() && st.nlink === 1), 'Links and special files cannot be shared.');
    const entry = { names, size: dir ? null : st.size };
    budget += Buffer.byteLength(JSON.stringify(entry));
    check(names.length <= 64 && entries.length < 50000 && budget < MAX, 'This folder has too many entries. Share smaller folders.');
    entries.push(entry);
    if (dir) for await (const item of await fs.promises.opendir(p)) await visit(path.join(p, item.name), [...names, item.name]);
  }
  await visit(root, []);
  const { pieces, size } = layout(entries, partSize), hashes = [];
  let done = 0;
  for (const piece of pieces) {
    hashes.push(hash(await io(source(root, entries[piece.i].names), piece)));
    progress((done += piece.length) / size);
  }
  const m = { v: 2, name: path.basename(root), entries, hashes }, raw = JSON.stringify(m);
  check(Buffer.byteLength(raw) <= MAX, 'This transfer list is too large. Share smaller folders.');
  return { root, project, m, info: { name: m.name, size, sha: hash(raw), mime: entries[0].size === null ? 'application/x-clink-folder' : 'application/octet-stream' } };
}
function sender(entry, partSize = PART) {
  const raw = Buffer.from(JSON.stringify(entry.m)), { pieces, m } = unpack(raw, entry.info, partSize);
  return async (index, part) => {
    if (index === -1 && part === 0) return raw;
    const p = pieces[index]; check(Number.isInteger(index) && p && p.part === part);
    const file = source(entry.root, m.entries[p.i].names);
    if (entry.project) check(fs.realpathSync(file) === file, 'The project path changed. Share it again.');
    const b = await io(file, p);
    check(hash(b) === m.hashes[index], 'The shared file changed. Ask the sender to share it again.');
    return b;
  };
}

// Stage by number. Only the local journal names the private staging directory.
// Rehash saved ranges on restart, including the last write before a crash.
async function receive(home, dir, info, raw, saveAs, partSize = PART) {
  const { pieces, m, size } = unpack(raw, info, partSize);
  const project = saveAs !== undefined;
  if (project) {
    incomingName(saveAs);
    for (const e of m.entries) e.names.forEach(incomingName);
  }
  check(fs.lstatSync(dir).isDirectory() && (!project || fs.realpathSync(dir) === dir), 'Choose a download folder without links.');
  const key = hash(JSON.stringify([dir, saveAs, info.sha]));
  let state = record(home, 'partial', key);
  if (!state || !fs.existsSync(state.stage)) {
    space(dir, size);
    const stage = fs.mkdtempSync(path.join(dir, '.clink-'));
    const files = m.entries.map((e, i) => {
      if (e.size === null) return null;
      const p = path.join(stage, String(i));
      fs.closeSync(fs.openSync(p, 'wx', 0o600)); return regular(p).ino;
    });
    state = { stage, files, inode: fs.lstatSync(stage).ino };
    record(home, 'partial', key, state);
  }
  function staged(i) {
    if (project) check(fs.realpathSync(dir) === dir, 'The project folder moved.');
    const st = fs.lstatSync(state.stage), p = path.join(state.stage, String(i));
    check(path.dirname(state.stage) === dir && st.isDirectory() && st.ino === state.inode && regular(p).ino === state.files[i],
      'The unfinished download moved or changed.');
    return p;
  }
  const missing = []; let saved = 0, cursor = 0, busy = false;
  for (const [index, p] of pieces.entries()) {
    const file = staged(p.i);
    if (fs.statSync(file).size >= p.at + p.length && hash(await io(file, p)) === m.hashes[index]) saved += p.length;
    else missing.push(index);
  }
  space(dir, size - saved);
  const next = () => {
    const index = missing[cursor], p = pieces[index];
    return p ? { index, part: p.part, length: p.length, saved } : { done: true, saved };
  };
  return {
    next,
    async put(index, b) {
      check(!busy && Number.isInteger(index) && index === missing[cursor], 'A piece arrived twice or out of order. Retry the download.');
      const p = pieces[index];
      check(b instanceof Uint8Array && b.byteLength === p.length && hash(b) === m.hashes[index],
        'A piece arrived damaged. Retry to fetch it again.');
      busy = true;
      try { await io(staged(p.i), p, b); saved += p.length; cursor++; return next(); }
      finally { busy = false; }
    },
    finish() {
      check(!busy && next().done && saved === size, 'The download is incomplete.');
      if (project) check(fs.realpathSync(dir) === dir, 'The project folder moved.');
      const title = saveAs || m.name, ext = path.extname(title), stem = title.slice(0, title.length - ext.length);
      // mkdir and link both fail exclusively, even for dangling symlinks.
      const create = (e, i, p) => {
        if (e.size === null) fs.mkdirSync(p, { mode: 0o700 });
        else {
          const tmp = staged(i); check(fs.statSync(tmp).size === e.size);
          fs.linkSync(tmp, p);
        }
      };
      let root;
      for (let n = 0; ; n++) {
        root = path.join(dir, n ? `${stem} (${n})${ext}` : title);
        try { create(m.entries[0], 0, root); break; }
        catch (e) { if (project || e.code !== 'EEXIST') throw e; }
      }
      for (const [i, e] of m.entries.entries()) if (i) create(e, i, source(root, e.names));
      for (const [i, e] of m.entries.entries()) if (e.size !== null) fs.unlinkSync(path.join(state.stage, String(i)));
      fs.rmdirSync(state.stage); record(home, 'partial', key, null);
      return { root, project, m, info };
    },
  };
}
module.exports = { PIECE, PART, MAX, hash, name, projectPath, space, record, layout, prepare, sender, receive };
