// Big files travel from one member's computer to another's. The server only passes
// the two introductions and never sees the file.
import { S, set, api, hooks, desk } from './store.js';

export const transfers = {}; // file id -> { have } or { busy, p, note } or { error }
const links = new Map(); // one per transfer under way
const note = (id, x) => { transfers[id] = x; set({}); };
const signal = (file, to, data) => S.ws?.readyState === 1 && S.ws.send(JSON.stringify({ t: 'p2p', file, to, data }));
const gathered = (pc) => new Promise((ok) => { if (pc.iceGatheringState === 'complete') return ok(); const t = setTimeout(ok, 2500); pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); ok(); } }); });

export async function offerFile(chat, file) {
  const info = await desk.files.prepare(file);
  const r = await api('/api/files/offer', { chat, name: file.name, mime: file.type || 'application/octet-stream', size: info.size, sha: info.sha });
  await desk.files.keep(r.id, info.token); note(r.id, { have: true });
  await api(`/api/chats/${chat}/messages`, { file: r.id });
}
export async function check(id) { if (desk && !transfers[id]) { transfers[id] = {}; if (await desk.files.have(id)) note(id, { have: true }); } }

function close(conn) { const l = links.get(conn); if (!l) return; links.delete(conn); clearTimeout(l.timer); l.pc?.close(); }
function fail(conn, why) { const l = links.get(conn); if (!l) return; close(conn); if (l.get) { desk.files.abort(l.file.id); note(l.file.id, { error: why }); } }
const wait = (conn, ms, why) => { const l = links.get(conn); if (!l) return; clearTimeout(l.timer); l.timer = setTimeout(() => fail(conn, why), ms); };

export function getFile(file) {
  if (transfers[file.id]?.busy) return;
  const conn = crypto.randomUUID(); links.set(conn, { file, get: true });
  note(file.id, { busy: true, p: 0, note: 'Looking for someone who has it…' });
  wait(conn, 10_000, 'Nobody who has this file is online right now.');
  signal(file.id, 0, { conn, want: 1 });
}

async function receive(conn, l) {
  const { file } = l, dc = l.pc.createDataChannel('file'); dc.binaryType = 'arraybuffer';
  await desk.files.begin(file.id, file.name, file.size);
  let got = 0, shown = 0, queue = Promise.resolve();
  dc.onmessage = ({ data }) => {
    wait(conn, 30_000, 'The transfer stopped. Try again.');
    if (data === 'end') { queue = queue.then(() => desk.files.end(file.id, file.sha)).then(() => { close(conn); note(file.id, { have: true }); }, (e) => fail(conn, e.message.replace(/^.*Error: /, ''))); return; }
    got += data.byteLength;
    queue = queue.then(() => desk.files.write(file.id, new Uint8Array(data))); queue.catch((e) => { console.warn('file:', e.message); fail(conn, `Could not save the file (${String(e.message).replace(/^.*Error: /, '').slice(0, 80)}). Press Get to try again.`); });
    if (got - shown > file.size / 100) { shown = got; note(file.id, { busy: true, p: got / file.size }); }
  };
}
async function deliver(dc, id, size) {
  dc.bufferedAmountLowThreshold = 1 << 20;
  for (let at = 0; at < size && dc.readyState === 'open';) {
    const chunk = await desk.files.read(id, at); if (!chunk.length) break;
    dc.send(chunk); at += chunk.length;
    if (dc.bufferedAmount > 4 << 20) await new Promise((ok) => { dc.onbufferedamountlow = ok; dc.onclose = ok; });
  }
  if (dc.readyState === 'open') dc.send('end');
}

hooks.p2p = async ({ from, file, data }) => {
  if (!desk) return; const { conn } = data; let l = links.get(conn);
  try {
    if (data.want) { if (await desk.files.have(file)) signal(file, from, { conn, have: 1 }); return; }
    if (data.have && l?.get && !l.pc) { // the first to answer sends it
      l.pc = new RTCPeerConnection({ iceServers: S.ice }); wait(conn, 30_000, 'Could not connect to the other computer.');
      await receive(conn, l); await l.pc.setLocalDescription(); await gathered(l.pc);
      signal(file, from, { conn, sdp: l.pc.localDescription, size: l.file.size }); return;
    }
    if (data.sdp?.type === 'offer' && !l && (await desk.files.have(file))) {
      l = { pc: new RTCPeerConnection({ iceServers: S.ice }) }; links.set(conn, l); wait(conn, 6 * 3600_000, '');
      l.pc.ondatachannel = ({ channel }) => { channel.onopen = () => deliver(channel, file, data.size).catch(() => close(conn)); };
      l.pc.onconnectionstatechange = () => { if (['failed', 'closed', 'disconnected'].includes(l.pc.connectionState)) close(conn); };
      await l.pc.setRemoteDescription(data.sdp); await l.pc.setLocalDescription(); await gathered(l.pc);
      signal(file, from, { conn, sdp: l.pc.localDescription }); return;
    }
    if (data.sdp?.type === 'answer' && l?.get) await l.pc.setRemoteDescription(data.sdp);
  } catch (e) { fail(conn, 'Could not connect to the other computer.'); }
};
