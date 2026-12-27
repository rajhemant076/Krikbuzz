import type { Pool } from "pg";
import { promisify } from "node:util";
import { gzip, gunzip } from "node:zlib";
import type { Delivery } from "../shared/cricket.js";

const compress = promisify(gzip);
const expand = promisify(gunzip);
type Entry = {
  seq: number;
  event: Delivery;
  annotation: { line: string } | null;
};

export async function unpack(payload: Buffer): Promise<Entry[]> {
  return JSON.parse((await expand(payload)).toString());
}

// One contiguous prefix at a time. Keep whole recent games available for
// settlement, model retries, questions and the latest two innings reports.
export async function archive(db: Pool, keep = 32) {
  if (!Number.isInteger(keep) || keep < 1) throw Error("Keep the active game");
  const tx = await db.connect();
  let committed = false;
  try {
    await tx.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    const lock = await tx.query(
      "SELECT pg_try_advisory_xact_lock(441029) AS ok",
    );
    if (!lock.rows[0].ok) return 0;
    const {
      rows: [range],
    } = await tx.query(
      `
      WITH prefix AS (
        SELECT seq,event FROM balls WHERE match_id='demo' ORDER BY seq LIMIT 512
      )
      SELECT COALESCE((SELECT max(last_seq) FROM ball_archives WHERE match_id='demo'),0)+1 AS first,
        max(seq) AS last FROM prefix
        WHERE event->>'innings'='2' AND event->'scoreAfter'->>'end' IS NOT NULL
        AND (event->>'gameNo')::int <=
          (SELECT (state->>'gameNo')::int FROM matches WHERE id='demo') - $1::int`,
      [keep],
    );
    if (!range.last) return 0;
    const bounds = [range.first, range.last];
    const where = "match_id='demo' AND seq BETWEEN $1 AND $2";
    // Preserve PostgreSQL timestamps and all columns, including retry metadata.
    const {
      rows: [batch],
    } = await tx.query(
      `
      SELECT json_agg(t ORDER BY seq)::text AS body FROM (
        SELECT b.*, c AS annotation, r AS summary FROM balls b
        LEFT JOIN commentary c USING(match_id,seq)
        LEFT JOIN innings_recaps r USING(match_id,seq)
        WHERE ${where}
      ) t`,
      bounds,
    );
    const raw = Buffer.from(batch.body);
    const entries: Entry[] = JSON.parse(batch.body);
    if (
      entries.length !== range.last - range.first + 1 ||
      entries.some(
        (e, i) => e.seq !== range.first + i || e.event?.seq !== e.seq,
      )
    )
      throw Error("Archive sequence mismatch");
    const zipped = await compress(raw, { level: 9 });
    await tx.query("INSERT INTO ball_archives VALUES ('demo',$1,$2,$3)", [
      ...bounds,
      zipped,
    ]);
    const saved = await tx.query(
      "SELECT payload FROM ball_archives WHERE match_id='demo' AND first_seq=$1 AND last_seq=$2",
      bounds,
    );
    if (!(await expand(saved.rows[0].payload)).equals(raw))
      throw Error("Archive verification failed");
    for (const table of ["commentary", "innings_recaps", "balls"]) {
      const result = await tx.query(
        `DELETE FROM ${table} WHERE ${where}`,
        bounds,
      );
      if (table === "balls" && result.rowCount !== entries.length)
        throw Error("Archive count mismatch");
    }
    await tx.query("COMMIT");
    committed = true;
    console.log("Verified demo archive", ...bounds, raw.length, zipped.length);
    return entries.length;
  } finally {
    try {
      if (!committed) await tx.query("ROLLBACK");
    } finally {
      tx.release();
    }
  }
}
