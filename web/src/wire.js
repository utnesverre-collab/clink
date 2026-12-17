// One request, one length header, then exactly that many bytes. Use ordered,
// reliable channels. A frame is small enough for the default SCTP message limit.
const FRAME = 48 * 1024, MAX = 16 * 1024 ** 2;
const invalid = () => new Error('The other computer sent unexpected data. Retry the download.');
export function pull(dc, fail) {
  let pending;
  dc.binaryType = 'arraybuffer';
  dc.onmessage = ({ data }) => {
    try {
      if (!pending) throw invalid();
      const p = pending;
      if (typeof data === 'string') {
        if (data.length > 160) throw invalid();
        const h = JSON.parse(data);
        if (h.error) throw new Error('The other copy changed or is unavailable. Ask for a new share.');
        if (p.bytes || h.index !== p.index || h.part !== p.part || !Number.isInteger(h.length) ||
            h.length < 1 || h.length > MAX || (p.index !== -1 && h.length !== p.length)) throw invalid();
        p.bytes = new Uint8Array(h.length);
      } else {
        if (!p.bytes || !(data instanceof ArrayBuffer) || !data.byteLength || data.byteLength > FRAME ||
            p.at + data.byteLength > p.bytes.length) throw invalid();
        p.bytes.set(new Uint8Array(data), p.at); p.at += data.byteLength;
        if (p.at === p.bytes.length) { pending = null; clearTimeout(p.timer); p.ok(p.bytes); }
      }
    } catch (e) { if (pending) { clearTimeout(pending.timer); pending.no(e); pending = null; } fail(e); }
  };
  dc.addEventListener('close', () => {
    if (pending) { clearTimeout(pending.timer); pending.no(new Error('The connection closed. Press Get to resume.')); pending = null; }
  });
  return ({ index, part, length }) => new Promise((ok, no) => {
    if (pending || dc.readyState !== 'open') return no(invalid());
    const timer = setTimeout(() => { pending = null; no(new Error('The connection stalled. Press Get to resume.')); }, 120_000);
    pending = { index, part, length, at: 0, ok, no, timer };
    dc.send(JSON.stringify({ index, part }));
  });
}
export function serve(dc, read, fail, touch) {
  let busy = false;
  dc.bufferedAmountLowThreshold = 256 * 1024;
  dc.onmessage = async ({ data }) => {
    if (busy || typeof data !== 'string' || data.length > 120) return fail(invalid());
    busy = true;
    try {
      touch();
      const { index, part } = JSON.parse(data), b = await read({ index, part });
      dc.send(JSON.stringify({ index, part, length: b.byteLength }));
      for (let at = 0; at < b.length; at += FRAME) {
        if (dc.bufferedAmount > 512 * 1024) await new Promise((ok, no) => {
          const closed = () => no(invalid());
          dc.addEventListener('close', closed, { once: true });
          dc.onbufferedamountlow = () => { dc.removeEventListener('close', closed); ok(); };
        });
        dc.send(b.slice(at, at + FRAME));
      }
    } catch (e) {
      if (dc.readyState === 'open') dc.send('{"error":true}');
      fail(e);
    } finally { busy = false; }
  };
}
