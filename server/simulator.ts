import type { Pool } from "pg";
import { descriptions } from "../shared/commentary.js";
import { generate, initial } from "./cricket.js";
import { settle } from "./predictions.js";
import { inningsState, type Delivery } from "../shared/cricket.js";

// The match lock and persisted deadline serialize competing timer ticks and restarts.
export async function advance(db: Pool, random = Math.random) {
  const tx = await db.connect();
  try {
    await tx.query("BEGIN");
    const {
      rows: [match],
    } = await tx.query(
      "SELECT state,last_seq,overs_limit FROM matches WHERE id='demo' AND next_due<=clock_timestamp() FOR UPDATE",
    );
    if (!match) {
      await tx.query("ROLLBACK");
      return null;
    }
    const before = match.state ? inningsState.parse(match.state) : initial();
    const event = generate(
      before,
      match.overs_limit,
      match.last_seq + 1,
      random,
    );
    const s = event.scoreAfter;
    event.commentary = descriptions(event)[0];
    event.source = "fallback";
    await tx.query(
      "INSERT INTO balls(match_id,seq,runs,legal,wicket,event) VALUES('demo',$1,$2,$3,$4,$5)",
      [event.seq, event.runs, event.legal, event.wicket, event],
    );
    await tx.query(
      "UPDATE matches SET status='live', last_seq=$1, runs=$2, wickets=$3, legal_balls=$4, innings=$5, state=$6, next_due=clock_timestamp()+interval '2 seconds' WHERE id='demo'",
      [event.seq, s.runs, s.wickets, s.legalBalls, s.innings, s],
    );
    await settle(tx, "demo", event);
    if (s.end)
      await tx.query(
        "INSERT INTO innings_recaps(match_id,game_no,innings,seq) VALUES('demo',$1,$2,$3)",
        [event.gameNo, event.innings, event.seq],
      );
    await tx.query("INSERT INTO commentary(match_id,seq) VALUES('demo',$1)", [
      event.seq,
    ]);
    await tx.query("COMMIT");
    return event;
  } catch (error) {
    await tx.query("ROLLBACK");
    throw error;
  } finally {
    tx.release();
  }
}

export function simulator(db: Pool) {
  const listeners = new Set<(ball: Delivery) => void>();
  let timer: NodeJS.Timeout | undefined;
  let running = false;
  let work: Promise<void> | undefined;
  async function tick() {
    try {
      const ball = await advance(db);
      if (ball) for (const send of listeners) send(ball);
    } catch (error) {
      console.error(
        "Demo tick failed",
        error instanceof Error ? error.message : "unknown error",
      );
    }
  }
  function schedule() {
    work = tick().finally(() => {
      if (running) timer = setTimeout(schedule, 200);
    });
  }
  return {
    subscribe(send: (ball: Delivery) => void) {
      listeners.add(send);
      return () => listeners.delete(send);
    },
    start() {
      if (!running) {
        running = true;
        schedule();
      }
    },
    async stop() {
      running = false;
      clearTimeout(timer);
      await work;
    },
  };
}
