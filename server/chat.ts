import type { Pool } from "pg";
import type { ChatMessage } from "../shared/chat.js";

// Serialize only the rate check, never the call to the moderation service.
export async function reserveAttempt(db: Pool, user: string) {
  const tx = await db.connect();
  try {
    await tx.query("BEGIN");
    await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [user]);
    await tx.query(
      "DELETE FROM chat_attempts WHERE user_id=$1 AND attempted_at<=clock_timestamp()-interval '10 seconds'",
      [user],
    );
    const added = await tx.query(
      "INSERT INTO chat_attempts(user_id) SELECT $1 WHERE (SELECT count(*) FROM chat_attempts WHERE user_id=$1)<5",
      [user],
    );
    await tx.query("COMMIT");
    return added.rowCount === 1;
  } catch (error) {
    await tx.query("ROLLBACK");
    throw error;
  } finally {
    tx.release();
  }
}

export async function saveMessage(
  db: Pool,
  id: string,
  user: { id: string; name: string },
  text: string,
): Promise<ChatMessage> {
  const {
    rows: [row],
  } = await db.query(
    "INSERT INTO chat(match_id,user_id,body) VALUES($1,$2,$3) RETURNING id,created_at",
    [id, user.id, text],
  );
  return {
    id: row.id,
    name: user.name,
    text,
    createdAt: row.created_at.toISOString(),
  };
}
export async function recentChat(db: Pool, id: string): Promise<ChatMessage[]> {
  const { rows } = await db.query(
    'SELECT c.id,u.name,c.body AS text,c.created_at AS "createdAt" FROM chat c JOIN users u ON u.id=c.user_id WHERE c.match_id=$1 ORDER BY c.id DESC LIMIT 40',
    [id],
  );
  return rows
    .reverse()
    .map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
}
