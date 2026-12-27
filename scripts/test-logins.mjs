// Run against a dedicated loopback development DB. No deployed credentials.
import { randomUUID } from "node:crypto";
import { database, migrate } from "../dist/server/db.js";
import { register } from "../dist/server/auth.js";

const target = URL.parse(process.env.DATABASE_URL || "");
if (
  !target ||
  !["postgres:", "postgresql:"].includes(target.protocol) ||
  target.hostname !== "127.0.0.1" ||
  target.search ||
  target.hash ||
  process.env.NODE_ENV === "production" ||
  process.env.RAILWAY_ENVIRONMENT_ID ||
  process.env.RENDER
)
  throw Error(
    "Use a local development DATABASE_URL with 127.0.0.1 and no query parameters",
  );
const pool = database(target.href);
try {
  await migrate(pool);
  for (const role of ["fan", "admin"]) {
    const email = role + "-" + randomUUID() + "@example.test";
    const password = randomUUID();
    if (
      !(await register(pool, { email, password, name: "Local " + role }, role))
    )
      throw Error("Local test account already exists");
    console.log(role, email, password);
  }
} finally {
  await pool.end();
}
