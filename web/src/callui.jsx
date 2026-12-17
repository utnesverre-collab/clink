import { useEffect, useState } from 'preact/hooks';
import { S, set, useS, api, act, toast, hooks, chatName, author, person, openChat } from './store.js';
import { join, leave, mute, writing, myClaude, hush, onCallEvent, lost } from './call.js';
import { Icon, IconBtn, Avatar, Sheet, clock, secs } from './ui.jsx';
hooks.call = onCallEvent; hooks.lost = lost;

export function CallButton({ c }) {
  useS(); if (c.kind === 'self') return null; const on = S.call?.chat === c.id;
  return on ? null : c.call ? <button class="joinb" onClick={() => join(c.id)}><Icon n="phone" size={18} />Join call</button> : <IconBtn n="phone" label="Start a voice call" onClick={() => join(c.id)} />;
}
export function Ring() {
  useS(); const r = S.ring, c = r && S.chats.find((x) => x.id === r.chat); if (!c) return null; const by = person(r.by);
  return <div class="ring glass" role="alertdialog" aria-label="Incoming call"><Avatar p={by || { name: '?' }} size={52} /><span><b>{by?.name || 'Someone'} is calling</b><small>{c.kind === 'group' ? c.name : 'Voice call'}</small></span>
    <button class="hang" aria-label="Ignore" onClick={() => set({ ring: null })}><Icon n="x" /></button><button class="pick-up" aria-label="Join" onClick={() => { openChat(c.id); join(c.id); }}><Icon n="phone" /></button></div>;
}
export function CallBar() {
  useS(); const k = S.call, [, tick] = useState(0), [more, setMore] = useState(false);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  if (!k) return null; const c = S.chats.find((x) => x.id === k.chat); if (!c) return null;
  const me = k.people.find((p) => p.user === S.me.id), claudes = k.people.filter((p) => p.claude), last = k.said.at(-1);
  return <section class={`call glass ${more ? 'more' : ''}`} aria-label="Voice call">
    <header><button class="ct" onClick={() => openChat(c.id)}><b>{chatName(c)}</b><small>{secs((Date.now() - k.since) / 1000)} · {k.people.length === 1 ? 'Waiting for others' : `${k.people.length} on the call`}</small></button>
      <IconBtn n={k.muted ? 'micoff' : 'mic'} label={k.muted ? 'Unmute' : 'Mute'} class={k.muted ? 'off' : ''} aria-pressed={k.muted} onClick={mute} /><IconBtn n="text" label="Show what was said" aria-expanded={more} onClick={() => setMore(!more)} /><button class="hang" aria-label="Leave call" title="Leave call" onClick={leave}><Icon n="hangup" /></button></header>
    <div class="who-on">{k.people.map((p) => { const u = person(p.user) || { name: '?' }; return <figure key={p.user}><Avatar p={u} size={46} /><figcaption>{p.user === S.me.id ? 'You' : u.name}</figcaption></figure>; })}
      {claudes.map((p) => <figure key={`c${p.user}`} class={k.claudeSpeaking === p.user ? 'talking' : ''}><Avatar claude size={46} /><figcaption>{p.user === S.me.id ? 'Your Claude' : person(p.user)?.claudeName}</figcaption></figure>)}</div>
    <div class="cbtns"><button class={`soft ${me?.claude ? 'on' : ''}`} aria-pressed={!!me?.claude} onClick={() => myClaude(!me?.claude)}><Icon n="spark" size={17} />{me?.claude ? 'Remove my Claude' : 'Add my Claude'}</button>{k.claudeSpeaking && <button class="soft" onClick={hush}>Stop talking</button>}</div>
    <p class="say-hint" role="status">{k.status || (!k.writing ? "You're not being written down, so Claudes can't hear you and the summary won't include you." : claudes.length ? 'Claudes hear you through the written words. Say "Claude" to ask one.' : 'What you say is written down for a summary.')}</p>
    {more ? <><div class="said-list">{k.said.length ? k.said.map((m) => <p key={m.id}><b>{author(m)}</b> {m.body}</p>) : <p class="none">Nothing written down yet.</p>}</div><label class="row tog"><span><b>Write down what I say</b></span><input type="checkbox" role="switch" checked={k.writing} onChange={writing} /><i /></label></> : last && <p class="lastline"><b>{author(last)}:</b> {last.body}</p>}
  </section>;
}
export function Transcript() {
  useS(); const [l, setL] = useState(null); useEffect(() => { api(`/api/calls/${S.callView}/transcript`).then(setL, () => setL([])); }, []);
  return <Sheet title="What was said">{!l ? <p class="none">Loading…</p> : !l.length ? <p class="none">Nothing was written down on this call.</p> : <div class="said-list full">{l.map((m) => <p key={m.id}><time>{clock(m.at)}</time> <b>{author(m)}</b> {m.body}</p>)}</div>}</Sheet>;
}
