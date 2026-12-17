import { useEffect, useRef } from 'preact/hooks';
import { set } from './store.js';

const P = {
  phone: 'M5 4h4l2 5-2.500 1.500a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z', hangup: 'M3 15c5-5 13-5 18 0l-2.500 3-3.500-1.500v-3a11 11 0 0 0-6 0v3L5.500 18z', micoff: 'M9 9v2a3 3 0 0 0 5 2.200M15 10V6a3 3 0 0 0-5.700-1.300M6 11a6 6 0 0 0 9.500 4.900M12 17v4M4 4l16 16', text: 'M5 6h14M5 11h14M5 16h9',
  send: 'M4 12 20 4l-5 16-3.500-6.500z', mic: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v4', clip: 'M20 11.500 12 19.500a5 5 0 0 1-7-7l8.500-8.500a3.300 3.300 0 0 1 4.700 4.700L9.700 17a1.600 1.600 0 0 1-2.300-2.300L15 7',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v2.500M12 18.500V21M3 12h2.500M18.500 12H21M5.600 5.600l1.800 1.800M16.600 16.600l1.800 1.800M5.600 18.400l1.800-1.800M16.600 7.400l1.800-1.800', search: 'M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM20 20l-4.600-4.600', plus: 'M12 5v14M5 12h14', back: 'M15 5l-7 7 7 7', x: 'M6 6l12 12M18 6 6 18',
  group: 'M9 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM3 19a6 6 0 0 1 12 0M16 5.500a3 3 0 0 1 0 5.500M18 14a6 6 0 0 1 3 5', person: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.500 20a7.500 7.500 0 0 1 15 0', reply: 'M10 6 4 11.500 10 17v-3.500c5 0 8 1 10 4.500-.5-6-4-9.500-10-9.500z', smile: 'M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17zM8.500 14a4.200 4.200 0 0 0 7 0M9 9.500v.2M15 9.500v.2', pen: 'M4 20l1-4L16.500 4.500l3 3L8 19z', bin: 'M5 7h14M10 7V4.500h4V7M7 7l1 13h8l1-13', copy: 'M9 9h10v11H9zM5 15V4h10',
  down: 'M12 4v11M7 11l5 5 5-5M5 20h14', file: 'M6 3h8l4 4v14H6zM14 3v4h4', play: 'M8 5l11 7-11 7z', pause: 'M8 5v14M16 5v14', info: 'M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17zM12 11v5M12 8v.2', bell: 'M6 16V11a6 6 0 0 1 12 0v5l1.500 2h-15zM10 20.500h4', mute: 'M6 16V11a6 6 0 0 1 9-5.200M18 11v5l1.500 2h-13M4 4l16 16', pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7', palette: 'M12 3.500a8.500 8.500 0 0 0 0 17c1.500 0 1.500-1 1.200-2-.4-1.500.4-2.500 1.800-2.500h2.500a3 3 0 0 0 3-3c0-5.200-3.800-9.500-8.500-9.500zM8 11v.2M11 7.500v.2M15.500 8.500v.2', spark: 'M12 3c.6 5 3.900 8.400 9 9-5.100.6-8.400 4-9 9-.6-5-3.900-8.400-9-9 5.100-.6 8.400-4 9-9z', lock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3', check: 'M5 12.500l4.500 4.500L19 7', folder: 'M3 6h6l2 2.500h10V19H3z', layers: 'M12 4l9 5-9 5-9-5zM3 14l9 5 9-5', bottom: 'M6 9l6 6 6-6', more: 'M12 6v.2M12 12v.2M12 18v.2', exit: 'M14 4h5v16h-5M4 12h11M11 8l4 4-4 4',
};
export const Icon = ({ n, size = 22 }) => <svg class="ic" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d={P[n]} /></svg>;
export const Logo = ({ size = 40 }) => (
  <svg width={size} height={size} viewBox="0 0 48 48" class="logo" aria-hidden="true"><g fill="none" stroke-linecap="round"><circle cx="17" cy="28" r="11" stroke="currentColor" stroke-width="4.600" /><path d="M23.500 19.100a11 11 0 1 1 0 17.800" transform="translate(6.500 0)" stroke="var(--glow)" stroke-width="4.600" /><path d="M24 11V6M29.500 12.500l2.600-4M18.500 12.500l-2.600-4" stroke="var(--glow)" stroke-width="2.800" /></g></svg>
);
export const fileUrl = (id) => `/api/files/${id}`;
const letters = (s = '?') => [...s.trim()].slice(0, 1).join('').toUpperCase() || '?';
export function Avatar({ p, size = 46, claude, group, dot }) {
  return <span class={`av c${(p?.color ?? (p?.id || 0)) % 6} ${claude ? 'cl' : ''}`} style={{ '--s': `${size}px` }} aria-hidden="true">
    {claude ? <Icon n="spark" size={size * 0.56} /> : p?.avatar ? <img src={fileUrl(p.avatar)} alt="" loading="lazy" /> : group ? <Icon n="group" size={size * 0.52} /> : <b>{letters(p?.name)}</b>}
    {dot && <i class="dot" />}
  </span>;
}
export const IconBtn = ({ n, label, class: c = '', ...x }) => <button type="button" class={`ib ${c}`} aria-label={label} title={label} {...x}><Icon n={n} /></button>;
export const Toggle = ({ on, set: s, label, hint, disabled }) => <label class="row tog"><span><b>{label}</b>{hint && <small>{hint}</small>}</span><input type="checkbox" role="switch" checked={on} disabled={disabled} onChange={(e) => s(e.currentTarget.checked)} /><i /></label>;

export function Sheet({ title, children, wide, close = () => set({ sheet: null }) }) {
  const ref = useRef();
  useEffect(() => { const d = ref.current, back = document.activeElement; d.showModal(); return () => { d.close(); back?.focus?.(); }; }, []);
  return <dialog ref={ref} class={`sheet glass ${wide ? 'wide' : ''}`} aria-label={title} onCancel={(e) => { e.preventDefault(); close(); }} onMouseDown={(e) => e.target === ref.current && close()}><div class="sheet-in"><header><h2>{title}</h2><IconBtn n="x" label="Close" onClick={close} /></header>{children}</div></dialog>;
}
export const clock = (d) => new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
export function day(d) { const x = new Date(d), n = new Date(), k = Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()) - new Date(x.getFullYear(), x.getMonth(), x.getDate())) / 864e5); return k === 0 ? 'Today' : k === 1 ? 'Yesterday' : k < 7 ? x.toLocaleDateString([], { weekday: 'long' }) : x.toLocaleDateString([], { day: 'numeric', month: 'short', year: x.getFullYear() === n.getFullYear() ? undefined : 'numeric' }); }
export const when = (d) => (day(d) === 'Today' ? clock(d) : day(d));
export const bytes = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : n < 1e9 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1e9).toFixed(2)} GB`);
export const secs = (s) => `${Math.floor((s || 0) / 60)}:${String(Math.floor((s || 0) % 60)).padStart(2, '0')}`;

// Markdown, built as elements so nothing in a message can become code on the page.
function inline(t, key = 0) {
  const out = [], re = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\s][^*\n]*\*)|(https?:\/\/[^\s<>()"']+[^\s<>()"'.,;:!?])|(@[\p{L}\p{N}_]+(?:['’]s [Cc]laude)?)/gu; let i = 0, m;
  while ((m = re.exec(t))) { if (m.index > i) out.push(t.slice(i, m.index)); const s = m[0], k = `${key}-${m.index}`; out.push(m[1] ? <code key={k}>{s.slice(1, -1)}</code> : m[2] ? <strong key={k}>{s.slice(2, -2)}</strong> : m[3] ? <em key={k}>{s.slice(1, -1)}</em> : m[4] ? <a key={k} href={s} target="_blank" rel="noopener noreferrer">{s}</a> : <span key={k} class="at">{s}</span>); i = m.index + s.length; }
  if (i < t.length) out.push(t.slice(i)); return out;
}
export function Rich({ text }) {
  return <div class="rich">{text.split(/(```[\s\S]*?(?:```|$))/).map((b, i) => {
    if (b.startsWith('```')) { const c = b.replace(/^```[^\n]*\n?/, '').replace(/```$/, '').replace(/\n$/, ''); return <pre key={i}><IconBtn n="copy" label="Copy code" onClick={() => navigator.clipboard.writeText(c)} /><code>{c}</code></pre>; }
    const rows = []; let list = null;
    b.replace(/^\n+|\n+$/g, '').split('\n').forEach((l, j) => { const li = l.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)/), h = l.match(/^#{1,4}\s+(.*)/); if (li) { if (!list) rows.push((list = { num: /^\s*\d/.test(l), items: [] })); list.items.push(<li key={j}>{inline(li[1], j)}</li>); } else { list = null; rows.push(h ? <p key={j}><strong>{inline(h[1], j)}</strong></p> : l ? <p key={j}>{inline(l, j)}</p> : null); } });
    return rows.map((r, j) => (r?.items ? (r.num ? <ol key={`l${j}`}>{r.items}</ol> : <ul key={`l${j}`}>{r.items}</ul>) : r));
  })}</div>;
}
