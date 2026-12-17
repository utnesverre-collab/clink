import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { S, set, useS, api, act, toast, upload, chatName, other, key, load, openChat, markRead, send, typing, snippet, author, person, pref, desk } from './store.js';
import { Icon, IconBtn, Avatar, Logo, Rich, Sheet, clock, day, when, bytes, secs, fileUrl } from './ui.jsx';
import { record, decode, transcribe } from './voice.js';
import { transfers, offerFile, getFile, check } from './direct.js';

const EMOJI = ['👍', '❤️', '😂', '🔥', '😮', '😢', '✅'];
const ChatAvatar = ({ c, size }) => (c.kind === 'self' ? <Avatar p={S.me} claude size={size} dot={S.me.claudeOnline} /> : c.kind === 'group' ? <Avatar p={{ id: c.id, name: c.name, avatar: c.avatar }} group size={size} /> : <Avatar p={other(c)} size={size} dot={other(c)?.online} />);
function typers(id) { return Object.keys(S.typing[id] || {}).map((k) => { const [kind, u] = k.split(':'); return { kind, name: author({ user: Number(u), kind }) }; }); }
const typingText = (id) => { const t = typers(id); return !t.length ? '' : t.length === 1 ? `${t[0].name} is ${t[0].kind === 'claude' ? 'working' : 'typing'}…` : `${t.map((x) => x.name).join(' and ')} are busy…`; };
const seen = (c, m) => c.members.length > 1 && c.members.every((x) => x.id === S.me.id || x.readId >= m.id);
const Ticks = ({ c, m }) => m.failed ? <span class="fail">!</span> : m.pending ? <span class="tick wait" title="Sending" /> : c.kind === 'self' ? null : <svg class={`tick ${seen(c, m) ? 'seen' : ''}`} width="17" height="11" viewBox="0 0 17 11" role="img" aria-label={seen(c, m) ? 'Read' : 'Sent'}><path d={seen(c, m) ? 'M1 6l3.500 3.500L11 2M8 8.500l1 1L15.500 2' : 'M3 6l3.500 3.500L13 2'} /></svg>;

export function Side() {
  useS(); const [q, setQ] = useState(''), [hits, setHits] = useState([]), req = S.friends.filter((f) => f.status === 'pending' && !f.mine).length;
  useEffect(() => { if (q.trim().length < 2) return setHits([]); const t = setTimeout(() => api(`/api/search?q=${encodeURIComponent(q)}`).then(setHits, () => {}), 250); return () => clearTimeout(t); }, [q]);
  const list = S.chats.filter((c) => !q || chatName(c).toLowerCase().includes(q.toLowerCase()));
  return <aside class="side glass">
    <header class="brand"><Logo size={34} /><h1>Clink</h1>{desk && <IconBtn n="spark" label="Open the Clink client (your Claude)" onClick={() => desk.client.open()} />}<IconBtn n="pen" label="Prompt maker" onClick={() => set({ sheet: 'prompt' })} /><IconBtn n="plus" label="New chat or friend" class={req ? 'badge' : ''} onClick={() => set({ sheet: 'new' })} /><button class="meb" aria-label="Settings" title="Settings" onClick={() => set({ sheet: 'settings' })}><Avatar p={S.me} size={34} /></button></header>
    <label class="find"><Icon n="search" size={18} /><input type="search" placeholder="Search chats and messages" aria-label="Search chats and messages" value={q} onInput={(e) => setQ(e.currentTarget.value)} /></label>
    {!S.online && <p class="off" role="status">Connecting again…</p>}
    <nav class="chats" aria-label="Chats">{list.map((c) => { const t = typingText(c.id), l = c.last, own = l?.kind === 'human' && l.user === S.me.id; return <button key={c.id} class={`chat ${S.open === c.id ? 'on' : ''}`} aria-current={S.open === c.id} onClick={() => openChat(c.id)} onContextMenu={(e) => { if (desk?.sessionMenu) { e.preventDefault(); desk.sessionMenu(c.id, chatName(c)); } }}>
      <ChatAvatar c={c} size={50} /><span class="cn"><b>{chatName(c)}</b>{l && <time>{when(l.at)}</time>}</span>
      <span class="cl">{t ? <em>{t}</em> : <span class="sn">{own && <Ticks c={c} m={l} />}{l && !own && c.kind === 'group' && l.kind !== 'system' ? `${author(l)}: ` : ''}{l ? snippet(l) : c.kind === 'self' ? 'Ask your Claude anything' : 'Say hi'}</span>}{c.muted && <Icon n="mute" size={15} />}{c.pinned && <Icon n="pin" size={15} />}{c.unread > 0 && <i class="un" aria-label={`${c.unread} unread`}>{c.unread > 99 ? '99+' : c.unread}</i>}</span></button>; })}
      {hits.length > 0 && <h3>Messages</h3>}{hits.map((m) => { const c = S.chats.find((x) => x.id === m.chat); return c && <button key={`h${m.id}`} class="chat hit" onClick={() => openChat(c.id)}><ChatAvatar c={c} size={38} /><span class="cn"><b>{chatName(c)}</b><time>{when(m.at)}</time></span><span class="cl"><span class="sn">{author(m)}: {snippet(m)}</span></span></button>; })}
      {q && !list.length && !hits.length && <p class="none">Nothing matches "{q}".</p>}
      {!q && S.friends.every((f) => f.status !== 'ok') && <button class="invite" onClick={() => set({ sheet: 'new' })}><Icon n="person" /><span><b>Add your first friend</b><small>All you need is their friend code.</small></span></button>}
    </nav></aside>;
}

function Voice({ m }) {
  const a = useRef(), [on, setOn] = useState(false), [pos, setPos] = useState(0), [fast, setFast] = useState(1), peaks = m.file.peaks || Array(48).fill(30), len = m.file.secs || 1;
  const seek = (e) => { const r = e.currentTarget.getBoundingClientRect(); a.current.currentTime = ((e.clientX - r.left) / r.width) * len; };
  return <div class="voice"><audio ref={a} src={fileUrl(m.file.id)} preload="none" onPlay={() => setOn(true)} onPause={() => setOn(false)} onEnded={() => setPos(0)} onTimeUpdate={(e) => setPos(e.currentTarget.currentTime)} />
    <div class="vp"><button class="play" aria-label={on ? 'Pause' : 'Play voice note'} onClick={() => { document.querySelectorAll('audio').forEach((x) => x !== a.current && x.pause()); on ? a.current.pause() : a.current.play().catch(() => toast('This voice note can not be played here.', true)); }}><Icon n={on ? 'pause' : 'play'} /></button>
      <div class="wave" onClick={seek}>{peaks.map((p, i) => <i key={i} class={i / peaks.length < pos / len ? 'f' : ''} style={{ height: `${Math.max(8, p)}%` }} />)}</div><span class="vt">{secs(on || pos ? pos : len)}</span>{on && <button class="spd" aria-label="Speed" onClick={() => { const f = fast === 1 ? 1.5 : fast === 1.5 ? 2 : 1; a.current.playbackRate = f; setFast(f); }}>{fast}×</button>}</div>
    {m.body ? <p class="said">{m.body}</p> : <p class="said none">No transcript</p>}</div>;
}
function Direct({ f }) {
  useS(); useEffect(() => { check(f.id); }, [f.id]); const t = transfers[f.id] || {}, parts = Math.ceil(f.size / 15e9), here = `clinkfile://file/${f.id}`;
  return <div class="direct">{t.have && /\.(png|jpe?g|gif|webp)$/i.test(f.name) ? <img class="vid" src={here} alt={f.name} /> : t.have && /\.(mp4|m4v|mov|webm)$/i.test(f.name) ? <video class="vid" src={here} controls playsInline preload="metadata" /> : null}
    <div class="file"><Icon n={f.mime === 'application/x-clink-folder' ? 'folder' : 'file'} size={28} /><span><b>{f.name}</b><small>{t.error || (t.busy ? t.note || `${parts > 1 ? `Part ${t.part} of ${parts} · ` : ''}${Math.floor((t.p || 0) * 100)}%` : `${bytes(f.size)}${parts > 1 ? ` · ${parts} parts` : ''}${t.have ? ' · on this computer' : ''}`)}</small>{t.busy && !t.note && <progress value={t.p} />}</span>
      {t.have ? <button class="mini" onClick={() => desk.files.reveal(f.id)}>Show</button> : desk ? <button class="mini" disabled={t.busy} onClick={() => getFile(f)}>Get</button> : <small>Open the Clink app</small>}</div></div>;
}
function Attach({ m }) {
  const f = m.file;
  if (f.direct) return <><Direct f={f} />{m.body && <Rich text={m.body} />}</>;
  return <>{isImage(f) ? <button class="pic" aria-label={`Open ${f.name}`} onClick={() => set({ viewing: f, sheet: 'viewer' })}><img src={fileUrl(f.id)} alt={f.name} loading="lazy" /></button> : isVideo(f) ? <video class="vid" src={`${fileUrl(f.id)}#t=0.1`} controls playsInline preload="metadata" /> : <a href={fileUrl(f.id)} download={f.name} class="file"><Icon n="file" size={28} /><span><b>{f.name}</b><small>{bytes(f.size)}</small></span><Icon n="down" /></a>}{m.body && <Rich text={m.body} />}</>;
}
export const isImage = (f) => /^image\/(png|jpeg|gif|webp|avif)$/.test(f.mime);
export const isVideo = (f) => /^video\/(mp4|webm|quicktime)$/.test(f.mime);
// Pictures and videos open large inside Clink; saving a copy is only if you want one.
export function Viewer() {
  useS(); const f = S.viewing; if (!f) return null;
  return <Sheet title={f.name} wide><div class="view">{isVideo(f) ? <video src={fileUrl(f.id)} controls autoplay playsInline /> : <img src={fileUrl(f.id)} alt={f.name} />}</div><a class="soft save" href={fileUrl(f.id)} download={f.name}><Icon n="down" size={18} />Save a copy</a></Sheet>;
}
function Msg({ c, m, prev, stage }) {
  const [menu, setMenu] = useState(false), own = m.user === S.me.id && m.kind === 'human', cl = m.kind === 'claude', p = person(m.user), joined = prev && prev.user === m.user && prev.kind === m.kind && new Date(m.at) - new Date(prev.at) < 4 * 60_000 && day(prev.at) === day(m.at);
  const me = c.members.find((x) => x.id === S.me.id), canDel = m.user === S.me.id || (c.kind === 'group' && me?.role !== 'member');
  useEffect(() => { if (!menu) return; const f = (e) => (e.type === 'keydown' && e.key !== 'Escape') || (e.type === 'pointerdown' && e.target.closest('.menu')) || setMenu(false); addEventListener('pointerdown', f); addEventListener('keydown', f); return () => { removeEventListener('pointerdown', f); removeEventListener('keydown', f); }; }, [menu]);
  if (m.kind === 'system') return <p class="sys">{m.body}</p>;
  const groups = {}; for (const r of m.reactions || []) (groups[r.emoji] ||= []).push(r);
  const react = (emoji) => { setMenu(false); act(() => api(`/api/messages/${m.id}`, { emoji })); };
  return <article class={`msg ${own ? 'me' : ''} ${cl ? 'ai' : ''} ${joined ? 'j' : ''} ${m.failed ? 'bad' : ''}`} id={`m${m.id}`}>
    {!own && (c.kind === 'group' || cl) && <span class="who">{!joined && <Avatar p={p || { name: '?' }} claude={cl} size={32} />}</span>}
    <div class="bub" onContextMenu={(e) => { if (!m.pending && !m.deleted && !String(getSelection())) { e.preventDefault(); setMenu(true); } }}>
      {!own && !joined && (c.kind === 'group' || cl) && <b class={`nm c${(p?.color ?? 0) % 6}`}>{author(m)}</b>}
      {m.reply && <button class="quote" onClick={() => document.getElementById(`m${m.reply.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })}><b>{author(m.reply)}</b><span>{snippet(m.reply)}</span></button>}
      {m.deleted ? <p class="del">Message deleted</p> : m.type === 'voice' && m.file ? <Voice m={m} /> : m.file ? <Attach m={m} /> : <Rich text={m.body} />}
      <span class="meta">{m.edited && !m.deleted && 'edited '}<time>{clock(m.at)}</time>{own && <Ticks c={c} m={m} />}</span>
      {m.failed && <button class="again" onClick={m.again}>{m.failed} Send again</button>}
      {Object.keys(groups).length > 0 && <div class="rx">{Object.entries(groups).map(([e, l]) => <button key={e} class={l.some((x) => x.user === S.me.id && x.kind === 'human') ? 'mine' : ''} title={l.map(author).join(', ')} onClick={() => react(e)}>{e}{l.length > 1 && <span>{l.length}</span>}</button>)}</div>}
      {!m.pending && !m.deleted && !stage && <IconBtn n="bottom" label="Message options" class="opt" aria-expanded={menu} onClick={() => setMenu(!menu)} />}
      {menu && <div class="menu glass" role="menu"><div class="emo">{EMOJI.map((e) => <button key={e} aria-label={`React with ${e}`} onClick={() => react(e)}>{e}</button>)}</div>
        <button role="menuitem" onClick={() => { setMenu(false); set({ reply: { id: m.id, user: m.user, kind: m.kind, type: m.type, body: m.body.slice(0, 140) }, edit: null }); document.getElementById('box')?.focus(); }}><Icon n="reply" size={18} />Reply</button>
        {m.body && <button role="menuitem" onClick={() => { setMenu(false); navigator.clipboard.writeText(m.body).then(() => toast('Copied')); }}><Icon n="copy" size={18} />Copy text</button>}
        {own && m.type === 'text' && <button role="menuitem" onClick={() => { setMenu(false); set({ edit: m, reply: null }); }}><Icon n="pen" size={18} />Edit</button>}
        {canDel && <button role="menuitem" class="red" onClick={() => { setMenu(false); act(() => api(`/api/messages/${m.id}`, { delete: true })); }}><Icon n="bin" size={18} />Delete for everyone</button>}</div>}
    </div></article>;
}

function Composer({ c }) {
  const box = useRef(), pick = useRef(), rec = useRef(), [text, setText] = useState(''), [at, setAt] = useState(null), [voice, setVoice] = useState(null), [up, setUp] = useState(null), drafts = useRef({}), lastType = useRef(0);
  useEffect(() => { setText(drafts.current[c.id] || ''); if (matchMedia('(hover:hover)').matches) box.current?.focus(); return () => { rec.current?.cancel(); rec.current = null; setVoice(null); }; }, [c.id]);
  useEffect(() => { if (S.edit) { setText(S.edit.body); box.current?.focus(); } }, [S.edit]);
  useLayoutEffect(() => { const b = box.current; if (b) { b.style.height = 'auto'; b.style.height = `${Math.min(170, b.scrollHeight)}px`; } }, [text, voice]);
  const names = [{ v: 'claudes', hint: 'Every Claude here' }, ...c.members.filter((m) => m.claudeOn).map((m) => ({ v: m.claudeName, hint: m.id === S.me.id ? 'Your Claude' : `${m.name}'s Claude` }))], found = at && c.kind !== 'self' ? names.filter((x) => x.v.toLowerCase().includes(at.q.toLowerCase())).slice(0, 6) : [];
  const change = (e) => { const v = e.currentTarget.value, m = v.slice(0, e.currentTarget.selectionStart).match(/(?:^|\s)@([\p{L}\p{N}_'’ ]{0,20})$/u); setText(v); if (!S.edit) drafts.current[c.id] = v; setAt(m ? { q: m[1], i: 0 } : null); if (v && Date.now() - lastType.current > 2500) { lastType.current = Date.now(); typing(c.id); } };
  const choose = (n) => { const p = box.current.selectionStart, pre = text.slice(0, p).replace(/@[^@]*$/, `@${n.v} `); setText(pre + text.slice(p)); drafts.current[c.id] = pre + text.slice(p); setAt(null); requestAnimationFrame(() => { box.current.focus(); box.current.setSelectionRange(pre.length, pre.length); }); };
  const submit = () => { const v = text.trim(); if (!v) return; setText(''); drafts.current[c.id] = ''; setAt(null); if (S.edit) { const id = S.edit.id; set({ edit: null }); return act(() => api(`/api/messages/${id}`, { body: v })); } send(c.id, v); };
  const keys = (e) => { if (e.isComposing) return; if (found.length && ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) { e.preventDefault(); if (e.key === 'Escape') setAt(null); else if (e.key.startsWith('Arrow')) setAt({ ...at, i: (at.i + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length }); else choose(found[Math.min(at.i, found.length - 1)]); return; } if (e.key === 'Enter' && (pref('enter') ? !e.shiftKey : e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); } if (e.key === 'Escape') { if (S.edit) setText(drafts.current[c.id] || ''); set({ reply: null, edit: null }); } };
  useEffect(() => { desk?.files.hashing?.((p) => setUp((u) => u && { ...u, p })); }, []);
  async function files(list) { for (const f of [...list].slice(0, 10)) await act(() => share(f)); }
  // Small files are kept on the server so they are always there; big ones go computer to computer
  async function share(f, folder = false) {
    const big = folder || f.size > S.maxFile || (desk && !f.size); if (big && !desk) return toast('Share large files and folders from the Clink app.', true);
    try {
      setUp({ name: big ? `Preparing ${f?.name || 'folder'}…` : f.name, p: 0 });
      if (big) return await offerFile(c.id, f);
      let r; try { r = await upload(`/api/files?chat=${c.id}&name=${encodeURIComponent(f.name)}&mime=${encodeURIComponent(f.type || 'application/octet-stream')}`, f, (p) => setUp({ name: f.name, p })); }
      catch (e) { if (desk && /file storage/.test(e.message)) return await offerFile(c.id, f); throw e; } // your space on the server is full
      await api(`/api/chats/${c.id}/messages`, { file: r.id });
    } finally { setUp(null); }
  }
  useEffect(() => {
    const over = (e) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault(); document.body.classList.toggle('drop', e.type === 'dragover');
      if (e.type !== 'drop') return;
      // Capture the real File objects while the drop event still owns them.
      const items = [...e.dataTransfer.items].slice(0, 10).map((i) => [i.getAsFile(), i.webkitGetAsEntry?.()?.isDirectory]);
      act(async () => { for (const [f, folder] of items) if (f) await act(() => share(f, folder)); });
    };
    const out = (e) => !e.relatedTarget && document.body.classList.remove('drop');
    addEventListener('dragover', over); addEventListener('drop', over); addEventListener('dragleave', out);
    return () => { removeEventListener('dragover', over); removeEventListener('drop', over); removeEventListener('dragleave', out); };
  }, [c.id]);
  async function startVoice() { await act(async () => { const t0 = Date.now(); rec.current = await record((l) => setVoice((v) => v && !v.busy && { ...v, s: (Date.now() - t0) / 1000, l: [...v.l.slice(-35), l] })); setVoice({ s: 0, l: [] }); }); }
  async function sendVoice() { const r = rec.current; rec.current = null; await act(() => voiceNote(c.id, r.stop(), (b) => setVoice((v) => ({ ...(v || { l: [] }), busy: b })))); setVoice(null); }
  return <footer class="comp">
    {(S.reply || S.edit) && <div class="ctx glass"><Icon n={S.edit ? 'pen' : 'reply'} size={18} /><span><b>{S.edit ? 'Edit message' : author(S.reply)}</b><small>{snippet(S.edit || S.reply)}</small></span><IconBtn n="x" label="Cancel" onClick={() => { if (S.edit) setText(drafts.current[c.id] || ''); set({ reply: null, edit: null }); }} /></div>}
    {found.length > 0 && <div class="ats glass" role="listbox">{found.map((n, i) => <button key={n.v} role="option" aria-selected={i === at.i} onMouseDown={(e) => { e.preventDefault(); choose(n); }}><Avatar claude size={28} /><b>@{n.v}</b><small>{n.hint}</small></button>)}</div>}
    {up && <div class="ctx glass"><Icon n="file" size={18} /><span><b>{up.name}</b><progress value={up.p || undefined} /></span></div>}
    {voice ? <div class="bar glass rec"><IconBtn n="bin" label="Throw away" disabled={!!voice.busy} onClick={() => { rec.current?.cancel(); rec.current = null; setVoice(null); }} />{voice.busy ? <span class="busy" role="status">{voice.busy}</span> : <><i class="red" /><span class="vt">{secs(voice.s)}</span><div class="live">{voice.l.map((l, i) => <i key={i} style={{ height: `${Math.max(8, l * 130)}%` }} />)}</div></>}<button class="snd" aria-label="Send voice note" disabled={!!voice.busy} onClick={sendVoice}><Icon n="send" /></button></div>
      : <div class="bar glass"><IconBtn n="clip" label="Share a file" onClick={() => pick.current.click()} />{desk?.files.folder && <IconBtn n="folder" label="Share a folder" onClick={() => act(() => share(null, true))} />}<input ref={pick} type="file" multiple hidden onChange={(e) => { files(e.currentTarget.files); e.currentTarget.value = ''; }} />
        <textarea id="box" ref={box} rows="1" maxlength="16000" placeholder={c.kind === 'self' ? `Message ${S.me.claudeName}` : 'Message. Type @ to call a Claude'} aria-label="Message" value={text} onInput={change} onKeyDown={keys} onBlur={() => setAt(null)} onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); files(e.clipboardData.files); } }} />
        {text.trim() ? <button class="snd" aria-label={S.edit ? 'Save' : 'Send'} onClick={submit}><Icon n={S.edit ? 'check' : 'send'} /></button> : <button class="snd" aria-label="Record a voice note" title="Record a voice note" onClick={startVoice}><Icon n="mic" /></button>}</div>}
  </footer>;
}
export async function voiceNote(chat, rec, busy = () => {}) {
  const blob = await rec, d = await decode(blob); if (d.secs < 0.5) throw new Error('That was too short. Record a bit longer.');
  busy('Writing down what you said…'); let said = '';
  try { said = await transcribe(d.audio); } catch (e) { console.warn('speech:', e.message); toast('Could not write down the words, so only the sound was sent.', true); }
  busy('Sending…'); const f = await upload(`/api/files?chat=${chat}&name=voice.${blob.type.includes('mp4') ? 'm4a' : 'webm'}&mime=${encodeURIComponent(blob.type || 'audio/webm')}&secs=${d.secs.toFixed(1)}&peaks=${encodeURIComponent(JSON.stringify(d.peaks))}`, blob);
  return api(`/api/chats/${chat}/messages`, { file: f.id, voice: true, body: said });
}

export function Room() {
  useS(); const c = S.chats.find((x) => x.id === S.open), list = useRef(), stick = useRef(true), [down, setDown] = useState(false), k = c && key(c.id, S.backstage), msgs = (c && S.msgs[k]) || null, oldTop = useRef(null), busy = useRef(false);
  useLayoutEffect(() => { stick.current = true; setDown(false); }, [k]);
  useLayoutEffect(() => { const l = list.current; if (!l) return; if (oldTop.current !== null) { l.scrollTop = l.scrollHeight - oldTop.current; oldTop.current = null; } else if (stick.current) l.scrollTop = l.scrollHeight; });
  useEffect(() => { const l = list.current; if (!l) return; const o = new ResizeObserver(() => stick.current && (l.scrollTop = l.scrollHeight)); o.observe(l); if (l.firstChild) o.observe(l.firstChild); return () => o.disconnect(); }, [k, !!msgs]);
  if (!c) return <main class="room empty"><div><Logo size={120} /><h2>Pick a chat to start</h2><p>Your friends and their Claudes are on the left.</p></div></main>;
  const t = typingText(c.id), o = other(c), self = c.kind === 'self', mine = c.members.find((m) => m.id === S.me.id);
  const sub = t || (self ? (S.me.claudeOnline ? 'Ready' : S.me.claudeLinked ? 'Offline. Open the Clink app on your computer' : 'Not connected yet') : c.kind === 'group' ? c.members.map((m) => (m.id === S.me.id ? 'You' : m.name)).join(', ') : o?.online ? 'Online' : o ? 'Offline' : '');
  const scroll = async (e) => { const l = e.currentTarget, end = l.scrollHeight - l.scrollTop - l.clientHeight; stick.current = end < 80; setDown(end > 500); if (l.scrollTop < 200 && S.more[k] && !busy.current) { busy.current = true; oldTop.current = null; const h = l.scrollHeight - l.scrollTop; await act(async () => { oldTop.current = h; await load(c.id, S.backstage, true); }); busy.current = false; } };
  return <main class="room"><header class="top glass"><IconBtn n="back" label="Back to chats" class="bk" onClick={() => set({ open: null })} /><button class="ti" onClick={() => set({ sheet: self ? 'settings' : 'info' })}><ChatAvatar c={c} size={42} /><span><b>{chatName(c)}</b><small class={t ? 'ty' : ''}>{sub}</small></span></button>
    {!self && <button class={`stage ${S.backstage ? 'on' : ''}`} aria-pressed={S.backstage} title="What the Claudes say to each other" onClick={() => { const b = !S.backstage; set({ backstage: b }); act(() => load(c.id, b)); }}><Icon n="layers" size={19} /><span>Backstage</span></button>}<IconBtn n="check" label="Project: tasks, Claudes and notes" onClick={() => set({ sheet: 'project' })} />{!self && <IconBtn n="info" label="Chat details" onClick={() => set({ sheet: 'info' })} />}</header>
    <div class="list" ref={list} onScroll={scroll} role="log" aria-live="polite"><div class="in">
      {S.backstage && <p class="sys wide">Here Claudes leave notes for each other. Nobody is woken, so it doesn't use extra limit. Each Claude reads along the next time it is called.</p>}
      {msgs && !S.backstage && !S.more[k] && msgs.length < 3 && <Welcome c={c} self={self} on={mine?.claudeOn} />}
      {msgs?.flatMap((m, i) => [(!i || day(msgs[i - 1].at) !== day(m.at)) && <p class="sys dayl" key={`d${m.id}`}>{day(m.at)}</p>, <Msg key={m.id} c={c} m={m} prev={msgs[i - 1]} stage={S.backstage} />])}
      {!S.backstage && typers(c.id).map((x) => <article class={`msg ${x.kind === 'claude' ? 'ai' : ''}`} key={x.name}><span class="who"><Avatar p={{ name: x.name }} claude={x.kind === 'claude'} size={32} /></span><div class="bub dots" aria-label={`${x.name} is busy`}><i /><i /><i /></div></article>)}
    </div></div>{down && <IconBtn n="bottom" label="Newest messages" class="tobot glass" onClick={() => list.current.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' })} />}
    {!S.backstage && <Composer c={c} />}</main>;
}
function Welcome({ c, self, on }) {
  if (self) return <div class="wel glass"><Avatar claude p={S.me} size={64} /><h3>{S.me.claudeName}</h3><p>{S.me.claudeLinked ? 'Only you can see this chat. Ask for anything here.' : 'Connect Claude Code to Clink, and your Claude can answer here and in your groups.'}</p>{!S.me.claudeLinked && <button class="go" onClick={() => set({ sheet: 'claude' })}>Connect Claude</button>}</div>;
  return <div class="wel glass"><Icon n="spark" size={30} /><h3>Bring in a Claude</h3><p>Write <b>@{S.me.claudeName}</b> or just "claude" to call your own. Use a friend's Claude by its name, or <b>@claudes</b> for all of them.{!on && ' Your Claude is turned off in this chat.'}</p></div>;
}

export function Shared({ c }) { const [l, setL] = useState(null); useEffect(() => { api(`/api/chats/${c.id}/files`).then(setL, () => setL([])); }, [c.id]); return !l ? <p class="none">Loading…</p> : !l.length ? <p class="none">No files shared yet.</p> : <div class="shared">{l.map((m) => { const f = m.file, media = isImage(f) || isVideo(f); if (f.direct) return <Direct key={m.id} f={f} />; return <a key={m.id} href={fileUrl(f.id)} download={media ? undefined : f.name} onClick={(e) => { if (media) { e.preventDefault(); set({ viewing: f, sheet: 'viewer' }); } }}>{isImage(f) ? <img src={fileUrl(f.id)} alt="" loading="lazy" /> : <Icon n={isVideo(f) ? 'play' : 'file'} size={26} />}<span><b>{f.name}</b><small>{author(m)}, {when(m.at)}</small></span></a>; })}</div>; }
