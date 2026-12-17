// The shared project in a chat: a task board, and what each Claude is busy with.
import { Fail } from './auth.js';
import { text } from './core.js';

const STATUS = ['todo', 'doing', 'done'];
export function makeProject(db, core, publish) {
  const { q, one } = db;
  const changed = (chat) => publish({ c: chat, t: 'project' });
  const person = async (chat, v) => { const uid = Number(v) || 0; if (!uid) return null; if (!(await one('select 1 from members where chat_id = $1 and user_id = $2', [chat, uid]))) throw new Fail(400, 'That person is not in this chat.'); return uid; };
  const list = (chat) => q(`select id, title, note, status, owner, by_claude as "byClaude", created_by as "by", updated from tasks where chat_id = $1 order by status = 'done', status <> 'doing', id limit 300`, [chat]);

  return {
    list,
    tasks: async (uid, cid) => list((await core.member(uid, cid)).chat_id),
    async add(who, cid, j) {
      const c = (await core.member(who.user, cid)).chat_id;
      if ((await one('select count(*)::int as n from tasks where chat_id = $1', [c])).n >= 300) throw new Fail(409, 'This board is full. Delete some finished tasks.');
      const [row] = await q('insert into tasks(chat_id, title, note, status, owner, by_claude, created_by) values($1,$2,$3,$4,$5,$6,$7) returning id',
        [c, text(j.title, 200, 'The task'), text(j.note ?? '', 2000, 'The note', 0), STATUS.includes(j.status) ? j.status : 'todo', await person(c, j.owner), who.kind === 'claude', who.user]);
      changed(c); return row;
    },
    async change(who, taskId, j) {
      const t = await one('select * from tasks where id = $1', [Number(taskId) || 0]); if (!t) throw new Fail(404, 'That task was not found.');
      await core.member(who.user, t.chat_id);
      if (j.delete) await q('delete from tasks where id = $1', [t.id]);
      else await q('update tasks set title = $2, note = $3, status = $4, owner = $5, updated = now() where id = $1', [t.id,
        j.title === undefined ? t.title : text(j.title, 200, 'The task'), j.note === undefined ? t.note : text(j.note, 2000, 'The note', 0),
        STATUS.includes(j.status) ? j.status : t.status, j.owner === undefined ? t.owner : await person(t.chat_id, j.owner)]);
      changed(t.chat_id); return { ok: true };
    },
    // What a Claude says it is doing. Shown only inside the chat it is doing it for.
    async report(uid, j) {
      const c = (await core.member(uid, j.chat)).chat_id, state = j.state === 'working' ? 'working' : 'idle';
      await q(`insert into claude_status(user_id, chat_id, state, doing, model) values($1,$2,$3,$4,$5)
        on conflict(user_id, chat_id) do update set state = $3, doing = $4, model = $5, at = now()`, [uid, c, state, String(j.doing || '').slice(0, 200), String(j.model || '').slice(0, 60)]);
      changed(c); return { ok: true };
    },
    async overview(uid, cid) {
      const c = (await core.member(uid, cid)).chat_id;
      return q(`select u.id as "user", u.claude_name as "claudeName", x.claude_on as "on", coalesce(u.claude_seen > now() - interval '90 seconds', false) as online,
          case when s.state = 'working' and s.at > now() - interval '20 minutes' then 'working' else 'idle' end as state, coalesce(s.doing, '') as doing, coalesce(s.model, '') as model, s.at,
          exists(select 1 from wakes w where w.user_id = u.id and w.chat_id = x.chat_id) as queued
        from members x join users u on u.id = x.user_id left join claude_status s on s.user_id = u.id and s.chat_id = x.chat_id
        where x.chat_id = $1 and exists(select 1 from sessions k where k.user_id = u.id and k.kind = 'claude') order by u.name`, [c]);
    },
  };
}
