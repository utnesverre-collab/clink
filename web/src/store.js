import { useEffect, useState } from 'preact/hooks';

export const desk = window.clink || null; // only inside the desktop app
export const S = { ready: false, me: null, friends: [], chats: [], msgs: {}, more: {}, typing: {}, open: null, online: true, sheet: null, toast: null, desk: null, reply: null, edit: null, backstage: false, call: null, ring: null, ws: null, viewing: null, projectTick: 0 };
const subs = new Set(); let queued = false;
export function set(x) { Object.assign(S, x); if (!queued) { queued = true; queueMicrotask(() => { queued = false; subs.forEach((f) => f()); }); } }
export function useS() { const [, f] = useState(0); useEffect(() => { const g = () => f((n) => n + 1); subs.add(g); g(); return () => subs.delete(g); }, []); return S; }
let tt; export function toast(text, bad) { clearTimeout(tt); set({ toast: { text, bad } }); tt = setTimeout(() => set({ toast: null }), bad ? 5000 : 2800); }

export async function api(path, body, opt = {}) {
  let r;
  try { r = await fetch(path, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-clink': '1' }, body: body === undefined ? undefined : opt.raw ? body : JSON.stringify(body) }); }
  catch { throw new Error("Can't reach Clink. Check your internet connection."); }
  const j = await r.json().catch(() => null);
  if (r.status === 401 && S.me && !path.startsWith('/api/login')) { signedOut(); }
  if (!r.ok) throw Object.assign(new Error(j?.error || 'Something went wrong. Try again.'), { status: r.status });
  return j;
}
// Runs something for a click and shows what went wrong, if anything.
export const act = async (fn) => { try { return await fn(); } catch (e) { toast(e.message, true); } };
export function upload(path, blob, onProgress) { // XHR, because fetch can't report upload progress
  return new Promise((ok, no) => { const x = new XMLHttpRequest(); x.open('POST', path); x.setRequestHeader('x-clink', '1'); x.upload.onprogress = (e) => onProgress?.(e.loaded / e.total); x.onerror = () => no(new Error('The upload was interrupted. Try again.')); x.onload = () => { let j; try { j = JSON.parse(x.responseText); } catch { /* not JSON */ } x.status === 200 ? ok(j) : no(new Error(j?.error || 'The upload failed.')); }; x.send(blob); });
}

const order = (l) => l.sort((a, b) => b.pinned - a.pinned || new Date(b.lastAt) - new Date(a.lastAt));
export const chatName = (c) => (c.kind === 'self' ? S.me.claudeName : c.kind === 'group' ? c.name : c.members.find((m) => m.id !== S.me.id)?.name || 'Deleted account');
export const other = (c) => c.members.find((m) => m.id !== S.me.id);
export const key = (id, stage) => (stage ? `${id}b` : `${id}`);
export const person = (uid) => { for (const c of S.chats) { const m = c.members.find((x) => x.id === uid); if (m) return m; } return S.friends.find((f) => f.id === uid); };

export async function boot() {
  try { const b = await api('/api/boot'); set({ ...b, chats: order(b.chats), ready: true }); look(); connect(); } catch (e) { if (e.status === 401) set({ ready: true, me: null }); else { set({ online: false }); setTimeout(boot, 3000); } }
}
export function signedOut() { hooks.lost?.(); wsStop(); desk?.signedOut?.(); set({ me: null, chats: [], friends: [], msgs: {}, open: null, sheet: null }); }

export async function openChat(id) { set({ open: id, reply: null, edit: null, backstage: false }); if (!S.msgs[key(id)]) await act(() => load(id)); markRead(id); }
export async function load(id, stage = false, older = false) {
  const k = key(id, stage), have = S.msgs[k] || [];
  const l = await api(`/api/chats/${id}/messages?thread=${stage ? 'backstage' : 'main'}${older && have[0] ? `&before=${have[0].id}` : ''}`);
  const keep = older ? have : have.filter((m) => m.pending);
  S.msgs[k] = [...l, ...keep]; S.more[k] = l.length === 50; set({});
}
export function markRead(id) {
  const c = S.chats.find((x) => x.id === id); if (!c || document.hidden || S.open !== id) return;
  const last = (S.msgs[key(id)] || []).filter((m) => !m.pending).at(-1)?.id; if (!last || (last <= c.readId && !c.unread)) return;
  c.unread = 0; c.readId = last; set({}); api(`/api/chats/${id}/read`, { id: last }).catch(() => {});
}
async function refreshChat(id) { const c = await api(`/api/chats/${id}`).catch(() => null); if (!c) return; const l = S.chats.filter((x) => x.id !== id); l.push(c); set({ chats: order(l) }); }

let temp = 0;
export async function send(chat, body, extra = {}) {
  const k = key(chat), m = { id: `p${++temp}`, pending: true, chat, user: S.me.id, kind: 'human', type: 'text', thread: 'main', body, at: new Date().toISOString(), reactions: [], reply: S.reply, ...extra.show };
  const reply = S.reply?.id; (S.msgs[k] ||= []).push(m); set({ reply: null });
  try { const r = await api(`/api/chats/${chat}/messages`, { body, reply, ...extra.data }); drop(k, m, r.id); return r; }
  catch (e) { m.failed = e.message; m.again = () => { drop(k, m); send(chat, body, extra); }; set({}); }
}
function drop(k, m, real) { const l = S.msgs[k], i = l.indexOf(m); if (i < 0) return; if (real && !l.some((x) => x.id === real)) { m.id = real; m.pending = false; } else l.splice(i, 1); set({}); }

// ---------- live updates ----------
let ws, stop = true, wait = 800, timer;
export function wsStop() { stop = true; clearTimeout(timer); ws?.close(); }
export function typing(chat) { if (ws?.readyState === 1) ws.send(JSON.stringify({ t: 'typing', chat })); }
function connect() {
  stop = false; clearTimeout(timer); const w = (S.ws = ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`)); let first = true, last = Date.now();
  const beat = setInterval(() => { if (Date.now() - last > 45_000) w.close(); else if (w.readyState === 1) w.send('{"t":"ping"}'); }, 20_000);
  w.onmessage = (m) => { last = Date.now(); const e = JSON.parse(m.data); if (e.t === 'hello') { wait = 800; if (!S.online || !first) resync(); first = false; set({ online: true }); } else event(e); };
  w.onclose = (e) => { clearInterval(beat); if (stop || w !== ws) return; if (e.code === 4001) return signedOut(); set({ online: false }); hooks.lost?.(); timer = setTimeout(connect, wait + Math.random() * 500); wait = Math.min(20_000, wait * 1.7); };
}
async function resync() { try { const b = await api('/api/boot'); for (const k of Object.keys(S.msgs)) if (k !== key(S.open, S.backstage)) delete S.msgs[k]; set({ ...b, chats: order(b.chats) }); if (S.open) await load(S.open, S.backstage); } catch { /* tried again at the next reconnect */ } }
export const hooks = { call: null, lost: null };
async function event(e) {
  if (e.t === 'call' || e.t === 'signal') return hooks.call?.(e);
  if (e.t === 'project') return set({ projectTick: S.projectTick + 1 });
  if (e.t === 'msg' && e.m.thread === 'call') return hooks.call?.(e);
  if (e.t === 'msg') {
    const m = e.m, k = key(e.chat, m.thread === 'backstage'), l = S.msgs[k], c = S.chats.find((x) => x.id === e.chat);
    if (l) {
      const i = l.findIndex((x) => x.id === m.id);
      if (i >= 0) l[i] = m; else if (!e.change) { const p = l.findIndex((x) => x.pending && !x.failed && m.kind === 'human' && m.user === S.me.id && x.body === m.body); if (p >= 0) l.splice(p, 1); const at = l.findIndex((x) => x.pending); at < 0 ? l.push(m) : l.splice(at, 0, m); }
    }
    if (m.kind === 'claude') clearTyping(e.chat, m.user, 'claude'); else clearTyping(e.chat, m.user, 'human');
    if (!c) return refreshChat(e.chat);
    if (m.thread === 'main') {
      if (!e.change) {
        c.last = m; c.lastAt = m.at; const own = m.kind === 'human' && m.user === S.me.id;
        if (!own && m.kind !== 'system') { c.unread = Math.min(100, c.unread + 1); if (!c.muted) ping(c, m); }
      } else if (c.last?.id === m.id) c.last = m;
      order(S.chats); set({}); markRead(e.chat);
    } else set({});
  } else if (e.t === 'read') { const c = S.chats.find((x) => x.id === e.chat); if (c) { const m = c.members.find((x) => x.id === e.user); if (m) m.readId = Math.max(m.readId, e.id); if (e.user === S.me.id) { c.readId = Math.max(c.readId, e.id); if ((c.last?.id ?? 0) <= e.id) c.unread = 0; } set({}); } }
  else if (e.t === 'typing') { clearTyping(e.chat, e.user, e.kind); if (e.on) { (S.typing[e.chat] ||= {})[`${e.kind}:${e.user}`] = setTimeout(() => clearTyping(e.chat, e.user, e.kind), 7000); } set({}); }
  else if (e.t === 'presence') { for (const c of S.chats) for (const m of c.members) if (m.id === e.user) { m.online = e.online; m.claudeOnline = e.claude; } for (const f of S.friends) if (f.id === e.user) { f.online = e.online; f.claudeOnline = e.claude; } if (e.user === S.me.id) S.me.claudeOnline = e.claude; set({}); }
  else if (e.t === 'chat') refreshChat(e.chat);
  else if (e.t === 'gone') set({ chats: S.chats.filter((c) => c.id !== e.chat), open: S.open === e.chat ? null : S.open });
  else if (e.t === 'me') set({ me: await api('/api/me') });
  else if (e.t === 'friends') { const had = S.friends.length; const b = await api('/api/boot'); set({ friends: b.friends }); if (b.friends.length > had && b.friends.some((f) => f.status === 'pending' && !f.mine)) beep(); }
  else if (e.t === 'people') { const b = await api('/api/boot'); set({ ...b, chats: order(b.chats) }); look(); }
}
function clearTyping(chat, user, kind) { const t = S.typing[chat], k = `${kind}:${user}`; if (t?.[k]) { clearTimeout(t[k]); delete t[k]; set({}); } }

let audio; addEventListener('pointerdown', () => { audio ||= new AudioContext(); audio.resume(); }, { passive: true });
// Two glasses touching.
export function beep() { if (S.me?.settings.sounds === false || !audio || audio.state !== 'running') return; const t = audio.currentTime; [[2093, 0, 0.05], [3136, 0.02, 0.035], [4699, 0.02, 0.015]].forEach(([f, d, v]) => { const o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = f; g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(v, t + d + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.7); o.connect(g).connect(audio.destination); o.start(t + d); o.stop(t + d + 0.75); }); }
export const snippet = (m) => (!m ? 'No messages yet' : m.deleted ? 'Message deleted' : m.type === 'summary' ? '📞 Call summary' : m.type === 'voice' ? `🎤 ${m.body || 'Voice note'}` : m.type === 'file' ? `📎 ${m.body || m.file?.name || 'File'}` : m.body.replace(/[*_`#>]/g, ''));
export const author = (m) => { const p = person(m.user); return m.kind === 'claude' ? p?.claudeName || 'A Claude' : p?.name || 'Someone who left'; };
function ping(c, m) {
  if (!document.hidden && document.hasFocus() && S.open === c.id) return; beep();
  if (S.me.settings.notify !== false && window.Notification?.permission === 'granted' && (document.hidden || !document.hasFocus())) { const n = new Notification(c.kind === 'group' ? `${author(m)} in ${c.name}` : author(m), { body: snippet(m).slice(0, 140), tag: `c${c.id}`, silent: true }); n.onclick = () => { window.focus(); desk?.show?.(); openChat(c.id); }; }
}

// ---------- looks ----------
export const pref = (k) => S.me?.settings?.[k] ?? { theme: 'dark', accent: 'mono', backdrop: 'plain', motion: true, glow: false, bubbles: 'square', size: 'normal', enter: true, sounds: true, notify: true, receipts: true, speech: 'auto' }[k];
const light = matchMedia('(prefers-color-scheme: light)'); light.onchange = () => look();
export function look() { const d = document.documentElement.dataset, t = pref('theme'); d.theme = t === 'auto' ? (light.matches ? 'light' : 'dark') : t; for (const k of ['accent', 'backdrop', 'bubbles', 'size']) d[k] = pref(k); d.motion = pref('motion') ? 'on' : 'off'; d.glow = pref('glow') ? 'on' : 'off'; dispatchEvent(new Event('look')); }
export function savePref(x) { S.me.settings = { ...S.me.settings, ...x }; look(); set({}); act(() => api('/api/me', { settings: x })); }
document.addEventListener('visibilitychange', () => S.open && markRead(S.open)); addEventListener('focus', () => S.open && markRead(S.open));
desk?.onState?.((d) => set({ desk: d }));
