// A call: sound between people, each device writing down its own words, and
// Claudes speaking their answers with a voice on everyone's device.
import { S, set, api, act, toast, typing, person, beep, pref } from './store.js';
import { transcribe } from './voice.js';

let c = null; // the call this device is on
const peers = new Map();
export const callState = () => S.call;
const view = (x) => set({ call: c && Object.assign(S.call || {}, x) });

export async function join(chat) {
  if (c?.chat === chat) return;
  await act(async () => {
    if (c) await leave();
    const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).catch(() => { throw new Error('Clink needs permission to use your microphone.'); });
    let r; try { r = await api(`/api/chats/${chat}/call`, {}); } catch (e) { mic.getTracks().forEach((t) => t.stop()); throw e; }
    c = { id: r.id, chat, ice: r.ice, mic, queue: Promise.resolve(), spoken: new Set() };
    set({ ring: null, call: { id: r.id, chat, people: r.people, muted: false, writing: localStorage.writing !== '0', claudeSpeaking: null, said: [], status: '', since: Date.now() } });
    const l = await api(`/api/calls/${r.id}/transcript`).catch(() => []); l.forEach((m) => c?.spoken.add(m.id)); view({ said: l.slice(-30) });
    for (const p of r.people) if (p.user !== S.me.id) await offer(p.user); // the one joining reaches out
    listen();
  });
}
export async function leave() {
  if (!c) return; const id = c.id; drop();
  await api(`/api/calls/${id}/leave`, {}).catch(() => {});
}
function drop() {
  if (!c) return;
  for (const u of [...peers.keys()]) close(u);
  c.mic.getTracks().forEach((t) => t.stop()); c.ears?.(); speechSynthesis.cancel(); c = null; set({ call: null });
}
export function mute() { if (!c) return; const m = !S.call.muted; c.mic.getAudioTracks().forEach((t) => (t.enabled = !m)); view({ muted: m }); }
export function writing() { const w = !S.call.writing; localStorage.writing = w ? '1' : '0'; view({ writing: w, status: '' }); }
export const myClaude = (on) => act(() => api(`/api/calls/${c.id}/claude`, { on }));
export const hush = () => { speechSynthesis.cancel(); view({ claudeSpeaking: null }); };

// ---------- sound between people ----------
function peer(uid) {
  let p = peers.get(uid); if (p) return p;
  const pc = new RTCPeerConnection({ iceServers: c.ice }), audio = new Audio(); audio.autoplay = true;
  p = { pc, audio, pending: [] }; peers.set(uid, p);
  c.mic.getTracks().forEach((t) => pc.addTrack(t, c.mic));
  pc.ontrack = (e) => { audio.srcObject = e.streams[0]; audio.play().catch(() => {}); };
  pc.onicecandidate = (e) => e.candidate && signal(uid, { ice: e.candidate });
  pc.onconnectionstatechange = () => { p.state = pc.connectionState; if (pc.connectionState === 'failed') toast(`Couldn't connect the sound to ${person(uid)?.name || 'someone'}. Their network may be blocking calls.`, true); view({ links: Object.fromEntries([...peers].map(([u, x]) => [u, x.state])) }); };
  return p;
}
function close(uid) { const p = peers.get(uid); if (!p) return; p.pc.close(); p.audio.srcObject = null; peers.delete(uid); }
const signal = (to, data) => c && S.ws?.readyState === 1 && S.ws.send(JSON.stringify({ t: 'signal', call: c.id, to, data }));
async function offer(uid) { close(uid); const { pc } = peer(uid); await pc.setLocalDescription(await pc.createOffer()); signal(uid, { sdp: pc.localDescription }); }
async function onSignal({ call, from, data }) {
  if (c?.id !== call || !data) return;
  if (data.sdp?.type === 'offer') close(from);
  const p = peer(from);
  if (data.sdp) { await p.pc.setRemoteDescription(data.sdp); for (const x of p.pending.splice(0)) await p.pc.addIceCandidate(x).catch(() => {}); if (data.sdp.type === 'offer') { await p.pc.setLocalDescription(await p.pc.createAnswer()); signal(from, { sdp: p.pc.localDescription }); } }
  else if (data.ice) { if (p.pc.remoteDescription) await p.pc.addIceCandidate(data.ice).catch(() => {}); else p.pending.push(data.ice); }
}
let chain = Promise.resolve(), signals = Promise.resolve();
const rung = new Set();

// ---------- what you say, written down on this device ----------
function listen() {
  const ctx = new AudioContext({ sampleRate: 16000 }), src = ctx.createMediaStreamSource(c.mic), node = ctx.createScriptProcessor(2048, 1, 1), mine = c;
  let parts = [], before = [], quiet = 0, loud = 0, floor = 0.01;
  node.onaudioprocess = (e) => {
    const x = new Float32Array(e.inputBuffer.getChannelData(0)); let sum = 0; for (const v of x) sum += v * v; const level = Math.sqrt(sum / x.length);
    // While a Claude talks out of the speakers, don't write its words down as yours
    if (!S.call?.writing || S.call.muted || speechSynthesis.speaking) { parts = []; before = []; return; }
    const voice = level > Math.max(0.015, floor * 3); if (!voice) floor = floor * 0.95 + level * 0.05;
    if (!parts.length) { before.push(x); if (before.length > 3) before.shift(); if (voice) { parts = before; before = []; quiet = 0; loud = 1; } return; }
    parts.push(x); if (voice) { quiet = 0; loud++; } else quiet++;
    if (quiet >= 6 || parts.length > 150) { // about 0.8 s of silence, or 19 s of talking
      const chunks = parts; parts = []; if (loud < 3) return;
      const audio = new Float32Array(chunks.length * 2048); chunks.forEach((p, i) => audio.set(p, i * 2048));
      chain = chain.then(async () => {
        if (c !== mine) return;
        try { const t = await transcribe(audio); view({ status: '' }); if (t && c === mine) await api(`/api/calls/${mine.id}/say`, { body: t }); }
        catch (err) { console.warn('speech:', err.message); view({ status: "Your words can't be written down right now, so Claudes can't hear you." }); }
      });
    }
  };
  src.connect(node); node.connect(ctx.destination); // its output is silent
  c.ears = () => { node.onaudioprocess = null; ctx.close(); };
}

// ---------- Claude's voice ----------
const spokenText = (t) => t.replace(/```[\s\S]*?```/g, ' I put the code in the chat. ').replace(/https?:\/\/\S+/g, 'a link').replace(/[*_`#>|@]/g, '').slice(0, 900);
function say(m) {
  if (!('speechSynthesis' in window)) return;
  const lang = navigator.language.slice(0, 2), all = speechSynthesis.getVoices(), good = all.filter((v) => v.lang.startsWith('en') && v.localService);
  const voices = good.length ? good : all.filter((v) => v.lang.startsWith(lang) || v.lang.startsWith('en'));
  const preferred = voices.filter((v) => /Samantha|Daniel|Karen|Moira|Tessa|Rishi|Aria|Guy|Jenny|Zira|David|Mark/.test(v.name)), pool = preferred.length ? preferred : voices;
  // Each Claude keeps its own voice; long answers are read sentence by sentence
  for (const part of spokenText(m.body).match(/[^.!?]+[.!?]*/g) || []) {
    const u = new SpeechSynthesisUtterance(part.trim()); if (pool.length) u.voice = pool[m.user % pool.length]; u.pitch = 0.9 + (m.user % 4) * 0.08; u.rate = 1.05;
    u.onstart = () => view({ claudeSpeaking: m.user }); u.onend = u.onerror = () => setTimeout(() => !speechSynthesis.speaking && view({ claudeSpeaking: null }), 150);
    speechSynthesis.speak(u);
  }
}
globalThis.speechSynthesis?.getVoices(); // the list loads in the background

export function onCallEvent(e) {
  if (e.t === 'signal') return (signals = signals.then(() => onSignal(e)).catch((x) => console.warn('call:', x.message)));
  if (e.t === 'call') {
    const k = e.call, chat = S.chats.find((x) => x.id === k.chat); if (chat) chat.call = k.ended ? null : k;
    if (c?.id === k.id) {
      if (k.ended || !k.people.some((p) => p.user === S.me.id)) { drop(); toast('The call ended.'); return; }
      for (const u of [...peers.keys()]) if (!k.people.some((p) => p.user === u)) close(u);
      view({ people: k.people });
    } else if (k.ended) { if (S.ring?.id === k.id) set({ ring: null }); }
    else if (!c && !rung.has(k.id) && k.people.length === 1 && k.people[0].user !== S.me.id && !chat?.muted) { rung.add(k.id); set({ ring: k }); for (let i = 0; i < 3; i++) setTimeout(() => S.ring?.id === k.id && beep(), i * 1200); setTimeout(() => S.ring?.id === k.id && set({ ring: null }), 30_000); }
    set({});
  }
  if (e.t === 'msg' && c && e.m.call === c.id && e.m.thread === 'call' && !c.spoken.has(e.m.id)) {
    c.spoken.add(e.m.id); view({ said: [...S.call.said, e.m].slice(-30) });
    if (e.m.kind === 'claude') say(e.m);
  }
}
export function lost() { if (c) { drop(); toast('The connection dropped, so you left the call.', true); } }
