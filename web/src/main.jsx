import './app.css';
import { render } from 'preact';
import { useEffect } from 'preact/hooks';
import { S, set, useS, boot, desk, look } from './store.js';
import { startSky } from './sky.js';
import { Logo } from './ui.jsx';
import { Auth } from './auth.jsx';
import { Side, Room, Viewer } from './chat.jsx';
import { Ring, CallBar, Transcript } from './callui.jsx';
import { Project } from './project.jsx';
import { Client, PromptMaker } from './client.jsx';
import { Sheet } from './ui.jsx';
import { Settings, NewSheet, Info, First, OnlyClaude } from './settings.jsx';
const Prompt = () => <Sheet title="Prompt maker"><PromptMaker /></Sheet>;
const isClient = !!desk && location.search.includes('client');
function App() {
  useS();
  useEffect(() => { if (S.me && desk && !localStorage.later) !isClient && desk.status().then((d) => { set({ desk: d }); if (!d.connected && !S.sheet) set({ sheet: 'first' }); }); }, [S.me?.id]);
  useEffect(() => { const n = S.chats.reduce((a, c) => a + (c.muted ? 0 : c.unread), 0); document.title = n ? `(${n}) Clink` : 'Clink'; desk?.badge?.(n); });
  const toast = S.toast && <div class={`toast glass ${S.toast.bad ? 'bad' : ''}`} role="status">{S.toast.text}</div>;
  if (!S.ready) return <div class="load"><Logo size={84} />{!S.online && <p>Connecting…</p>}</div>;
  if (!S.me) return <><Auth />{toast}</>;
  if (isClient) return <><Client />{toast}</>;
  const Sh = { settings: Settings, new: NewSheet, info: Info, first: First, claude: OnlyClaude, transcript: Transcript, viewer: Viewer, project: Project, prompt: Prompt }[S.sheet];
  return <><div class={`shell ${S.open ? 'inchat' : ''}`}><Side /><Room /></div>{S.call && S.call.chat !== S.open && <div class="callfloat"><CallBar /></div>}<Ring />{Sh && <Sh key={S.sheet} />}{toast}</>;
}
if (desk) document.documentElement.dataset.desk = desk.platform;
look(); startSky(document.getElementById('sky')); render(<App />, document.getElementById('app')); boot();
