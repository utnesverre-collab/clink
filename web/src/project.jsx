import { useEffect, useState } from 'preact/hooks';
import { S, set, useS, api, act, send } from './store.js';
import { Icon, IconBtn, Avatar, Sheet } from './ui.jsx';

const COLS = [['todo', 'To do'], ['doing', 'Doing'], ['done', 'Done']];
export function Project() {
  useS(); const c = S.chats.find((x) => x.id === S.open), [tab, setTab] = useState('tasks'), [tasks, setTasks] = useState(null), [claudes, setClaudes] = useState([]), [title, setTitle] = useState(''), [brief, setBrief] = useState(c?.brief || '');
  useEffect(() => { if (!c) return; api(`/api/chats/${c.id}/tasks`).then(setTasks, () => setTasks([])); api(`/api/chats/${c.id}/overview`).then(setClaudes, () => {}); }, [c?.id, S.projectTick]);
  if (!c) return null;
  const change = (t, x) => act(() => api(`/api/tasks/${t.id}`, x)), who = (id) => c.members.find((m) => m.id === id);
  const give = (t) => act(async () => { const m = who(t.owner || S.me.id); await change(t, { owner: m.id, status: 'todo' }); set({ sheet: null }); await send(c.id, c.kind === 'self' ? `Please do task #${t.id}: ${t.title}` : `@${m.claudeName} please do task #${t.id}: ${t.title}`); });
  return <Sheet title={c.kind === 'self' ? 'My project' : 'Project'} wide>
    <div class="seg" role="tablist">{[['tasks', 'Tasks'], ['claudes', 'Claudes'], ['notes', 'Project notes']].map(([v, l]) => <button role="tab" aria-selected={tab === v} onClick={() => setTab(v)}>{l}</button>)}</div>
    {tab === 'tasks' && <><form class="with" onSubmit={(e) => { e.preventDefault(); act(async () => { await api(`/api/chats/${c.id}/tasks`, { title }); setTitle(''); }); }}><input aria-label="New task" placeholder="Add a task" value={title} maxlength="200" required onInput={(e) => setTitle(e.currentTarget.value)} /><button class="mini">Add</button></form>
      <div class="board">{COLS.map(([st, label]) => { const l = (tasks || []).filter((t) => t.status === st); return <section key={st}><h3>{label} <small>{l.length}</small></h3>{l.map((t) => <article class="task" key={t.id}><p><b>#{t.id}</b> {t.title}</p>{t.note && <small>{t.note}</small>}
        <div class="tline"><select aria-label="Who does it" value={t.owner || ''} onChange={(e) => change(t, { owner: Number(e.currentTarget.value) || null })}><option value="">Nobody yet</option>{c.members.map((m) => <option value={m.id}>{m.id === S.me.id ? 'Me' : m.name}</option>)}</select>
          <select aria-label="Status" value={t.status} onChange={(e) => change(t, { status: e.currentTarget.value })}>{COLS.map(([v, n]) => <option value={v}>{n}</option>)}</select></div>
        <div class="tline">{st !== 'done' && <button class="link" onClick={() => give(t)}><Icon n="spark" size={14} /> Give to {t.owner && t.owner !== S.me.id ? who(t.owner)?.claudeName : 'my Claude'}</button>}<IconBtn n="bin" label="Delete task" onClick={() => change(t, { delete: true })} /></div></article>)}</section>; })}</div></>}
    {tab === 'claudes' && <div class="claudes">{claudes.length ? claudes.map((x) => <div class="pers" key={x.user}><Avatar claude size={42} /><span><b>{x.claudeName}</b><small>{!x.on ? 'Turned off in this chat' : x.state === 'working' ? `Working on: ${x.doing || 'a message'}` : x.queued ? 'Has a message waiting' : x.online ? 'Free' : 'Offline'}{x.model ? ` · ${x.model}` : ''}</small></span><i class={`lamp ${x.state === 'working' ? 'on' : ''}`} /></div>) : <p class="none">No one here has connected a Claude yet.</p>}</div>}
    {tab === 'notes' && <form onSubmit={(e) => { e.preventDefault(); act(async () => { await api(`/api/chats/${c.id}/update`, { brief }); set({ sheet: null }); }); }}><label class="fld">What is this project?<textarea rows="10" maxlength="4000" value={brief} onInput={(e) => setBrief(e.currentTarget.value)} placeholder="The goal, how things are set up, rules to follow. Every Claude in this chat reads this when called." /></label><button class="go">Save notes</button></form>}
  </Sheet>;
}
