import { Pool } from "pg";
import { migrate } from "../server/db.js";
export async function isolatedDatabase(run: (db: Pool) => Promise<void>) {
  const schema = "test_" + crypto.randomUUID().replaceAll("-", "");
  const db = new Pool({
    connectionString: process.env.TEST_DATABASE_URL,
    options: "-c search_path=" + schema,
  });
  await db.query("CREATE SCHEMA " + schema);
  try {
    await migrate(db);
    await run(db);
  } finally {
    await db.query("DROP SCHEMA " + schema + " CASCADE");
    await db.end();
  }
}
