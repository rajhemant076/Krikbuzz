import { readFile, readdir } from "node:fs/promises";
import { Pool } from "pg";
import { unpack } from "./archive.js";
import type { Delivery } from "../shared/cricket.js";
import { matchSchema } from "../shared/contract.js";
import { runRate } from "../shared/cricket.js";
import { nextOver } from "../shared/predictions.js";

export function database(url = process.env.DATABASE_URL) {
  if (!url) throw Error("Set DATABASE_URL before starting Krikbuzz");
  return new Pool({ connectionString: url, connectionTimeoutMillis: 5000 });
}
export async function migrate(pool: Pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(441028)");
    await client.query(
      "CREATE TABLE IF NOT EXISTS schema_migrations (filename text PRIMARY KEY)",
    );
    for (const name of (await readdir("migrations"))
      .filter((n) => n.endsWith(".sql"))
      .sort()) {
      if (
        (
          await client.query(
            "SELECT 1 FROM schema_migrations WHERE filename=$1",
            [name],
          )
        ).rowCount
      )
        continue;
      await client.query(await readFile("migrations/" + name, "utf8"));
      await client.query("INSERT INTO schema_migrations VALUES ($1)", [name]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
export function repository(pool: Pool) {
  return {
    async matches() {
      const result = await pool.query(
        `SELECT id,home,away,status,last_seq AS "lastSeq",runs,wickets,legal_balls AS "legalBalls",innings,overs_limit AS "oversLimit",state,
          (SELECT event->>'over' FROM balls WHERE match_id=matches.id AND seq=matches.last_seq) AS played FROM matches ORDER BY id`,
      );
      return matchSchema.array().parse(
        result.rows.map((row) =>
          row.state
            ? {
                ...row,
                ...row.state,
                predictionTarget: nextOver(
                  row.innings,
                  Number(row.played),
                  row.oversLimit,
                  !!row.state.end,
                ),
                runRate: runRate(row.runs, row.legalBalls),
              }
            : row,
        ),
      );
    },
    async history(id: string, since: number, limit?: number) {
      const result = await pool.query(
        `SELECT first_seq AS seq,payload,NULL::jsonb AS ball FROM ball_archives
        WHERE match_id=$1 AND last_seq>$2::bigint AND ($3::int IS NULL OR first_seq <= $2::bigint+$3::int)
        UNION ALL
        SELECT seq,NULL::bytea,CASE WHEN line IS NOT NULL THEN event||jsonb_build_object('commentary',line,'source','ai')
        ELSE COALESCE(event,jsonb_build_object('type','ball','seq',seq,'runs',runs,'legal',legal,'wicket',wicket)) END AS ball
        FROM balls LEFT JOIN commentary USING(match_id,seq) WHERE match_id=$1 AND seq>$2::bigint
        AND ($3::int IS NULL OR seq <= $2::bigint+$3::int) ORDER BY seq`,
        [id, since, limit ?? null],
      );
      // One statement snapshot keeps readers consistent with concurrent moves.
      // Legacy rows predate the full event document.
      const events: (Partial<Omit<Delivery, "type">> & {
        type: string;
        seq: number;
      })[] = [];
      for (const row of result.rows) {
        if (!row.payload) events.push(row.ball);
        else
          for (const { seq, event, annotation } of await unpack(row.payload)) {
            if (seq <= since || (limit !== undefined && seq > since + limit))
              continue;
            events.push(
              annotation?.line != null
                ? { ...event, commentary: annotation.line, source: "ai" }
                : event,
            );
          }
      }
      return events;
    },
  };
}
