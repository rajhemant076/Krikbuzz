import { it, expect, vi } from "vitest";
import request from "supertest";
import { isolatedDatabase } from "./database.js";
import { createApp } from "../server/app.js";
import { repository } from "../server/db.js";
import { authentication } from "../server/auth.js";
import {
  pushService,
  vapidKeys,
  wicketPayload,
  type PushService,
} from "../server/push.js";
import { pushPayloadSchema, supportedPushEndpoint } from "../shared/push.js";
import { generate, initial } from "../server/cricket.js";
import type { simulator } from "../server/simulator.js";
import type { Delivery } from "../shared/cricket.js";
import fixtures from "./fixtures.json";

const key = "test-secret-".repeat(4);
const keys = vapidKeys({ JWT_SECRET: key });
const subscription = (endpoint: string, fill = "a") => ({
  endpoint,
  expirationTime: null,
  keys: { p256dh: fill.repeat(40), auth: fill.repeat(12) },
});

it("derives stable VAPID keys and restricts push endpoints", () => {
  const first = vapidKeys({ JWT_SECRET: key });
  const second = vapidKeys({ JWT_SECRET: key });
  expect(first).toEqual(second);
  expect(Buffer.from(first.publicKey, "base64url")).toHaveLength(65);
  expect(Buffer.from(first.privateKey, "base64url")).toHaveLength(32);
  expect(first.publicKey).not.toMatch(/[=+/]/);
  expect(vapidKeys({ JWT_SECRET: "other-secret-".repeat(3) }).publicKey).not.toBe(
    first.publicKey,
  );
  expect(
    vapidKeys({
      JWT_SECRET: key,
      VAPID_PUBLIC_KEY: "pub",
      VAPID_PRIVATE_KEY: "priv",
      VAPID_SUBJECT: "mailto:ops@example.test",
    }),
  ).toEqual({
    publicKey: "pub",
    privateKey: "priv",
    subject: "mailto:ops@example.test",
  });
  for (const allowed of [
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://web.push.apple.com/abc",
    "https://wns2.notify.windows.com/w/?token=abc",
  ])
    expect(supportedPushEndpoint(allowed), allowed).toBe(true);
  for (const rejected of [
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://fcm.googleapis.com:8443/fcm/send/abc",
    "https://fcm.googleapis.com.evil.test/fcm/send/abc",
    "https://user:pass@fcm.googleapis.com/fcm/send/abc",
    "https://evil.updates.push.services.mozilla.com/wpush/v2/abc",
    "https://evil.web.push.apple.com/abc",
    "https://evil.notify.windows.com/w/?token=abc",
    "https://127.0.0.1/push",
    "https://example.test/push",
    "not a url",
  ])
    expect(supportedPushEndpoint(rejected), rejected).toBe(false);
  expect(() =>
    vapidKeys({ JWT_SECRET: key, VAPID_PUBLIC_KEY: "pub" }),
  ).toThrow(/both VAPID/);
});

it("keeps wicket push payloads within 280 characters and preserves the score line", () => {
  const ball = generate(initial(), 5, 1, () => 0.1);
  expect(ball.wicket).toBe(true);
  const match = { home: "India", away: "Australia" };
  expect(wicketPayload(match, ball).body).toBe("India 0/1 after 0.1 overs");
  const payload = wicketPayload(match, {
    ...ball,
    commentary: "Extraordinary delivery ".repeat(30).trim(),
  });
  expect(payload.body.length).toBeLessThanOrEqual(280);
  expect(payload.body.endsWith("India 0/1 after 0.1 overs")).toBe(true);
  expect(payload.body).toContain("…");
});

it("subscribes demo balls and notifies only on wickets", () => {
  const listeners: ((ball: Delivery) => void)[] = [];
  const notifyWicket = vi.fn(async () => 1);
  const fakePush = {
    publicKey: keys.publicKey,
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
    notifyWicket,
  } as unknown as PushService;
  const demo = {
    subscribe(send: (ball: Delivery) => void) {
      listeners.push(send);
      return () => {};
    },
    start() {},
    stop: async () => {},
  } as unknown as ReturnType<typeof simulator>;
  const { sockets } = createApp(
    { matches: async () => [], history: async () => [] },
    undefined,
    demo,
    undefined,
    undefined,
    fakePush,
  );
  expect(listeners.length).toBeGreaterThan(0);
  for (const listener of listeners)
    listener(generate(initial(), 5, 1, () => 0.5));
  expect(notifyWicket).not.toHaveBeenCalled();
  const wicket = generate(initial(), 5, 1, () => 0.1);
  for (const listener of listeners) listener(wicket);
  expect(notifyWicket).toHaveBeenCalledTimes(1);
  expect(notifyWicket).toHaveBeenCalledWith("demo", wicket);
  sockets.close();
});

it.skipIf(!process.env.TEST_DATABASE_URL)(
  "guards push subscription APIs, upserts endpoints and scopes deletion to owners",
  () =>
    isolatedDatabase(async (db) => {
      const send = vi.fn(async () => ({}));
      const service = pushService(db, { keys, send });
      const { app } = createApp(
        repository(db),
        authentication(db, crypto.randomUUID()),
        undefined,
        db,
        undefined,
        service,
      );
      const api = request(app);
      const signup = async (email: string) => {
        const response = await api
          .post("/api/auth/signup")
          .send({ ...fixtures.signup, email })
          .expect(200);
        return "Bearer " + response.body.token;
      };
      const owner = await signup("push-a@example.test");
      const other = await signup("push-b@example.test");
      const endpoint = "https://fcm.googleapis.com/fcm/send/device-one";
      await api
        .get("/api/push/key")
        .expect("Cache-Control", "no-store")
        .expect(200, { publicKey: service.publicKey });
      await api
        .post("/api/push/subscribe")
        .send({ subscription: subscription(endpoint) })
        .expect(401);
      await api
        .post("/api/push/subscribe")
        .set("Authorization", owner)
        .send({ subscription: { endpoint } })
        .expect(400);
      await api
        .post("/api/push/subscribe")
        .set("Authorization", owner)
        .send({
          subscription: subscription("https://example.test/push/device-one"),
        })
        .expect(400);
      await api
        .post("/api/push/subscribe")
        .set("Authorization", owner)
        .send({ subscription: subscription(endpoint), matchId: "missing" })
        .expect(404);
      await api
        .post("/api/push/subscribe")
        .set("Authorization", owner)
        .send({ subscription: subscription(endpoint), matchId: "demo" })
        .expect(200, { ok: true });
      expect(
        (await db.query("SELECT user_id FROM push_subscriptions")).rows,
      ).toHaveLength(1);
      await api
        .post("/api/push/subscribe")
        .set("Authorization", other)
        .send({ subscription: subscription(endpoint, "b") })
        .expect(200);
      const rows = (
        await db.query(
          "SELECT user_id,p256dh FROM push_subscriptions WHERE endpoint=$1",
          [endpoint],
        )
      ).rows;
      expect(rows).toHaveLength(1);
      expect(rows[0].p256dh).toBe("b".repeat(40));
      await api
        .delete("/api/push/subscribe")
        .set("Authorization", owner)
        .send({ endpoint })
        .expect(200, { ok: true });
      expect(
        (await db.query("SELECT 1 FROM push_subscriptions")).rows,
      ).toHaveLength(1);
      await api
        .delete("/api/push/subscribe")
        .set("Authorization", other)
        .send({ endpoint })
        .expect(200, { ok: true });
      expect(
        (await db.query("SELECT 1 FROM push_subscriptions")).rows,
      ).toHaveLength(0);
      for (let i = 0; i < 11; i++)
        await api
          .post("/api/push/subscribe")
          .set("Authorization", owner)
          .send({
            subscription: subscription(
              "https://fcm.googleapis.com/fcm/send/device-" + i,
            ),
          })
          .expect(200);
      expect(
        (
          await db.query(
            "SELECT count(*)::int AS count FROM push_subscriptions",
          )
        ).rows[0].count,
      ).toBe(10);
    }),
  15000,
);

it.skipIf(!process.env.TEST_DATABASE_URL)(
  "notifies wicket subscriptions, prunes gone endpoints and records transient failures",
  () =>
    isolatedDatabase(async (db) => {
      const sent: {
        subscription: { endpoint: string };
        payload: unknown;
      }[] = [];
      const send = vi.fn(async (subscription: { endpoint: string }, payload: string) => {
        const parsed = JSON.parse(payload) as { endpoint?: string };
        sent.push({ subscription, payload: pushPayloadSchema.parse(parsed) });
        if (subscription.endpoint.endsWith("/gone")) {
          throw Object.assign(Error("gone"), { statusCode: 410 });
        }
        if (subscription.endpoint.endsWith("/fail")) throw Error("offline");
        return {};
      });
      const service = pushService(db, { keys, send });
      const {
        rows: [user],
      } = await db.query("INSERT INTO users(email,name,password_hash,role) VALUES($1,$2,$3,'fan') RETURNING id", [
        "push@example.test",
        "Push Fan",
        "hash",
      ]);
      for (const name of ["ok", "gone", "fail"])
        await service.subscribe(
          user.id,
          subscription("https://fcm.googleapis.com/fcm/send/" + name),
        );
      const wicket = generate(initial(), 5, 1, () => 0.1);
      expect(wicket.wicket).toBe(true);
      expect(await service.notifyWicket("demo", { ...wicket, commentary: "Bowled him!" })).toBe(1);
      expect(send).toHaveBeenCalledTimes(3);
      const payload = sent.find((entry) =>
        entry.subscription.endpoint.endsWith("/ok"),
      )!.payload as {
        title: string;
        body: string;
        url: string;
        tag: string;
        seq: number;
        gameNo: number;
      };
      expect(payload).toMatchObject({
        title: "Wicket! " + wicket.batter + " b " + wicket.bowler,
        body: "Bowled him! India 0/1 after 0.1 overs",
        url: "/",
        tag: "wicket-1-1",
        seq: 1,
        gameNo: 1,
      });
      const rows = (
        await db.query(
          "SELECT endpoint,failures FROM push_subscriptions ORDER BY endpoint",
        )
      ).rows;
      expect(rows).toHaveLength(2);
      expect(rows.some((r) => r.endpoint.endsWith("/gone"))).toBe(false);
      expect(rows.find((r) => r.endpoint.endsWith("/fail")).failures).toBe(1);
      // Non-wicket deliveries and matches without subscribers are ignored.
      const runs = generate({ ...initial(), legalBalls: 29 }, 5, 30, () => 0.5);
      expect(runs.wicket).toBe(false);
      expect(await service.notifyWicket("demo", runs)).toBe(0);
      expect(await service.notifyWicket("demo", wicket)).toBe(1);
      expect(send).toHaveBeenCalledTimes(5);
      expect(
        (await db.query("SELECT endpoint FROM push_subscriptions")).rows
          .find((r) => r.endpoint.endsWith("/fail")).endpoint,
      ).toContain("/fail");
      expect(
        (
          await db.query(
            "SELECT failures FROM push_subscriptions WHERE endpoint LIKE '%/fail'",
          )
        ).rows[0].failures,
      ).toBe(2);
    }),
  15000,
);
