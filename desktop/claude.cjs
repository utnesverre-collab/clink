// Everything the desktop app does with Claude Code. Plain Node, so it can be tested without a window.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawn } = require('node:child_process');

const HOME = process.env.CLINK_HOME || path.join(os.homedir(), '.clink');
const at = (f) => path.join(HOME, f);
const load = (f) => { try { return JSON.parse(fs.readFileSync(at(f), 'utf8')); } catch { return null; } };
const save = (f, d) => { fs.mkdirSync(HOME, { recursive: true, mode: 0o700 }); fs.writeFileSync(at(f), JSON.stringify(d, null, 1), { mode: 0o600 }); };

function findClaude() {
  const win = process.platform === 'win32';
  const dirs = [...(process.env.PATH || '').split(path.delimiter), path.join(os.homedir(), '.local', 'bin'), ...(win ? [path.join(process.env.APPDATA || '', 'npm')] : ['/opt/homebrew/bin', '/usr/local/bin', path.join(os.homedir(), '.claude', 'local')])];
  for (const n of win ? ['claude.exe', 'claude.cmd'] : ['claude']) for (const d of dirs) if (d && fs.existsSync(path.join(d, n))) return path.join(d, n);
  return null;
}
function claude(args) {
  return new Promise((resolve) => {
    const bin = findClaude(); if (!bin) return resolve({ code: -1, out: 'Claude Code is not installed.' });
    const env = { ...process.env, PATH: [path.dirname(bin), process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).join(path.delimiter) };
    for (const k of Object.keys(env)) if (/^(CLAUDECODE|CLAUDE_CODE_|ELECTRON_RUN_AS_NODE)/.test(k)) delete env[k];
    const q = (a) => `"${a.replaceAll('"', '""')}"`;
    const p = /\.cmd$/i.test(bin) ? spawn(`"${q(bin)} ${args.map(q).join(' ')}"`, { env, shell: true, windowsHide: true }) : spawn(bin, args, { env, windowsHide: true });
    let out = ''; const t = setTimeout(() => p.kill(), 90_000);
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
    p.on('error', (e) => resolve({ code: -1, out: e.message })); p.on('close', (code) => { clearTimeout(t); resolve({ code, out }); });
    p.stdin.end();
  });
}

// Puts a copy of the plugin in the Clink folder, so it keeps working if the app moves.
// It runs on the app's own engine, so nothing else needs to be installed.
function preparePlugin(source, engine) {
  const to = at('plugin'); fs.rmSync(to, { recursive: true, force: true }); fs.mkdirSync(HOME, { recursive: true, mode: 0o700 }); fs.cpSync(source, to, { recursive: true });
  fs.writeFileSync(path.join(to, 'clink', '.mcp.json'), JSON.stringify({ mcpServers: { clink: { command: engine, args: ['${CLAUDE_PLUGIN_ROOT}/bin/clink.mjs', 'mcp'], env: { ELECTRON_RUN_AS_NODE: '1' } } } }, null, 1));
  return to;
}
async function installPlugin(source, engine) {
  const dir = preparePlugin(source, engine);
  await claude(['plugin', 'uninstall', 'clink@clink']); await claude(['plugin', 'marketplace', 'remove', 'clink']); // start clean on updates
  const a = await claude(['plugin', 'marketplace', 'add', dir]); if (a.code !== 0) return { ok: false, why: a.out.trim().split('\n').pop() };
  const b = await claude(['plugin', 'install', 'clink@clink', '--scope', 'user']);
  return { ok: b.code === 0, why: b.code === 0 ? '' : b.out.trim().split('\n').pop() };
}
async function removePlugin() { await claude(['plugin', 'uninstall', 'clink@clink']); await claude(['plugin', 'marketplace', 'remove', 'clink']); }

module.exports = { HOME, at, load, save, findClaude, installPlugin, removePlugin, preparePlugin, claude };
