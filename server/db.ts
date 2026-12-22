import { readFile, readdir } from "node:fs/promises";
import { Pool } from "pg";
import { matchSchema } from "../shared/contract.js";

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
        'SELECT id,home,away,status,last_seq AS "lastSeq",runs,wickets,legal_balls AS "legalBalls",innings,overs_limit AS "oversLimit" FROM matches ORDER BY id',
      );
      return matchSchema.array().parse(result.rows);
    },
    async history(id: string, since: number) {
      const result = await pool.query(
        "SELECT 'ball' AS type,seq,runs,legal,wicket FROM balls WHERE match_id=$1 AND seq>$2::bigint ORDER BY seq",
        [id, since],
      );
      return result.rows;
    },
  };
}
