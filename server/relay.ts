import { Redis } from "ioredis";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { deliverySchema } from "../shared/cricket.js";
import { messageSchema } from "../shared/chat.js";
import { recapSchema } from "../shared/recap.js";

const envelope = z.object({
  origin: z.string(),
  match: z.string(),
  publishedAtMs: z.int().positive().optional(),
  event: z.discriminatedUnion("type", [
    deliverySchema,
    recapSchema,
    z.object({ type: z.literal("refresh"), gameNo: z.int().positive() }),
    z.object({ type: z.literal("chat"), message: messageSchema }),
    z.object({
      type: z.literal("commentary"),
      ballSeq: z.int().positive(),
      commentary: z.string(),
      source: z.literal("ai"),
    }),
  ]),
});
export type Broadcast = z.infer<typeof envelope>["event"];

export function relay(
  receive: (id: string, event: Broadcast, publishedAtMs?: number) => void,
) {
  const origin = randomUUID();
  const url = process.env.REDIS_URL;
  const channel = process.env.REDIS_CHANNEL || "krikbuzz:v1";
  if (!url)
    return { origin, state: () => "local", send: () => {}, close: () => {} };
  const pub = new Redis(url, {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    commandTimeout: 2000,
    connectTimeout: 3000,
  });
  const sub = pub.duplicate({ autoResubscribe: false });
  let listening = false,
    closed = false;
  let retry: NodeJS.Timeout | undefined;
  function subscribe() {
    if (closed || sub.status !== "ready") return;
    void sub
      .subscribe(channel)
      .then(() => {
        listening = true;
        console.log("Redis subscribed", origin);
      })
      .catch(() => {
        if (!closed) retry = setTimeout(subscribe, 1500);
      });
  }
  sub.on("ready", subscribe);
  sub.on("close", () => {
    listening = false;
    clearTimeout(retry);
  });
  for (const client of [pub, sub]) {
    client.on("error", () => {
      /* reconnect automatically without logging credentials */
    });
    client.on("close", () => {
      if (!closed) console.warn("Redis disconnected", origin);
    });
  }
  sub.on("message", (topic, data) => {
    if (topic !== channel) return;
    try {
      const packet = envelope.parse(JSON.parse(data));
      if (packet.origin !== origin)
        receive(packet.match, packet.event, packet.publishedAtMs);
    } catch {
      console.warn("Invalid relay message");
    }
  });
  return {
    origin,
    state: () => (listening && pub.status === "ready" ? "redis" : "recovering"),
    send(match: string, event: Broadcast, publishedAtMs?: number) {
      if (pub.status === "ready")
        void pub
          .publish(
            channel,
            JSON.stringify({ origin, match, event, publishedAtMs }),
          )
          .catch(() => console.warn("Redis publish failed"));
    },
    close() {
      closed = true;
      clearTimeout(retry);
      sub.disconnect();
      pub.disconnect();
    },
  };
}
