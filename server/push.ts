import { createECDH, createHmac, randomBytes } from "node:crypto";
import type { Pool } from "pg";
import { sendNotification, type RequestOptions } from "web-push";
import { overs } from "../shared/contract.js";
import type { Delivery } from "../shared/cricket.js";
import {
  pushPayloadSchema,
  supportedPushEndpoint,
  type PushPayload,
  type StoredPushSubscription,
} from "../shared/push.js";

export type PushKeys = {
  publicKey: string;
  privateKey: string;
  subject: string;
};

export type PushSender = (
  subscription: StoredPushSubscription,
  payload: string,
) => Promise<unknown>;

// An explicit pair wins. Otherwise derive one key pair from JWT_SECRET so both
// cluster workers agree on the same application server key without extra
// provisioning. Rotating JWT_SECRET also rotates VAPID subscriptions.
export function vapidKeys(
  env: NodeJS.ProcessEnv = process.env,
): PushKeys {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  const subject =
    env.VAPID_SUBJECT?.trim() ||
    "https://krikbuzz-live-vtsz.onrender.com";
  if (Boolean(publicKey) !== Boolean(privateKey))
    throw Error("Set both VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY, or neither");
  if (publicKey && privateKey) return { publicKey, privateKey, subject };
  const secret =
    env.JWT_SECRET?.trim() || randomBytes(32).toString("hex");
  for (let counter = 0; counter < 32; counter++) {
    const digest = createHmac("sha256", secret)
      .update("krikbuzz:vapid:v1:" + counter)
      .digest();
    try {
      const ecdh = createECDH("prime256v1");
      ecdh.setPrivateKey(digest);
      return {
        publicKey: ecdh.getPublicKey().toString("base64url"),
        privateKey: digest.toString("base64url"),
        subject,
      };
    } catch {
      /* scalar outside the curve order: try the next counter */
    }
  }
  throw Error("Could not derive VAPID keys");
}

export function wicketPayload(
  match: { home: string; away: string },
  ball: Delivery,
): PushPayload {
  const s = ball.scoreAfter;
  const team = ball.innings === 1 ? match.home : match.away;
  const line = ball.commentary?.trim();
  const scoreLine =
    team +
    " " +
    s.runs +
    "/" +
    s.wickets +
    " after " +
    overs(s.legalBalls) +
    " overs";
  const fullBody = (line ? line + " " : "") + scoreLine;
  let body: string;
  if (fullBody.length <= 280) body = fullBody;
  else if (line) {
    // Keep the score line intact by clipping the commentary first.
    const room = 280 - scoreLine.length - 2;
    body =
      room > 0
        ? line.slice(0, room - 1).trimEnd() + "… " + scoreLine
        : fullBody.slice(0, 279).trimEnd() + "…";
  } else body = fullBody.slice(0, 279).trimEnd() + "…";
  if (body.length > 280) body = fullBody.slice(0, 279).trimEnd() + "…";
  return pushPayloadSchema.parse({
    title: "Wicket! " + ball.batter + " b " + ball.bowler,
    body,
    url: "/",
    tag: "wicket-" + ball.gameNo + "-" + ball.seq,
    seq: ball.seq,
    gameNo: ball.gameNo,
  });
}

export function pushService(
  db: Pool,
  options: {
    keys?: PushKeys;
    env?: NodeJS.ProcessEnv;
    send?: PushSender;
  } = {},
) {
  const keys = options.keys ?? vapidKeys(options.env);
  const send: PushSender =
    options.send ??
    ((subscription, payload) => {
      const request: RequestOptions = {
        TTL: 3600,
        urgency: "high",
        timeout: 5000,
        vapidDetails: {
          subject: keys.subject,
          publicKey: keys.publicKey,
          privateKey: keys.privateKey,
        },
      };
      return sendNotification(subscription, payload, request);
    });

  async function subscribe(
    userId: string,
    subscription: StoredPushSubscription,
    matchId = "demo",
  ) {
    if (!supportedPushEndpoint(subscription.endpoint))
      throw Error("Unsupported push service");
    const tx = await db.connect();
    try {
      await tx.query("BEGIN");
      // Serialize a user's device registrations so concurrent calls cannot
      // leave more than ten rows for one account.
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [userId]);
      await tx.query(
        `INSERT INTO push_subscriptions(endpoint,user_id,match_id,p256dh,auth)
         VALUES($1,$2,$3,$4,$5)
         ON CONFLICT(endpoint) DO UPDATE SET
           user_id=excluded.user_id, match_id=excluded.match_id,
           p256dh=excluded.p256dh, auth=excluded.auth,
           created_at=clock_timestamp()`,
        [
          subscription.endpoint,
          userId,
          matchId,
          subscription.keys.p256dh,
          subscription.keys.auth,
        ],
      );
      // Cap one account at ten devices; drop the oldest registrations.
      await tx.query(
        `DELETE FROM push_subscriptions WHERE user_id=$1 AND endpoint IN (
           SELECT endpoint FROM push_subscriptions WHERE user_id=$1
           ORDER BY created_at DESC, endpoint DESC OFFSET 10
         )`,
        [userId],
      );
      await tx.query("COMMIT");
    } catch (error) {
      await tx.query("ROLLBACK");
      throw error;
    } finally {
      tx.release();
    }
  }

  async function unsubscribe(userId: string, endpoint: string) {
    const result = await db.query(
      "DELETE FROM push_subscriptions WHERE endpoint=$1 AND user_id=$2",
      [endpoint, userId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  // Best effort only: fixtures return quickly and callers never await this on
  // the delivery path. Gone endpoints are pruned; other failures back off via
  // the failures counter without losing the subscription immediately.
  async function notifyWicket(id: string, ball: Delivery): Promise<number> {
    if (!ball.wicket) return 0;
    try {
      const { rows: matches } = await db.query<{
        home: string;
        away: string;
      }>("SELECT home,away FROM matches WHERE id=$1", [id]);
      if (!matches[0]) return 0;
      const { rows } = await db.query<{
        endpoint: string;
        p256dh: string;
        auth: string;
      }>(
        `SELECT endpoint,p256dh,auth FROM push_subscriptions
         WHERE match_id=$1 ORDER BY created_at`,
        [id],
      );
      if (!rows.length) return 0;
      const payload = JSON.stringify(wicketPayload(matches[0], ball));
      const outcomes = await Promise.allSettled(
        rows.map((row) =>
          send(
            {
              endpoint: row.endpoint,
              keys: { p256dh: row.p256dh, auth: row.auth },
            },
            payload,
          ).then(
            () => ({ endpoint: row.endpoint, ok: true as const }),
            (error: unknown) => ({
              endpoint: row.endpoint,
              ok: false as const,
              status: Number((error as { statusCode?: number })?.statusCode),
            }),
          ),
        ),
      );
      const gone: string[] = [];
      const failed: string[] = [];
      for (const outcome of outcomes) {
        if (outcome.status !== "fulfilled" || outcome.value.ok) continue;
        const { endpoint, status } = outcome.value;
        if (status === 404 || status === 410) gone.push(endpoint);
        else failed.push(endpoint);
      }
      if (gone.length)
        await db.query(
          "DELETE FROM push_subscriptions WHERE endpoint = ANY($1::text[])",
          [gone],
        );
      if (failed.length)
        await db.query(
          "UPDATE push_subscriptions SET failures=failures+1 WHERE endpoint = ANY($1::text[])",
          [failed],
        );
      return rows.length - gone.length - failed.length;
    } catch (error) {
      console.warn(
        "Push notification skipped",
        error instanceof Error ? error.message : "unknown error",
      );
      return 0;
    }
  }

  return {
    publicKey: keys.publicKey,
    subscribe,
    unsubscribe,
    notifyWicket,
  };
}

export type PushService = ReturnType<typeof pushService>;
