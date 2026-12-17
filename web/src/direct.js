import { S, set, api, hooks, desk } from './store.js';
import { pull, serve } from './wire.js';

export const transfers = Object.create(null);
const links = new Map(), files = desk?.files;
const note = (id, x) => { transfers[id] = x; set({}); };
const message = (e) => String(e.message || e).replace(/^.*Error: /, '');
const signal = (file, to, data) => S.ws?.readyState === 1 && S.ws.send(JSON.stringify({ t: 'p2p', file, to, data: { ...data, v: 2 } }));
const gathered = (pc) => new Promise((ok) => { if (pc.iceGatheringState === 'complete') return ok(); const t = setTimeout(ok, 3000); pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); ok(); } }); });

export async function offerFile(chat, file) {
  if (!files?.serve) throw new Error('Update the Clink desktop app to share large files.');
  const info = await (file ? files.prepare(file) : files.folder());
  if (!info) return;
  const { token, ...meta } = info, r = await api('/api/files/offer', { chat, ...meta });
  await files.keep(r.id, token); note(r.id, { have: true });
  await api(`/api/chats/${chat}/messages`, { file: r.id });
}
export async function check(id) {
  if (!files || transfers[id]) return;
  const t = transfers[id] = {};
  if (await files.have(id) && transfers[id] === t) note(id, { have: true });
}

function close(l, error) {
  if (links.get(l.conn) !== l) return;
  links.delete(l.conn); clearTimeout(l.timer); l.pc?.close();
  if (l.key) files.stop(l.key);
  if (!l.get) return;
  if (l.writer) files.abort(l.writer);
  if (error && l.ticket) files.result(l.ticket, message(error)).catch(() => {});
  note(l.id, error ? { error: message(error) } : { have: true });
}
function wait(l, ms, why) {
  clearTimeout(l.timer); l.timer = setTimeout(() => close(l, why), ms);
}
async function download(l, read) {
  const { id, ticket, file, conn } = l;
  clearTimeout(l.timer);
  try {
    const raw = await read({ index: -1, part: 0 });
    note(id, { busy: true, note: 'Checking saved pieces…' });
    const { key, next } = await files.begin(id, ticket, raw);
    if (!links.has(conn)) return files.abort(key);
    l.writer = key;
    let n = next;
    while (!n.done) {
      if (!links.has(conn)) return;
      note(id, { busy: true, p: n.saved / file.size, part: n.part });
      const data = await read(n);
      if (!links.has(conn)) return;
      n = await files.write(key, n.index, data);
    }
    await files.end(key); l.writer = null; close(l);
  } catch (e) { close(l, e); }
}
const local = (l) => ({ index, part }) => files.read(l.key, index, part);
export async function getFile(file, ticket) {
  const id = file.id;
  if (!files?.serve) return note(id, { error: 'Update Clink to download this transfer.' });
  if (transfers[id]?.busy) return;
  const conn = crypto.randomUUID(), l = { conn, id, file, ticket, get: true };
  links.set(conn, l);
  note(id, { busy: true, note: 'Looking for someone who has it…' });
  try {
    if (ticket) {
      await files.result(ticket);
      if (await files.have(id)) { l.key = await files.serve(id); return download(l, local(l)); }
    }
    wait(l, 12_000, 'Nobody with this transfer is online. Ask a member to open the latest Clink app.');
    signal(id, 0, { conn, want: 1 });
  } catch (e) { close(l, e); }
}

hooks.p2p = async ({ from, file, data }) => {
  if (location.search.includes('client') || !files?.serve || data?.v !== 2 || typeof data.conn !== 'string' || from === S.me?.id) return;
  const { conn } = data;
  let l = links.get(conn);
  if (l && (l.id !== file || (l.peer && l.peer !== from))) return;
  try {
    if (data.want) { if (await files.have(file)) signal(file, from, { conn, have: 1 }); return; }
    if (data.have && l?.get && !l.pc) {
      l.peer = from;
      const pc = l.pc = new RTCPeerConnection({ iceServers: S.ice }), dc = pc.createDataChannel('clink-v2');
      wait(l, 35_000, 'Could not connect directly. Check both networks and try again.');
      dc.onopen = () => download(l, pull(dc, (e) => close(l, e)));
      await pc.setLocalDescription(); await gathered(pc);
      if (links.has(conn)) signal(file, from, { conn, sdp: pc.localDescription });
    } else if (data.sdp?.type === 'offer' && !l && links.size < 12) {
      l = { conn, id: file, peer: from }; links.set(conn, l);
      l.key = await files.serve(file, from);
      const pc = l.pc = new RTCPeerConnection({ iceServers: S.ice });
      const touch = () => wait(l, 15 * 60_000, 'The other computer stopped requesting pieces.');
      touch();
      pc.ondatachannel = ({ channel }) => {
        if (l.channel || channel.label !== 'clink-v2') return channel.close();
        l.channel = channel;
        channel.addEventListener('close', () => close(l));
        serve(channel, local(l), (e) => close(l, e), touch);
      };
      pc.onconnectionstatechange = () => { if (['failed', 'closed'].includes(pc.connectionState)) close(l); };
      await pc.setRemoteDescription(data.sdp); await pc.setLocalDescription(); await gathered(pc);
      signal(file, from, { conn, sdp: pc.localDescription });
    } else if (data.sdp?.type === 'answer' && l?.get && l.peer === from && l.pc?.signalingState === 'have-local-offer') {
      await l.pc.setRemoteDescription(data.sdp);
    }
  } catch (e) { if (l) close(l, 'Could not connect to the other computer. Press Get to retry.'); }
};

if (files?.jobs && !location.search.includes('client')) setInterval(async () => {
  if (S.me && S.ws?.readyState === 1) for (const { file, ticket } of await files.jobs()) getFile(file, ticket);
}, 1500);
