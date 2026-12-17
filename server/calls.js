// Voice calls. Sound goes straight between the people on the call; the server only
// introduces them to each other, keeps the written record, and asks for a summary.
import { Fail } from './auth.js';
import { text } from './core.js';

const MAX_PEOPLE = 8; // everyone sends their voice to everyone else, so calls stay small
const STUN = [{ urls: 'stun:stun.l.google.com:19302' }];
export const ice = () => { try { return JSON.parse(process.env.ICE_SERVERS) || STUN; } catch { return STUN; } };

export function makeCalls(db, core, publish) {
  const { q, one } = db;
  const state = async (callId) => {
    const c = await one('select id, chat_id as chat, started_by as "by", started, ended from calls where id = $1', [callId]);
    if (!c) return null;
    c.people = await q('select user_id as "user", claude from call_people where call_id = $1 order by user_id', [callId]);
    return c;
  };
  const tell = async (callId) => { const c = await state(callId); publish({ c: c.chat, t: 'call', call: c }); return c; };
  async function inCall(uid, callId) {
    const c = await one('select c.* from calls c join call_people p on p.call_id = c.id where c.id = $1 and p.user_id = $2 and c.ended is null', [Number(callId) || 0, uid]);
    if (!c) throw new Fail(404, 'You are not on that call.');
    await core.member(uid, c.chat_id); // someone removed from a group is out of its call too
    return c;
  }

  const calls = {
    state, inCall,
    async join(uid, chatId) {
      const m = await core.member(uid, chatId);
      if (m.chat_kind === 'self') throw new Fail(400, 'Call a friend or a group.');
      if (m.chat_kind === 'dm') {
        const o = await one('select user_id from members where chat_id = $1 and user_id <> $2', [m.chat_id, uid]);
        if (!o || !(await core.friendIds(uid)).includes(o.user_id)) throw new Fail(403, 'You can only call friends.');
      }
      // One call at a time for each person
      for (const old of await q('select p.call_id from call_people p join calls c on c.id = p.call_id where p.user_id = $1 and c.chat_id <> $2 and c.ended is null', [uid, m.chat_id])) await calls.leave(uid, old.call_id);
      let c = await one('select id from calls where chat_id = $1 and ended is null', [m.chat_id]), started = false;
      if (!c) {
        c = await one('insert into calls(chat_id, started_by) values($1,$2) on conflict do nothing returning id', [m.chat_id, uid]);
        started = !!c; c ??= await one('select id from calls where chat_id = $1 and ended is null', [m.chat_id]);
      }
      const there = await q('select user_id from call_people where call_id = $1', [c.id]);
      if (there.length >= MAX_PEOPLE && !there.some((p) => p.user_id === uid)) throw new Fail(409, `A call can have up to ${MAX_PEOPLE} people.`);
      await q('insert into call_people(call_id, user_id) values($1,$2) on conflict(call_id, user_id) do update set seen = now()', [c.id, uid]);
      if (started) await core.system(m.chat_id, `${(await one('select name from users where id = $1', [uid])).name} started a call.`);
      return { ...(await tell(c.id)), ice: ice(), started };
    },
    async leave(uid, callId) {
      const left = await q('delete from call_people where call_id = $1 and user_id = $2 returning claude', [Number(callId) || 0, uid]);
      if (!left.length) return { ok: true };
      if (!(await one('select 1 from call_people where call_id = $1', [callId]))) await finish(Number(callId), left[0].claude ? uid : null);
      else await tell(callId);
      return { ok: true };
    },
    async claude(uid, callId, on) {
      const c = await inCall(uid, callId);
      const m = await core.member(uid, c.chat_id);
      if (on && !m.claude_on) throw new Fail(403, 'Your Claude is turned off in this chat.');
      if (on && !(await one("select 1 from sessions where user_id = $1 and kind = 'claude'", [uid]))) throw new Fail(409, 'Connect your Claude first, in Settings.');
      await q('update call_people set claude = $3 where call_id = $1 and user_id = $2', [c.id, uid, !!on]);
      if (on) await q('update calls set summarizer = coalesce(summarizer, $2) where id = $1', [c.id, uid]);
      else await q('update calls set summarizer = (select user_id from call_people where call_id = $1 and claude limit 1) where id = $1 and summarizer = $2', [c.id, uid]);
      return tell(c.id);
    },
    // A line of what someone said, written down on their own device.
    async say(uid, callId, body) {
      const c = await inCall(uid, callId), t = text(body, 2000, 'The line');
      const [row] = await q("insert into messages(chat_id, user_id, kind, thread, type, body, call_id) values($1,$2,'human','call','text',$3,$4) returning id", [c.chat_id, uid, t, c.id]);
      publish({ c: c.chat_id, t: 'msg', id: row.id });
      const woken = await core.wake(c.chat_id, 'call', { id: row.id, user: uid, kind: 'human', thread: 'call', body: t, call: c.id });
      return { id: row.id, woken };
    },
    async signal(uid, callId, to, data) {
      const c = await inCall(uid, callId);
      if (!(await one('select 1 from call_people where call_id = $1 and user_id = $2', [c.id, Number(to) || 0]))) return;
      const s = JSON.stringify(data ?? null); if (s.length > 60_000) return;
      // Kept in the database because it can be too big to pass between servers directly.
      const [row] = await q('insert into signals(call_id, from_id, to_id, data) values($1,$2,$3,$4) returning id', [c.id, uid, Number(to), s]);
      publish({ u: [Number(to)], t: 'signal', id: row.id });
    },
    takeSignal: (id) => one('delete from signals where id = $1 returning call_id as call, from_id as "from", data', [id]),
    beat: (uid) => q('update call_people set seen = now() where user_id = $1', [uid]),
    async dropUser(uid) { for (const r of await q('select call_id from call_people where user_id = $1', [uid])) await calls.leave(uid, r.call_id); },
    async sweep() {
      for (const r of await q("select call_id, user_id from call_people where seen < now() - interval '100 seconds'")) await calls.leave(r.user_id, r.call_id);
      await q("delete from signals where at < now() - interval '2 minutes'");
    },
    async record(uid, callId) {
      const c = await one('select * from calls where id = $1', [Number(callId) || 0]); if (!c) throw new Fail(404, 'That call was not found.');
      const m = await core.member(uid, c.chat_id);
      return q(`select id, user_id as "user", kind, body, at from messages where call_id = $1 and thread = 'call' and id > $2 and not deleted order by id limit 2000`, [c.id, m.since_id]);
    },
    // The summary is written by one Claude that was on the call.
    async summarize(uid, callId) {
      const c = await one('select * from calls where id = $1 and ended is not null', [Number(callId) || 0]); if (!c) throw new Fail(404, 'That call was not found.');
      await core.member(uid, c.chat_id);
      if (c.summary_id) throw new Fail(409, 'That call already has a summary.');
      await q('update calls set summarizer = $2 where id = $1', [c.id, uid]); publish({ u: [uid], t: 'wake' });
      return { ok: true };
    },
    async saveSummary(uid, callId, body) {
      const c = await one('select * from calls where id = $1 and summarizer = $2 and summary_id is null and ended is not null', [Number(callId) || 0, uid]); if (!c) return { ok: true };
      const t = String(body || '').trim().slice(0, 8000);
      if (!t) { await q('update calls set summarizer = null where id = $1', [c.id]); return { ok: true }; }
      const [row] = await q("insert into messages(chat_id, user_id, kind, thread, type, body, call_id) values($1,$2,'claude','main','summary',$3,$4) returning id", [c.chat_id, uid, t, c.id]);
      await q('update calls set summary_id = $2 where id = $1', [c.id, row.id]); await q('update chats set last_at = now() where id = $1', [c.chat_id]);
      publish({ c: c.chat_id, t: 'msg', id: row.id });
      return { ok: true };
    },
  };

  async function finish(callId, lastClaude) {
    const c = await one('update calls set ended = now(), summarizer = coalesce(summarizer, $2) where id = $1 and ended is null returning chat_id, summarizer, extract(epoch from now() - started)::int as secs', [callId, lastClaude]);
    if (!c) return;
    const lines = (await one("select count(*)::int as n from messages where call_id = $1 and thread = 'call'", [callId])).n;
    if (lines < 2) await q('update calls set summarizer = null where id = $1', [callId]); else if (c.summarizer) publish({ u: [c.summarizer], t: 'wake' });
    const mins = Math.floor(c.secs / 60);
    await core.system(c.chat_id, `Call ended · ${mins ? `${mins} min` : `${c.secs} sec`}`);
    await tell(callId);
  }
  return calls;
}
