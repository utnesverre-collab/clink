// What Clink does: people, friends, chats, messages, and when a Claude is called.
import { Fail, hashPassword, friendCode, readCode } from './auth.js';

export const text = (v, max, what, min = 1) => {
  const s = typeof v === 'string' ? v.normalize('NFC').trim() : '';
  if (s.length < min) throw new Fail(400, min > 1 ? `${what} needs at least ${min} characters.` : `${what} is missing.`);
  if (s.length > max) throw new Fail(400, `${what} can have up to ${max} characters.`);
  return s;
};
const id = (v) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1) throw new Fail(400, 'Bad request'); return n; };
const ids = (v) => [...new Set((Array.isArray(v) ? v : []).map(id))];
const username = (v) => { const u = String(v || '').trim().toLowerCase(); if (!/^[a-z0-9][a-z0-9_.]{2,23}$/.test(u)) throw new Fail(400, 'A username has 3 to 24 letters, numbers, dots or underscores.'); return u; };
const EMOJI = ['👍', '❤️', '😂', '🔥', '😮', '😢', '✅'];
const MAX_GROUP = 256, QUIET_AFTER = 12;
const ONLINE = "interval '90 seconds'";
const SETTINGS = { theme: ['dark', 'light', 'auto'], accent: ['mono', 'ember', 'lagoon', 'meadow', 'orchid', 'sky'], backdrop: ['plain', 'aurora', 'fireflies', 'waves', 'calm'], motion: [true, false], glow: [true, false], bubbles: ['round', 'soft', 'square'], size: ['small', 'normal', 'large'], enter: [true, false], sounds: [true, false], notify: [true, false], receipts: [true, false], speech: ['auto', 'en', 'no', 'sv', 'da', 'de', 'fr', 'es'] };
const card = (p = 'u') => `${p}.id, ${p}.username, ${p}.name, ${p}.bio, ${p}.avatar, ${p}.color, ${p}.claude_name as "claudeName", coalesce(${p}.seen > now() - ${ONLINE}, false) as online, coalesce(${p}.claude_seen > now() - ${ONLINE}, false) as "claudeOnline", ${p}.seen`;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Is this Claude being called? Reading costs its owner some usage, so plain chat
// between people never wakes a Claude.
export function called(m, owner, chatKind) {
  if (m.kind === 'system' || m.thread === 'backstage' || (m.user === owner.id && m.kind === 'claude')) return false;
  if (chatKind === 'self') return m.kind === 'human';
  const end = '(?![\\p{L}\\p{N}_])';
  // Speech recognition often writes the name as it sounds
  const b = chatKind === 'call' ? m.body.replace(/(^|[.!?]\s+)((?:hey|hi|ok|okay)[, ]+)?(?:cloud|claud|clod|klaud)(?![\p{L}])/giu, '$1$2claude') : m.body;
  if (new RegExp(`@claudes${end}`, 'iu').test(b) || new RegExp(`@${esc(owner.claudeName)}${end}`, 'iu').test(b)) return true;
  if (m.kind !== 'human') return false;
  if (m.replyClaude === owner.id) return true;
  // "hey Leon's claude", also when spoken in a voice note
  if (new RegExp(`(?<![\\p{L}\\p{N}])(?:${esc(owner.name)}|${esc(owner.username)})['’]?s? claude${end}`, 'iu').test(b)) return true;
  if (/(?<![\p{L}\p{N}])claudes(?![\p{L}\p{N}])/iu.test(b)) return true;
  // A plain "claude" calls your own, unless you were talking about someone else's
  const rest = b.replace(/(?<![\p{L}\p{N}])(?!(?:is|was|does|has|as|this|yes)(?![\p{L}]))[\p{L}\p{N}_]+(?:['’]s|s['’]?) claude/giu, '');
  return m.user === owner.id && /(?<![\p{L}\p{N}])claude(?![\p{L}\p{N}])/iu.test(rest);
}

export function makeCore(db, publish) {
  const { q, one } = db;
  const toChat = (c, t, extra) => publish({ c, t, ...extra }), toUsers = (u, t, extra) => publish({ u, t, ...extra });

  const MSG = `m.id, m.chat_id as chat, m.call_id as call, m.user_id as "user", m.kind, m.thread, m.type, m.body, m.edited, m.deleted, m.at,
    case when f.id is null or m.deleted then null else json_build_object('id', f.id, 'name', f.name, 'mime', f.mime, 'size', f.size, 'secs', f.secs, 'peaks', f.peaks) end as file,
    case when r.id is null then null else json_build_object('id', r.id, 'user', r.user_id, 'kind', r.kind, 'body', left(r.body, 140), 'type', r.type) end as reply,
    coalesce((select json_agg(json_build_object('emoji', x.emoji, 'user', x.user_id, 'kind', x.kind)) from reactions x where x.message_id = m.id), '[]') as reactions`;
  const FROM = 'from messages m left join files f on f.id = m.file_id left join messages r on r.id = m.reply_to';
  const view = (mid) => one(`select ${MSG} ${FROM} where m.id = $1`, [mid]);

  async function member(uid, cid) {
    const m = await one('select m.*, c.kind as chat_kind from members m join chats c on c.id = m.chat_id where m.chat_id = $1 and m.user_id = $2', [id(cid), uid]);
    if (!m) throw new Fail(404, 'That chat was not found.');
    return m;
  }
  const friendship = (a, b) => one('select * from friends where a = $1 and b = $2', [Math.min(a, b), Math.max(a, b)]);
  async function friendIds(uid) { return (await q("select case when a = $1 then b else a end as id from friends where (a = $1 or b = $1) and status = 'ok'", [uid])).map((r) => r.id); }

  async function createUser({ username: un, name, pw }) {
    const u = username(un), n = text(name || u, 40, 'Your name');
    for (let i = 0; ; i++) { // a code that happens to be taken is simply drawn again
      try {
        return await db.tx(async (t) => {
          const [row] = await t('insert into users(username, code, name, pw, color, claude_name) values($1,$2,$3,$4,$5,$6) returning id', [u, friendCode(), n, pw, Math.floor(Math.random() * 6), `${n}'s Claude`.slice(0, 40)]);
          const [chat] = await t("insert into chats(kind) values('self') returning id");
          await t("insert into members(chat_id, user_id, role, pinned) values($1,$2,'owner',true)", [chat.id, row.id]);
          return row.id;
        });
      } catch (e) { if (e.code !== '23505' || i > 4) throw e; }
    }
  }

  const core = {
    member, friendIds, view,
    async signup(j) {
      const pw = String(j.password || '');
      if (pw.length < 8 || pw.length > 200) throw new Fail(400, 'Use a password with at least 8 characters.');
      username(j.username);
      return createUser({ username: j.username, name: j.name, pw: await hashPassword(pw) });
    },
    async external(provider, who) {
      const hit = await one('select user_id from identities where provider = $1 and subject = $2', [provider, who.sub]);
      if (hit) return hit.user_id;
      let un = (who.name || 'user').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20) || 'user';
      if (un.length < 3) un += 'user';
      const uid = await createUser({ username: un, name: (who.name || un).slice(0, 40), pw: null });
      await q('insert into identities values($1,$2,$3)', [provider, who.sub, uid]);
      return uid;
    },
    async me(uid) {
      return one(`select ${card()}, u.code, u.settings, u.claude_who as "claudeWho", u.claude_mode as "claudeMode", u.pw is not null as "hasPassword",
        exists(select 1 from sessions s where s.user_id = u.id and s.kind = 'claude') as "claudeLinked",
        coalesce((select wakes from usage where user_id = u.id and day = current_date), 0) as "wakesToday" from users u where u.id = $1`, [uid]);
    },
    async updateMe(uid, j) {
      const set = [], args = [uid], put = (col, v) => { args.push(v); set.push(`${col} = $${args.length}`); };
      if (j.username !== undefined) put('username', username(j.username));
      if (j.name !== undefined) put('name', text(j.name, 40, 'Your name'));
      if (j.bio !== undefined) put('bio', text(j.bio, 160, 'About', 0));
      if (j.color !== undefined) put('color', Math.min(5, Math.max(0, Number(j.color) | 0)));
      if (j.avatar !== undefined) { if (j.avatar && !(await one("select 1 from files where id = $1 and owner = $2 and chat_id is null and mime like 'image/%'", [j.avatar, uid]))) throw new Fail(400, 'That picture was not found.'); put('avatar', j.avatar || null); }
      if (j.claudeName !== undefined) { const n = text(j.claudeName, 40, "Your Claude's name", 2); if (/^claudes$/i.test(n) || /[@\n]/.test(n)) throw new Fail(400, 'Pick another name for your Claude.'); put('claude_name', n); }
      if (j.claudeWho !== undefined) { if (!['me', 'friends', 'everyone'].includes(j.claudeWho)) throw new Fail(400, 'Bad request'); put('claude_who', j.claudeWho); }
      if (j.claudeMode !== undefined) { if (!['ask', 'auto'].includes(j.claudeMode)) throw new Fail(400, 'Bad request'); put('claude_mode', j.claudeMode); }
      if (j.settings !== undefined) {
        const s = Object.fromEntries(Object.entries(j.settings || {}).filter(([k, v]) => Object.hasOwn(SETTINGS, k) && SETTINGS[k].includes(v)));
        args.push(JSON.stringify(s)); set.push(`settings = settings || $${args.length}::jsonb`);
      }
      if (set.length) await q(`update users set ${set.join(', ')} where id = $1`, args);
      if (Object.keys(j).some((k) => k !== 'settings')) toUsers([uid, ...(await friendIds(uid))], 'people');
      else toUsers([uid], 'me');
      return core.me(uid);
    },
    friends: (uid) => q(`select ${card()}, f.status, f.by_id = $1 as mine from friends f join users u on u.id = case when f.a = $1 then f.b else f.a end where (f.a = $1 or f.b = $1) and (f.status <> 'blocked' or f.by_id = $1) order by u.name`, [uid]),
    async addFriend(uid, code) {
      const o = readCode(code) && (await one('select id, name from users where code = $1', [readCode(code)]));
      if (!o) throw new Fail(404, 'No one has that friend code. Check the letters and numbers.');
      if (o.id === uid) throw new Fail(400, 'That is your own code.');
      const f = await friendship(uid, o.id);
      if (f?.status === 'ok') throw new Fail(409, `You and ${o.name} are already friends.`);
      if (f?.status === 'blocked' && f.by_id === uid) throw new Fail(409, `You have blocked ${o.name}. Unblock them first.`);
      if (f && f.status === 'pending' && f.by_id !== uid) return core.answerFriend(uid, o.id, 'accept');
      // Someone who is blocked sees the same answer as everyone else.
      if (!f) { await q("insert into friends(a,b,status,by_id) values($1,$2,'pending',$3) on conflict do nothing", [Math.min(uid, o.id), Math.max(uid, o.id), uid]); toUsers([uid, o.id], 'friends'); }
      return { ok: true, sent: true };
    },
    async answerFriend(uid, other, action) {
      const o = id(other), f = await friendship(uid, o), key = [Math.min(uid, o), Math.max(uid, o)];
      if (action === 'accept') { if (f?.status !== 'pending' || f.by_id === uid) throw new Fail(400, 'There is no request to accept.'); await q("update friends set status = 'ok' where a = $1 and b = $2", key); }
      else if (action === 'remove') { if (f?.status === 'blocked') throw new Fail(400, 'Bad request'); await q('delete from friends where a = $1 and b = $2', key); }
      else if (action === 'block') { if (o === uid || !(await one('select 1 from users where id = $1', [o]))) throw new Fail(400, 'Bad request'); if (f?.status === 'blocked') throw new Fail(400, 'Already blocked.'); await q("insert into friends(a,b,status,by_id) values($1,$2,'blocked',$3) on conflict(a,b) do update set status = 'blocked', by_id = $3", [...key, uid]); }
      else if (action === 'unblock') { if (f?.status !== 'blocked' || f.by_id !== uid) throw new Fail(400, 'Bad request'); await q('delete from friends where a = $1 and b = $2', key); }
      else throw new Fail(400, 'Bad request');
      toUsers([uid, o], 'friends');
      return { ok: true };
    },

    async chats(uid, only) {
      const rows = await q(`select c.id, c.kind, c.name, c.avatar, c.brief, c.last_at as "lastAt", m.role, m.claude_on as "claudeOn", m.muted, m.pinned, m.read_id as "readId",
        (select json_agg(json_build_object('id', u.id, 'name', u.name, 'username', u.username, 'avatar', u.avatar, 'color', u.color, 'bio', u.bio, 'claudeName', u.claude_name, 'role', x.role, 'claudeOn', x.claude_on,
          'readId', case when coalesce((u.settings->>'receipts')::boolean, true) then x.read_id else 0 end, 'online', coalesce(u.seen > now() - ${ONLINE}, false), 'claudeOnline', coalesce(u.claude_seen > now() - ${ONLINE}, false)) order by u.name)
          from members x join users u on u.id = x.user_id where x.chat_id = c.id) as members,
        (select count(*)::int from (select 1 from messages n where n.chat_id = c.id and n.thread = 'main' and n.id > greatest(m.read_id, m.since_id) and n.kind <> 'system' and not (n.user_id = $1 and n.kind = 'human') limit 100) z) as unread,
        (select json_build_object('id', l.id, 'user', l.user_id, 'kind', l.kind, 'type', l.type, 'body', left(l.body, 120), 'deleted', l.deleted, 'at', l.at) from messages l where l.chat_id = c.id and l.thread = 'main' and l.id > m.since_id order by l.id desc limit 1) as last
,
        (select json_build_object('id', k.id, 'chat', k.chat_id, 'by', k.started_by, 'people', coalesce((select json_agg(json_build_object('user', p.user_id, 'claude', p.claude)) from call_people p where p.call_id = k.id), '[]')) from calls k where k.chat_id = c.id and k.ended is null) as call
        from members m join chats c on c.id = m.chat_id where m.user_id = $1 ${only ? 'and c.id = $2' : ''} order by m.pinned desc, c.last_at desc limit 500`, only ? [uid, id(only)] : [uid]);
      return rows;
    },
    async boot(uid) { const [me, friends, chats] = await Promise.all([core.me(uid), core.friends(uid), core.chats(uid)]); return { me, friends, chats }; },
    async newCode(uid) { // for when a code has been shared too widely
      await q('update users set code = $2 where id = $1', [uid, friendCode()]);
      return core.me(uid);
    },
    async openDm(uid, other) {
      const o = id(other); if ((await friendship(uid, o))?.status !== 'ok') throw new Fail(403, 'You can chat once you are friends.');
      const pair = `${Math.min(uid, o)}:${Math.max(uid, o)}`;
      const cid = await db.tx(async (t) => {
        const [c] = await t("insert into chats(kind, pair) values('dm',$1) on conflict(pair) do update set pair = excluded.pair returning id", [pair]);
        await t('insert into members(chat_id, user_id) values($1,$2),($1,$3) on conflict do nothing', [c.id, uid, o]);
        return c.id;
      });
      toUsers([uid], 'chat', { chat: cid });
      return { id: cid };
    },
    async newGroup(uid, j) {
      const name = text(j.name, 60, 'The group name'), who = ids(j.users).filter((x) => x !== uid), ok = new Set(await friendIds(uid));
      if (!who.length) throw new Fail(400, 'Pick at least one friend.');
      if (who.length >= MAX_GROUP) throw new Fail(400, `A group can have up to ${MAX_GROUP} people.`);
      if (who.some((x) => !ok.has(x))) throw new Fail(403, 'You can only add friends.');
      const cid = await db.tx(async (t) => {
        const [c] = await t("insert into chats(kind, name) values('group',$1) returning id", [name]);
        await t("insert into members(chat_id, user_id, role) select $1, x, case when x = $2 then 'owner' else 'member' end from unnest($3::bigint[]) x", [c.id, uid, [uid, ...who]]);
        return c.id;
      });
      toChat(cid, 'chat', { chat: cid });
      const me = await one('select name from users where id = $1', [uid]);
      await core.system(cid, `${me.name} created the group "${name}".`);
      return { id: cid };
    },
    async updateChat(uid, cid, j) {
      const m = await member(uid, cid);
      for (const [k, col] of [['claudeOn', 'claude_on'], ['muted', 'muted'], ['pinned', 'pinned']]) if (typeof j[k] === 'boolean') await q(`update members set ${col} = $3 where chat_id = $1 and user_id = $2`, [m.chat_id, uid, j[k]]);
      if (j.brief !== undefined) await q('update chats set brief = $2 where id = $1', [m.chat_id, text(j.brief, 4000, 'The project notes', 0)]); // anyone in the chat
      if (j.name !== undefined || j.avatar !== undefined) {
        if (m.chat_kind !== 'group' || m.role === 'member') throw new Fail(403, 'Only group admins can change this.');
        if (j.name !== undefined) await q('update chats set name = $2 where id = $1', [m.chat_id, text(j.name, 60, 'The group name')]);
        if (j.avatar !== undefined) { if (j.avatar && !(await one("select 1 from files where id = $1 and owner = $2 and chat_id is null and mime like 'image/%'", [j.avatar, uid]))) throw new Fail(400, 'That picture was not found.'); await q('update chats set avatar = $2 where id = $1', [m.chat_id, j.avatar || null]); }
      }
      toChat(m.chat_id, 'chat', { chat: m.chat_id });
      return { ok: true };
    },
    async setMembers(uid, cid, j) {
      const m = await member(uid, cid), c = m.chat_id, names = async (l) => (await q('select name from users where id = any($1)', [l])).map((u) => u.name).join(', ');
      if (m.chat_kind !== 'group') throw new Fail(400, 'Only groups have members to change.');
      const admin = m.role !== 'member', mine = (await one('select name from users where id = $1', [uid])).name;
      if (j.add) {
        if (!admin) throw new Fail(403, 'Only group admins can add people.');
        const add = ids(j.add), ok = new Set(await friendIds(uid));
        if (!add.length || add.some((x) => !ok.has(x))) throw new Fail(403, 'You can only add friends.');
        const n = await one('select count(*)::int as n from members where chat_id = $1', [c]);
        if (n.n + add.length > MAX_GROUP) throw new Fail(400, `A group can have up to ${MAX_GROUP} people.`);
        // New people see messages from now on, not what was said before.
        const top = (await one('select coalesce(max(id), 0) as id from messages where chat_id = $1', [c])).id;
        const added = await q('insert into members(chat_id, user_id, since_id, read_id, claude_read_id) select $1, x, $3, $3, $3 from unnest($2::bigint[]) x on conflict do nothing returning user_id', [c, add, top]);
        if (added.length) await core.system(c, `${mine} added ${await names(added.map((a) => a.user_id))}.`);
      } else if (j.remove) {
        const o = id(j.remove), t = await one('select role from members where chat_id = $1 and user_id = $2', [c, o]);
        if (!t) throw new Fail(404, 'That person is not in the group.');
        if (o !== uid && (!admin || t.role === 'owner' || (t.role === 'admin' && m.role !== 'owner'))) throw new Fail(403, 'You cannot remove this person.');
        await q('delete from members where chat_id = $1 and user_id = $2', [c, o]); await q('delete from wakes where chat_id = $1 and user_id = $2', [c, o]);
        if (t.role === 'owner') await q("update members set role = 'owner' where chat_id = $1 and user_id = (select user_id from members where chat_id = $1 order by role = 'admin' desc, user_id limit 1)", [c]);
        toUsers([o], 'gone', { chat: c });
        await core.system(c, o === uid ? `${mine} left the group.` : `${mine} removed ${await names([o])}.`);
      } else if (j.admin) {
        if (m.role !== 'owner') throw new Fail(403, 'Only the group owner can do this.');
        await q("update members set role = case when role = 'admin' then 'member' else 'admin' end where chat_id = $1 and user_id = $2 and role <> 'owner'", [c, id(j.admin)]);
      }
      toChat(c, 'chat', { chat: c });
      return { ok: true };
    },

    async messages(uid, cid, { before, thread = 'main', limit = 50 } = {}) {
      const m = await member(uid, cid);
      const rows = await q(`select ${MSG} ${FROM} where m.chat_id = $1 and m.thread = $2 and m.id > $3 and m.id < $4 order by m.id desc limit $5`,
        [m.chat_id, ['backstage', 'call'].includes(thread) ? thread : 'main', m.since_id, Number(before) || Number.MAX_SAFE_INTEGER, Math.min(100, Math.max(1, Number(limit) || 50))]);
      return rows.reverse();
    },
    async system(cid, body) { const [r] = await q("insert into messages(chat_id, kind, type, body) values($1,'system','text',$2) returning id", [cid, body]); toChat(cid, 'msg', { id: r.id }); },
    async send(who, cid, j) {
      const uid = who.user, m = await member(uid, cid), c = m.chat_id, claude = who.kind === 'claude';
      const live = claude && j.call ? await one('select c.id from calls c join call_people p on p.call_id = c.id where c.id = $1 and c.chat_id = $2 and c.ended is null and p.user_id = $3 and p.claude', [Number(j.call) || 0, c, uid]) : null;
      const thread = live ? 'call' : j.thread === 'backstage' ? 'backstage' : 'main';
      if (claude && !m.claude_on) throw new Fail(403, 'Claude is turned off in this chat.');
      if (thread === 'backstage' && !claude) throw new Fail(403, 'Only Claudes write backstage.');
      if (m.chat_kind === 'dm') { const o = await one('select user_id from members where chat_id = $1 and user_id <> $2', [c, uid]); if (!o || (await friendship(uid, o.user_id))?.status !== 'ok') throw new Fail(403, 'You can only write to friends.'); }
      const file = j.file ? await one('select * from files where id = $1 and owner = $2 and chat_id = $3', [String(j.file), uid, c]) : null;
      if (j.file && !file) throw new Fail(400, 'That file was not found.');
      const type = file ? (j.voice && file.mime.startsWith('audio/') ? 'voice' : 'file') : 'text', body = text(j.body ?? '', 16_000, 'The message', file ? 0 : 1);
      const reply = j.reply ? await one('select id, user_id, kind from messages where id = $1 and chat_id = $2 and id > $3', [id(j.reply), c, m.since_id]) : null;
      const [row] = await q('insert into messages(chat_id, user_id, kind, thread, type, body, file_id, reply_to, call_id) values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id', [c, uid, claude ? 'claude' : 'human', thread, type, body, file?.id ?? null, reply?.id ?? null, live?.id ?? null]);
      if (thread === 'main') await q('update chats set last_at = now() where id = $1', [c]);
      if (!claude) await q('update members set read_id = greatest(read_id, $3) where chat_id = $1 and user_id = $2', [c, uid, row.id]);
      toChat(c, 'msg', { id: row.id });
      const woken = thread !== 'backstage' ? await core.wake(c, live ? 'call' : m.chat_kind, { call: live?.id, id: row.id, user: uid, kind: claude ? 'claude' : 'human', thread, body, replyClaude: reply?.kind === 'claude' ? reply.user_id : null }) : 0;
      return { id: row.id, woken };
    },
    async wake(c, chatKind, m) {
      if (chatKind !== 'self' && chatKind !== 'call' && !/claude|@/i.test(m.body) && !m.replyClaude) return 0; // the usual case, kept cheap
      if (m.kind === 'claude') { // Claudes calling each other stop after a while, until a person writes
        const max = m.thread === 'call' ? 4 : QUIET_AFTER;
        const last = await q("select kind from messages where chat_id = $1 and thread = $3 and kind <> 'system' order by id desc limit $2", [c, max + 1, m.thread]);
        if (last.length > max && last.every((x) => x.kind === 'claude')) return 0;
      }
      const owners = await q(`select u.id, u.name, u.username, u.claude_name as "claudeName" from members x join users u on u.id = x.user_id where x.chat_id = $1 and x.claude_on
        and (u.id = $2 or u.claude_who = 'everyone' or (u.claude_who = 'friends' and exists(select 1 from friends f where f.a = least(u.id, $2::bigint) and f.b = greatest(u.id, $2::bigint) and f.status = 'ok')))`, [c, m.user]);
      let pool = owners;
      if (m.call) { const on = new Set((await q('select user_id from call_people where call_id = $1 and claude', [m.call])).map((r) => r.user_id)); pool = owners.filter((o) => on.has(o.id)); }
      let hit = pool.filter((o) => called(m, o, chatKind)).map((o) => o.id);
      // With only one Claude on a call, saying "Claude" is enough for anyone
      if (!hit.length && m.call && m.kind === 'human' && pool.length === 1 && /(^|[.!?,]\s*|\b(?:hey|hi|ok|okay)\s+)(claude|cloud)\b/i.test(m.body)) hit = [pool[0].id];
      if (!hit.length) return 0;
      await q('insert into wakes(user_id, chat_id, message_id, by_ids, call_id, priority) select x, $2, $3, array[$4::bigint], $5::bigint, $6::boolean from unnest($1::bigint[]) x on conflict(user_id, chat_id) do update set message_id = greatest(wakes.message_id, excluded.message_id), call_id = excluded.call_id, priority = wakes.priority or excluded.priority, by_ids = case when excluded.by_ids[1] = any(wakes.by_ids) then wakes.by_ids else wakes.by_ids || excluded.by_ids end', [hit, c, m.id, m.kind === 'claude' ? 0 : m.user, m.call ?? null, /\b(urgent|asap|priorit(y|ise|ize))\b/i.test(m.body)]);
      toUsers(hit, 'wake');
      return hit.length;
    },
    // Everything a Claude missed in one chat, in one go. This is what makes talking
    // cheap: backstage messages wait here until the Claude is called anyway.
    async nextWake(uid, skip = []) { // skip: chats this Claude is already busy in
      const sum = await one('select id, chat_id from calls where summarizer = $1 and summary_id is null and ended is not null and not (chat_id = any($2::bigint[])) order by ended limit 1', [uid, skip]);
      if (sum) {
        const [chat] = await core.chats(uid, sum.chat_id), m = chat && (await member(uid, sum.chat_id));
        if (!chat) { await q('update calls set summarizer = null where id = $1', [sum.id]); return core.nextWake(uid, skip); }
        const rows = await q(`select ${MSG} ${FROM} where m.call_id = $1 and m.thread = 'call' and m.id > $2 and not m.deleted order by m.id desc limit 600`, [sum.id, m.since_id]);
        return { summary: sum.id, chat, messages: rows.reverse(), byOwner: false, me: await core.me(uid) };
      }
      const w = await one("select * from wakes where user_id = $1 and not (chat_id = any($2::bigint[])) order by priority desc, at limit 1", [uid, skip]);
      if (!w) return null;
      const m = await one('select * from members where chat_id = $1 and user_id = $2', [w.chat_id, uid]);
      const [chat] = m ? await core.chats(uid, w.chat_id) : [];
      if (!chat || !m.claude_on) { await q('delete from wakes where user_id = $1 and chat_id = $2', [uid, w.chat_id]); return core.nextWake(uid, skip); }
      const rows = (await q(`select ${MSG} ${FROM} where m.chat_id = $1 and m.id > greatest($2::bigint, $3::bigint) and not m.deleted and not (m.user_id = $4 and m.kind = 'claude' and $5 <> 'self') order by m.id desc limit 60`, [w.chat_id, m.claude_read_id, m.since_id, uid, chat.kind])).reverse();
      const upto = Math.max(w.message_id, rows.at(-1)?.id ?? 0);
      // byOwner: nobody else took part in calling this Claude, so its owner's say-so counts
      const live = w.call_id && (await one('select 1 from call_people p join calls c on c.id = p.call_id where c.id = $1 and p.user_id = $2 and p.claude and c.ended is null', [w.call_id, uid]));
      return { chat, messages: rows, upto, call: live ? Number(w.call_id) : null, byOwner: w.by_ids.every((x) => Number(x) === uid), me: await core.me(uid) };
    },
    queue: (uid) => q(`select w.chat_id as chat, w.priority, w.at, (select left(m.body, 140) from messages m where m.id = w.message_id) as text,
      (select u.name from messages m join users u on u.id = m.user_id where m.id = w.message_id) as "from" from wakes w where w.user_id = $1 order by w.priority desc, w.at`, [uid]),
    async changeQueue(uid, cid, action) {
      const c = id(cid);
      if (action === 'first') { await q('update wakes set priority = (chat_id = $2) where user_id = $1', [uid, c]); }
      else if (action === 'drop') {
        const [w] = await q('delete from wakes where user_id = $1 and chat_id = $2 returning message_id', [uid, c]);
        if (w) await q('update members set claude_read_id = greatest(claude_read_id, $3) where chat_id = $1 and user_id = $2', [c, uid, w.message_id]);
      } else throw new Fail(400, 'Bad request');
      toUsers([uid], 'wake');
      return { ok: true };
    },
    async ackWake(uid, cid, upto) {
      const c = id(cid), u = id(upto);
      const gone = await q('delete from wakes where user_id = $1 and chat_id = $2 and message_id <= $3 returning 1', [uid, c, u]);
      await q('update members set claude_read_id = greatest(claude_read_id, $3) where chat_id = $1 and user_id = $2', [c, uid, u]);
      if (gone.length) await q('insert into usage values($1, current_date, 1) on conflict(user_id, day) do update set wakes = usage.wakes + 1', [uid]);
      toUsers([uid], 'me');
      return { ok: true };
    },
    async read(uid, cid, upto) {
      const c = id(cid), r = await q('update members set read_id = $3 where chat_id = $1 and user_id = $2 and read_id < $3 returning 1', [c, uid, id(upto)]);
      if (r.length) { const s = await one("select coalesce((settings->>'receipts')::boolean, true) as on from users where id = $1", [uid]); if (s.on) toChat(c, 'read', { user: uid, id: Number(upto) }); else toUsers([uid], 'read', { chat: c, user: uid, id: Number(upto) }); }
      return { ok: true };
    },
    async change(who, mid, j) {
      const m = await one('select * from messages where id = $1', [id(mid)]); if (!m) throw new Fail(404, 'That message was not found.');
      const me = await member(who.user, m.chat_id); if (m.id <= me.since_id || m.deleted) throw new Fail(404, 'That message was not found.');
      if (j.emoji) {
        if (!EMOJI.includes(j.emoji)) throw new Fail(400, 'Unknown reaction');
        const a = [m.id, who.user, who.kind, j.emoji];
        if (!(await q('delete from reactions where message_id = $1 and user_id = $2 and kind = $3 and emoji = $4 returning 1', a)).length) await q('insert into reactions values($1,$2,$3,$4) on conflict do nothing', a);
      } else {
        const own = m.user_id === who.user && (who.kind === 'human' || m.kind === 'claude'); // you may also tidy up after your own Claude
        if (j.delete) { if (!own && !(me.role !== 'member' && me.chat_kind === 'group' && who.kind === 'human')) throw new Fail(403, 'You cannot delete this message.'); await q("update messages set deleted = true, body = '' where id = $1", [m.id]); await q('delete from reactions where message_id = $1', [m.id]); }
        else { if (!own || m.type !== 'text' || (who.kind === 'human') !== (m.kind === 'human')) throw new Fail(403, 'You cannot edit this message.'); await q('update messages set body = $2, edited = true where id = $1', [m.id, text(j.body, 16_000, 'The message')]); }
      }
      toChat(m.chat_id, 'msg', { id: m.id, change: true });
      return { ok: true };
    },
    files: async (uid, cid) => { const m = await member(uid, cid); return q(`select ${MSG} ${FROM} where m.chat_id = $1 and m.id > $2 and m.file_id is not null and not m.deleted and m.type = 'file' order by m.id desc limit 200`, [m.chat_id, m.since_id]); },
    async canSeeFile(uid, f) {
      if (!f.chat_id) return true; // profile pictures
      return !!(await one('select 1 from members x where x.chat_id = $1 and x.user_id = $2 and ($3::bigint = $2 or exists(select 1 from messages m where m.chat_id = $1 and m.file_id = $4 and m.id > x.since_id and not m.deleted))', [f.chat_id, uid, f.owner, f.id]));
    },
    search: (uid, s) => q(`select ${MSG} ${FROM} join members x on x.chat_id = m.chat_id and x.user_id = $1 where m.id > x.since_id and m.thread = 'main' and not m.deleted and m.kind <> 'system' and m.body ilike $2 order by m.id desc limit 40`, [uid, `%${text(s, 80, 'The search').replace(/[%_\\]/g, '\\$&')}%`]),
  };
  return core;
}
