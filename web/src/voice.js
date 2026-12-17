import { pref } from './store.js';
let worker, n = 0; const jobs = new Map();
export function transcribe(audio) {
  if (!worker) { worker = new Worker('/speech.js', { type: 'module' }); worker.onmessage = ({ data }) => { const j = jobs.get(data.id); if (!j) return; jobs.delete(data.id); data.error ? j.no(new Error(data.error)) : j.ok(data.text); }; worker.onerror = (e) => { for (const j of jobs.values()) j.no(new Error(e.message || 'Speech recognition could not start.')); jobs.clear(); worker.terminate(); worker = null; }; }
  return new Promise((ok, no) => { const id = ++n; jobs.set(id, { ok, no }); const l = pref('speech'); worker.postMessage({ id, audio, local: !!window.clink, language: l === 'auto' ? navigator.language.slice(0, 2).replace(/^n[bn]$/, 'no') : l }); });
}
export async function decode(blob) {
  const ctx = new AudioContext(), raw = await ctx.decodeAudioData(await blob.arrayBuffer()); ctx.close();
  const off = new OfflineAudioContext(1, Math.ceil(raw.duration * 16000), 16000), src = off.createBufferSource(); src.buffer = raw; src.connect(off.destination); src.start();
  const audio = (await off.startRendering()).getChannelData(0), step = Math.max(1, Math.floor(audio.length / 48)), peaks = [];
  for (let i = 0; i < 48; i++) { let m = 0; for (let j = i * step; j < (i + 1) * step; j += 8) m = Math.max(m, Math.abs(audio[j] || 0)); peaks.push(m); }
  const top = Math.max(0.05, ...peaks); return { audio, secs: raw.duration, peaks: peaks.map((p) => Math.round((p / top) * 100)) };
}
export async function record(onLevel) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).catch((e) => { throw new Error(e.name === 'NotAllowedError' ? 'Clink needs permission to use your microphone.' : 'No microphone was found.'); });
  const type = ['audio/webm;codecs=opus', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t)), rec = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 48000 }), bits = []; rec.ondataavailable = (e) => bits.push(e.data);
  const ctx = new AudioContext(), an = ctx.createAnalyser(), buf = new Uint8Array(256); an.fftSize = 256; ctx.createMediaStreamSource(stream).connect(an); const t = setInterval(() => { an.getByteTimeDomainData(buf); onLevel(Math.max(...buf.map((x) => Math.abs(x - 128))) / 128); }, 80);
  const end = () => { clearInterval(t); ctx.close(); stream.getTracks().forEach((x) => x.stop()); }; rec.start();
  return { stop: () => new Promise((ok) => { rec.onstop = () => { end(); ok(new Blob(bits, { type: type.split(';')[0] })); }; rec.stop(); }), cancel: () => { rec.onstop = null; rec.stop(); end(); } };
}
