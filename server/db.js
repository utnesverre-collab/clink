// One SQL dialect everywhere: a real Postgres server in production (DATABASE_URL),
// and an embedded Postgres in a folder when developing.
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = `
create table if not exists users(
  id bigint generated always as identity primary key,
  username text not null, code text not null unique, name text not null, pw text,
  bio text not null default '', avatar text, color int not null default 0,
  settings jsonb not null default '{}',
  claude_name text not null, claude_who text not null default 'friends', claude_mode text not null default 'ask',
  seen timestamptz, claude_seen timestamptz, created timestamptz not null default now());
create index if not exists users_name on users(username);
create table if not exists identities(provider text, subject text, user_id bigint not null references users on delete cascade, primary key(provider, subject));
create table if not exists sessions(hash text primary key, user_id bigint not null references users on delete cascade, kind text not null, label text not null default '', created timestamptz not null default now(), used timestamptz not null default now());
create index if not exists sessions_user on sessions(user_id);
create table if not exists codes(hash text primary key, user_id bigint not null references users on delete cascade, challenge text not null, expires timestamptz not null);
create table if not exists friends(a bigint references users on delete cascade, b bigint references users on delete cascade, status text not null, by_id bigint not null, at timestamptz not null default now(), primary key(a, b), check(a < b));
create index if not exists friends_b on friends(b);
create table if not exists files(id text primary key, owner bigint not null references users on delete cascade, chat_id bigint, name text not null, mime text not null, size bigint not null, secs real, peaks jsonb, created timestamptz not null default now());
create index if not exists files_chat on files(chat_id, created desc);
create table if not exists chats(id bigint generated always as identity primary key, kind text not null, name text not null default '', avatar text, brief text not null default '', pair text unique, last_at timestamptz not null default now(), created timestamptz not null default now());
create table if not exists members(chat_id bigint references chats on delete cascade, user_id bigint references users on delete cascade, role text not null default 'member', claude_on boolean not null default true, read_id bigint not null default 0, claude_read_id bigint not null default 0, since_id bigint not null default 0, muted boolean not null default false, pinned boolean not null default false, primary key(chat_id, user_id));
create index if not exists members_user on members(user_id);
create table if not exists messages(id bigint generated always as identity primary key, chat_id bigint not null references chats on delete cascade, user_id bigint references users on delete set null, kind text not null, thread text not null default 'main', type text not null default 'text', body text not null default '', file_id text, reply_to bigint, call_id bigint, edited boolean not null default false, deleted boolean not null default false, at timestamptz not null default now());
create index if not exists messages_chat on messages(chat_id, id desc);
create table if not exists reactions(message_id bigint references messages on delete cascade, user_id bigint references users on delete cascade, kind text not null, emoji text not null, primary key(message_id, user_id, kind, emoji));
create table if not exists wakes(user_id bigint references users on delete cascade, chat_id bigint references chats on delete cascade, message_id bigint not null, by_ids bigint[] not null default '{}', call_id bigint, priority boolean not null default false, at timestamptz not null default now(), primary key(user_id, chat_id));
create table if not exists tasks(id bigint generated always as identity primary key, chat_id bigint not null references chats on delete cascade, title text not null, note text not null default '', status text not null default 'todo', owner bigint, by_claude boolean not null default false, created_by bigint not null, updated timestamptz not null default now());
create index if not exists tasks_chat on tasks(chat_id);
create table if not exists claude_status(user_id bigint references users on delete cascade, chat_id bigint references chats on delete cascade, state text not null, doing text not null default '', model text not null default '', at timestamptz not null default now(), primary key(user_id, chat_id));
create table if not exists blobs(file_id text not null, part int not null, data bytea not null, primary key(file_id, part));
create table if not exists calls(id bigint generated always as identity primary key, chat_id bigint not null references chats on delete cascade, started_by bigint not null, started timestamptz not null default now(), ended timestamptz, summarizer bigint, summary_id bigint);
create unique index if not exists calls_live on calls(chat_id) where ended is null;
create table if not exists call_people(call_id bigint references calls on delete cascade, user_id bigint references users on delete cascade, claude boolean not null default false, seen timestamptz not null default now(), primary key(call_id, user_id));
create table if not exists signals(id bigint generated always as identity primary key, call_id bigint not null, from_id bigint not null, to_id bigint not null, data text not null, at timestamptz not null default now());
create table if not exists usage(user_id bigint references users on delete cascade, day date not null, wakes int not null default 0, primary key(user_id, day));
`;

export async function openDb({ url = process.env.DATABASE_URL, dir } = {}) {
  let db;
  if (url) {
    const { default: pg } = await import('pg');
    pg.types.setTypeParser(20, Number); // ids fit safely in a JS number
    // Some hosts sign their database certificate themselves: DATABASE_CA holds theirs (as text or base64)
    let ca = (process.env.DATABASE_CA || '').trim().replaceAll('\\n', '\n');
    if (ca && !ca.startsWith('-----')) ca = Buffer.from(ca, 'base64').toString();
    const at = ca ? { connectionString: url.replace(/([?&])sslmode=[^&]*&?/, '$1').replace(/[?&]$/, ''), ssl: { ca } } : { connectionString: url };
    const pool = new pg.Pool({ ...at, max: Number(process.env.DB_POOL || 20) });
    pool.on('error', (e) => console.error('database:', e.message));
    db = {
      q: async (sql, args) => (await pool.query(sql, args)).rows,
      async tx(fn) {
        const c = await pool.connect();
        try { await c.query('begin'); const r = await fn(async (s, a) => (await c.query(s, a)).rows); await c.query('commit'); return r; }
        catch (e) { await c.query('rollback'); throw e; } finally { c.release(); }
      },
      notify: (ch, text) => pool.query('select pg_notify($1,$2)', [ch, text]),
      async listen(ch, fn) {
        const connect = async () => {
          const c = new pg.Client(at);
          let gone = false;
          const again = () => { if (!gone) { gone = true; c.end().catch(() => {}); setTimeout(() => connect().catch(again), 1000); } };
          c.on('error', again); c.on('end', again);
          try { await c.connect(); c.on('notification', (n) => fn(n.payload)); await c.query(`listen ${ch}`); } catch (e) { console.error('listen:', e.message); again(); }
        };
        await connect();
      },
      close: () => pool.end(),
    };
    await db.tx(async (q) => { await q('select pg_advisory_xact_lock(727)'); for (const s of SCHEMA.split(';').filter((x) => x.trim())) await q(s); });
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    if (dir) fs.mkdirSync(path.dirname(dir), { recursive: true });
    const lite = await PGlite.create(dir);
    await lite.exec(SCHEMA);
    db = {
      q: async (sql, args) => (await lite.query(sql, args)).rows,
      tx: (fn) => lite.transaction((t) => fn(async (s, a) => (await t.query(s, a)).rows)),
      notify: (ch, text) => lite.query('select pg_notify($1,$2)', [ch, text]),
      listen: (ch, fn) => lite.listen(ch, fn),
      close: () => lite.close(),
    };
  }
  db.one = async (sql, args) => (await db.q(sql, args))[0] ?? null;
  return db;
}
