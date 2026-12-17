// Passwords, sessions, and sign-in with other services.
import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';

export class Fail extends Error { constructor(status, message) { super(message); this.status = status; } }
export const token = () => randomBytes(32).toString('base64url');
export const sha = (s) => createHash('sha256').update(String(s)).digest('base64url');
const kdf = promisify(scrypt), COST = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export async function hashPassword(pw) { const salt = randomBytes(16); return `${salt.toString('base64')}.${(await kdf(pw.normalize('NFKC'), salt, 32, COST)).toString('base64')}`; }
const dummy = hashPassword('not a real password');
// Takes the same time whether or not the account exists, so names can't be probed by timing.
export async function checkPassword(pw, stored) {
  const [salt, want] = (stored || (await dummy)).split('.').map((x) => Buffer.from(x, 'base64'));
  const ok = timingSafeEqual(await kdf(String(pw).normalize('NFKC'), salt, 32, COST), want);
  return ok && !!stored;
}

// Allows `max` tries per `ms` for each key. Each server counts by itself.
export function limiter(max, ms) {
  let seen = new Map(), old = new Map();
  setInterval(() => { old = seen; seen = new Map(); }, ms).unref();
  return (key) => { const n = (seen.get(key) || 0) + 1; seen.set(key, n); if (n + (old.get(key) || 0) > max) throw new Fail(429, 'Too many tries. Wait a little and try again.'); };
}

const env = (p) => ({ id: process.env[`${p}_CLIENT_ID`], secret: process.env[`${p}_CLIENT_SECRET`] });
const bearer = (t) => ({ headers: { Authorization: `Bearer ${t}`, 'User-Agent': 'Clink', Accept: 'application/json' } });
const getJson = async (url, t) => { const r = await fetch(url, { ...bearer(t), signal: AbortSignal.timeout(15_000) }); if (!r.ok) throw new Fail(502, 'The sign-in service did not answer. Try again.'); return r.json(); };
export const providers = {
  google: { label: 'Google', ...env('GOOGLE'), auth: 'https://accounts.google.com/o/oauth2/v2/auth', tokenUrl: 'https://oauth2.googleapis.com/token', scope: 'openid profile',
    who: async (t) => { const u = await getJson('https://openidconnect.googleapis.com/v1/userinfo', t); return { sub: u.sub, name: u.name }; } },
  microsoft: { label: 'Microsoft', ...env('MICROSOFT'), auth: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token', scope: 'openid profile User.Read',
    who: async (t) => { const u = await getJson('https://graph.microsoft.com/v1.0/me', t); return { sub: u.id, name: u.displayName }; } },
  discord: { label: 'Discord', ...env('DISCORD'), auth: 'https://discord.com/oauth2/authorize', tokenUrl: 'https://discord.com/api/oauth2/token', scope: 'identify',
    who: async (t) => { const u = await getJson('https://discord.com/api/users/@me', t); return { sub: u.id, name: u.global_name || u.username }; } },
  github: { label: 'GitHub', ...env('GITHUB'), auth: 'https://github.com/login/oauth/authorize', tokenUrl: 'https://github.com/login/oauth/access_token', scope: 'read:user',
    who: async (t) => { const u = await getJson('https://api.github.com/user', t); return { sub: String(u.id), name: u.name || u.login }; } },
};
export const enabledProviders = () => Object.entries(providers).filter(([, p]) => p.id && p.secret).map(([id, p]) => ({ id, label: p.label }));

// Friend codes leave out letters and numbers that look alike.
const LETTERS = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
export const friendCode = () => Array.from(randomBytes(8), (b) => LETTERS[b % LETTERS.length]).join('').replace(/(.{4})/, '$1-');
export const readCode = (v) => { const c = String(v || '').toUpperCase().replace(/[^0-9A-Z]/g, ''); return c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : ''; };

export async function exchange(p, code, redirect, verifier) {
  const r = await fetch(p.tokenUrl, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(15_000),
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirect, client_id: p.id, client_secret: p.secret, code_verifier: verifier }) });
  const j = await r.json().catch(() => ({}));
  if (!j.access_token) throw new Fail(400, 'Sign-in was not completed. Try again.');
  const u = await p.who(j.access_token);
  if (!u.sub) throw new Fail(502, 'The sign-in service did not say who you are.');
  return u;
}
