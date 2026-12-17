// Where shared files live: a folder on disk, or the database. The database option
// means a host without a permanent disk (most free ones) still keeps every file.
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';

const PART = 1048576;
export function makeStore(db, dir, inDb = process.env.FILES_IN_DB === '1') {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = (id) => path.join(dir, id);
  return {
    temp,
    async save(id, file) {
      if (!inDb) return;
      let part = 0;
      for await (const d of fs.createReadStream(file, { highWaterMark: PART })) await db.q('insert into blobs(file_id, part, data) values($1,$2,$3)', [id, part++, d]);
      fs.rmSync(file, { force: true });
    },
    read(id, start, end) {
      if (!inDb) return fs.createReadStream(temp(id), { start, end });
      return Readable.from((async function* () {
        // Parts may be smaller than PART, so positions are counted as they come
        let at = 0;
        for (let n = 0; at <= end; n++) {
          const row = await db.one('select data from blobs where file_id = $1 and part = $2', [id, n]); if (!row) return;
          const d = Buffer.from(row.data);
          if (at + d.length > start) yield d.subarray(Math.max(0, start - at), Math.min(d.length, end - at + 1));
          at += d.length;
        }
      })());
    },
    async remove(id) { fs.rmSync(temp(id), { force: true }); await db.q('delete from blobs where file_id = $1', [id]); },
  };
}
