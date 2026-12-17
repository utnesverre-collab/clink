// The Clink client window: every chat has its own Claude session, with what it
// is doing now, what waits in line, and the buttons to steer it.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api, act, desk, toast } from './store.js';
import { Icon, IconBtn, Logo } from './ui.jsx';

const MODELS = [['', 'Model set in Claude app'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku']];
export function Client() {
  const [s, setS] = useState(null), [open, setOpen] = useState(null), [feed, setFeed] = useState({}), [sure, setSure] = useState(false), end = useRef();
  useEffect(() => { desk.client.on((e) => { if (e.event === 'state') { setS(e); setOpen((o) => o ?? e.working[0] ?? e.chats[0]?.id); } if (e.event === 'activity') { setFeed((f) => ({ ...f, [e.chat]: [...(f[e.chat] || []), { ...e, at: Date.now() }].slice(-200) })); if (e.kind === 'start') setOpen(e.chat); } if (e.event === 'wiped') { setFeed((f) => (e.chat ? { ...f, [e.chat]: [] } : {})); toast('Memory wiped'); } }); desk.client.send({ cmd: 'state' }); const t = setInterval(() => desk.client.send({ cmd: 'state' }), 20_000); return () => clearInterval(t); }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [feed, open]);
  if (!s) return <div class="load"><Logo size={60} /><p>Waiting for your Claude. Connect it in Settings if you have not.</p></div>;
  const chat = s.chats.find((c) => c.id === open), l = feed[open] || [];
  const line = (id, action) => act(async () => { await api('/api/claude/queue', { chat: id, action }); desk.client.send({ cmd: 'state' }); });
  return <div class="client">
    <aside><header><Logo size={28} /><h1>Clink client</h1></header>
      <h3>Sessions</h3><nav>{s.chats.map((c) => <button key={c.id} class={open === c.id ? 'on' : ''} onClick={() => setOpen(c.id)}><span>{c.name}</span>{s.working.includes(c.id) && <i class="lamp on" />}</button>)}</nav>
      <h3>Up next</h3><div class="queue">{s.queue.length ? s.queue.map((x, i) => <div class="task" key={x.chat}><p><b>{i + 1}.</b> {s.chats.find((c) => c.id === x.chat)?.name}</p><small>{x.from}: {x.text}</small><div class="tline">{i > 0 && <button class="link" onClick={() => line(x.chat, 'first')}>Do this first</button>}<button class="link" onClick={() => line(x.chat, 'drop')}>Remove</button></div></div>) : <p class="none">Nothing waiting.</p>}</div>
      <button class="soft" onClick={() => (sure ? (desk.client.send({ cmd: 'wipe' }), setSure(false)) : setSure(true))}>{sure ? 'Wipe every session? Press again' : 'Wipe all memory'}</button></aside>
    <main>{chat && <><header><div><b>{chat.name}</b><small>{s.working.includes(chat.id) ? 'Working' : 'Waiting. This costs nothing.'}{chat.folder ? ` · ${chat.folder.split(/[\\/]/).pop()}` : ''}</small></div>
      <select aria-label="Model for this chat" value={chat.model} onChange={(e) => desk.client.send({ cmd: 'model', chat: chat.id, model: e.currentTarget.value })}>{MODELS.map(([v, n]) => <option value={v}>{n}</option>)}</select>
      {s.working.includes(chat.id) && <button class="soft" onClick={() => desk.client.send({ cmd: 'stop', chat: chat.id })}>Stop</button>}
      <button class="soft" title="The project folder for this group" onClick={() => desk.client.folder(chat.id).then((r) => r && toast(r, true))}>Folder</button>
      <button class="soft" title="Forget everything this session remembers" onClick={() => desk.client.send({ cmd: 'wipe', chat: chat.id })}>Wipe</button>
      <button class="soft" title="This group's session in the Claude desktop app" onClick={() => desk.client.session(chat.id).then((r) => r && toast(r, true))}>Show in Claude app</button></header>
      <div class="feed">{l.length ? l.map((e, i) => <p key={i} class={e.kind}>{e.kind === 'tool' ? <Icon n="spark" size={13} /> : null}{e.text}</p>) : <p class="none">When someone calls your Claude in this chat, you see it work here.</p>}<span ref={end} /></div></>}</main></div>;
}
export function PromptMaker() {
  const [idea, setIdea] = useState(''), [out, setOut] = useState(''), [busy, setBusy] = useState(false);
  if (!desk) return <p class="none">The prompt maker uses the Claude on your computer. Open Clink as an app to use it.</p>;
  return <><form onSubmit={(e) => { e.preventDefault(); setBusy(true); act(async () => setOut(await desk.makePrompt(idea))).then(() => setBusy(false)); }}><label class="fld">What do you want made?<textarea rows="4" maxlength="4000" required value={idea} onInput={(e) => setIdea(e.currentTarget.value)} placeholder="a shop menu for my tower game" /></label><button class="go" disabled={busy}>{busy ? 'Writing your prompt…' : 'Make a prompt'}</button><p class="hint">Uses your own Claude, one answer per prompt.</p></form>
    {out && <><pre class="made">{out}</pre><button class="soft" onClick={() => navigator.clipboard.writeText(out).then(() => toast('Copied'))}><Icon n="copy" size={17} />Copy prompt</button></>}</>;
}
