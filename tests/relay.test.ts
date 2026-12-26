import { it, expect, vi } from "vitest";
import { relay, type Broadcast } from "../server/relay.js";
import { initial, generate } from "../server/cricket.js";
it.skipIf(!process.env.TEST_REDIS_URL)(
  "relays ordered deliveries between hubs without echo or duplicate broadcasts",
  async () => {
    vi.stubEnv("REDIS_URL", process.env.TEST_REDIS_URL);
    vi.stubEnv("REDIS_CHANNEL", crypto.randomUUID());
    const first: Broadcast[] = [],
      second: Broadcast[] = [];
    const published: (number | undefined)[] = [];
    const a = relay((_, e) => first.push(e)),
      b = relay((_, e, stamp) => {
        second.push(e);
        published.push(stamp);
      });
    try {
      // Allow the configured Redis connection timeout before sending any ball.
      await expect
        .poll(() => [a.state(), b.state()], { timeout: 4000 })
        .toEqual(["redis", "redis"]);
      const ball = generate(initial(), 5, 1, () => 0.5);
      a.send("demo", ball, ball.createdAtMs + 5);
      a.send(
        "demo",
        generate(ball.scoreAfter, 5, 2, () => 0.8),
      );
      b.send("demo", { type: "refresh", gameNo: 1 });
      await expect.poll(() => second.length).toBe(2);
      await expect.poll(() => first.length).toBe(1);
      expect(published).toEqual([ball.createdAtMs + 5, undefined]);
      expect(second.map((e) => e.type === "ball" && e.seq)).toEqual([1, 2]);
      expect(first).toEqual([{ type: "refresh", gameNo: 1 }]);
    } finally {
      a.close();
      b.close();
      vi.unstubAllEnvs();
    }
  },
  10000,
);
