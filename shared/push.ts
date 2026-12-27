import { z } from "zod";

// Browser PushSubscription.toJSON() carries these fields. Extra fields are
// dropped; the server only needs the endpoint and the two encryption keys.
export const pushSubscriptionSchema = z.object({
  endpoint: z.string().trim().url().max(2048),
  expirationTime: z.number().nullable().optional(),
  keys: z
    .object({
      p256dh: z.string().trim().min(20).max(256),
      auth: z.string().trim().min(8).max(256),
    })
    .strict(),
});
export type StoredPushSubscription = z.infer<typeof pushSubscriptionSchema>;

export const pushSubscribeBody = z.object({
  subscription: pushSubscriptionSchema,
  matchId: z.string().trim().min(1).max(60).optional(),
});
export const pushEndpointBody = z.object({
  endpoint: z.string().trim().url().max(2048),
});

export const pushPayloadSchema = z.object({
  title: z.string().min(1).max(120),
  body: z.string().min(1).max(280),
  url: z.string().min(1).max(512),
  tag: z.string().min(1).max(120),
  seq: z.int().positive().optional(),
  gameNo: z.int().positive().optional(),
});
export type PushPayload = z.infer<typeof pushPayloadSchema>;

// Public push services used by Chromium, Firefox, Safari and Edge. Rejecting
// other hosts or non-default ports keeps subscription and test endpoints from
// becoming an SSRF relay.
const services = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^web\.push\.apple\.com$/,
  /^wns2(?:-[a-z0-9-]+)?\.notify\.windows\.com$/,
];
export function supportedPushEndpoint(raw: string) {
  try {
    const url = new URL(raw);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.hash &&
      services.some((host) => host.test(url.hostname))
    );
  } catch {
    return false;
  }
}
