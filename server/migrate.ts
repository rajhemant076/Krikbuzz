import { database, migrate } from "./db.js";
const pool = database();
try {
  await migrate(pool);
} finally {
  await pool.end();
}
