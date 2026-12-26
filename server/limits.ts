import { createHash } from "node:crypto";
import type { Pool } from "pg";
import type { Store } from "express-rate-limit";

// Share one fixed window even across worker restarts or a broker outage.
export function sharedLimit(db: Pool, scope: "auth" | "ask"): Store {
  const digest = (key: string) =>
    createHash("sha256")
      .update(scope + ":" + key)
      .digest("hex");
  let windowMs = 60000;
  return {
    prefix: scope + ":",
    init(options) {
      windowMs = options.windowMs;
    },
    async increment(key) {
      const {
        rows: [row],
      } = await db.query(
        `
        INSERT INTO request_limits VALUES ($1,1,now()+$2*interval '1 millisecond')
        ON CONFLICT(identity_hash) DO UPDATE SET
        hits=CASE WHEN request_limits.expires_at<=now() THEN 1 ELSE request_limits.hits+1 END,
        expires_at=CASE WHEN request_limits.expires_at<=now() THEN excluded.expires_at ELSE request_limits.expires_at END
        RETURNING hits,expires_at`,
        [digest(key), windowMs],
      );
      if (row.hits === 1)
        await db.query(`DELETE FROM request_limits WHERE identity_hash IN
        (SELECT identity_hash FROM request_limits WHERE expires_at<=now() LIMIT 100 FOR UPDATE SKIP LOCKED)`);
      return { totalHits: row.hits, resetTime: row.expires_at };
    },
    async decrement(key) {
      await db.query(
        "UPDATE request_limits SET hits=greatest(0,hits-1) WHERE identity_hash=$1",
        [digest(key)],
      );
    },
    async resetKey(key) {
      await db.query("DELETE FROM request_limits WHERE identity_hash=$1", [
        digest(key),
      ]);
    },
  };
}
