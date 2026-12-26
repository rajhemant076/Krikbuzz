import type { Pool, PoolClient } from "pg";
import {
  nextOver,
  targetGame,
  pointsFor,
  buckets,
  type PickInput,
  type Ranking,
} from "../shared/predictions.js";
import type { Delivery } from "../shared/cricket.js";

export async function submit(
  db: Pool,
  id: string,
  userId: string,
  pick: PickInput,
  expectedGame?: string,
) {
  const tx = await db.connect();
  try {
    await tx.query("BEGIN");
    // Lock before looking up the latest delivery. A waiting transaction needs a fresh snapshot of balls.
    const {
      rows: [match],
    } = await tx.query(
      "SELECT state,innings,last_seq,overs_limit FROM matches WHERE id=$1 FOR UPDATE",
      [id],
    );
    if (!match) {
      await tx.query("ROLLBACK");
      return { status: 404, body: { error: "Unknown match" } };
    }
    const {
      rows: [last],
    } = await tx.query(
      "SELECT event->>'over' AS played FROM balls WHERE match_id=$1 AND seq=$2",
      [id, match.last_seq],
    );
    const target = nextOver(
      match.innings,
      Number(last?.played ?? 0),
      match.overs_limit,
      !!match.state?.end,
    );
    const gameNo = targetGame(match.state?.gameNo ?? 1, match.innings, target);
    if (
      (expectedGame !== undefined && expectedGame !== String(gameNo)) ||
      target?.innings !== pick.innings ||
      target.over !== pick.over
    ) {
      await tx.query("ROLLBACK");
      return {
        status: 409,
        body: { error: "That over is closed or is not the next over." },
      };
    }
    const result = await tx.query(
      "INSERT INTO predictions(match_id,game_no,innings,over_no,user_id,bucket) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING",
      [id, gameNo, pick.innings, pick.over, userId, pick.bucket],
    );
    await tx.query("COMMIT");
    return result.rowCount
      ? {
          status: 200,
          body: {
            ...pick,
            gameNo,
            state: "pending",
            points: null,
            actualRuns: null,
          },
        }
      : { status: 409, body: { error: "You already picked this over." } };
  } catch (error) {
    await tx.query("ROLLBACK");
    throw error;
  } finally {
    tx.release();
  }
}

export function completed(ball: Delivery) {
  return ball.legal && ball.scoreAfter.legalBalls % 6 === 0;
}
export async function settle(tx: PoolClient, id: string, ball: Delivery) {
  const scope = [id, ball.gameNo, ball.innings];
  if (completed(ball)) {
    const {
      rows: [total],
    } = await tx.query(
      `SELECT sum(runs)::int AS runs FROM balls WHERE match_id=$1 AND event->>'gameNo'=$2 AND event->>'innings'=$3 AND event->>'over'=$4 AND seq<=$5`,
      [...scope, ball.over, ball.seq],
    );
    const scores = Object.fromEntries(
      buckets.map((bucket) => [bucket, pointsFor(bucket, total.runs)]),
    );
    await tx.query(
      `UPDATE predictions SET state='scored',points=($7::jsonb->>bucket)::int,actual_runs=$5,settled_seq=$6
 WHERE match_id=$1 AND game_no=$2 AND innings=$3 AND over_no=$4 AND state='pending'`,
      [...scope, ball.over, total.runs, ball.seq, scores],
    );
  }
  if (ball.scoreAfter.end)
    await tx.query(
      "UPDATE predictions SET state='void',settled_seq=$4 WHERE match_id=$1 AND game_no=$2 AND innings=$3 AND state='pending'",
      [...scope, ball.seq],
    );
}

// A fan can pick the next opener without having a public rank in this game.
export async function pendingOpener(db: Pool, id: string, user: string) {
  const { rows } = await db.query(
    `SELECT p.game_no AS "gameNo", p.innings, p.over_no AS "over", p.bucket, p.state,
      p.points,p.actual_runs AS "actualRuns"
      FROM predictions p JOIN matches m ON m.id=p.match_id
      WHERE p.match_id=$1 AND p.user_id=$2 AND p.game_no=(m.state->>'gameNo')::int+1
      AND p.innings=1 AND p.over_no=1 AND p.state='pending'`,
    [id, user],
  );
  return rows[0];
}
export async function rankings(
  db: Pool,
  id: string,
  userId?: string,
): Promise<Ranking[]> {
  const { rows } = await db.query<Ranking>(
    `
 WITH totals AS (
 SELECT p.user_id,u.name,coalesce(sum(p.points),0)::int AS points,count(p.points)::int AS scored,
 jsonb_agg(jsonb_build_object('innings',p.innings,'over',p.over_no,'gameNo',p.game_no,'bucket',p.bucket,'state',p.state,'points',p.points,'actualRuns',p.actual_runs)
 ORDER BY p.innings DESC,p.over_no DESC) FILTER(WHERE p.user_id=$2) AS picks
 FROM predictions p JOIN matches m ON p.match_id=m.id AND p.game_no=coalesce((m.state->>'gameNo')::int,1)
 JOIN users u ON u.id=p.user_id WHERE m.id=$1 GROUP BY p.user_id,u.name)
 SELECT user_id AS "userId",name,points,scored,picks,rank() OVER(ORDER BY points DESC)::int AS rank
 FROM totals ORDER BY points DESC,user_id`,
    [id, userId ?? null],
  );
  return rows.map(({ picks, ...row }) => (picks ? { ...row, picks } : row));
}
