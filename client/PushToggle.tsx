import { useEffect, useState } from "react";
import { Bell, BellRing } from "lucide-react";
import type { Session } from "./Account";

type PushState = "loading" | "unsupported" | "signed-out" | "off" | "on";

function supported() {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

function decodeBase64Url(value: string) {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob(
    (value + padding).replaceAll("-", "+").replaceAll("_", "/"),
  );
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function sameApplicationKey(
  subscription: PushSubscription,
  applicationServerKey: Uint8Array<ArrayBuffer>,
) {
  const current = subscription.options?.applicationServerKey;
  if (!current) return false;
  const bytes = new Uint8Array(current);
  return (
    bytes.length === applicationServerKey.length &&
    bytes.every((byte, index) => byte === applicationServerKey[index])
  );
}

async function activeRegistration() {
  let registration = await navigator.serviceWorker.getRegistration();
  if (!registration)
    registration = await navigator.serviceWorker.register("/sw.js", {
      updateViaCache: "none",
    });
  return navigator.serviceWorker.ready;
}

async function pushError(response: Response, fallback: string) {
  const body = await response.json().catch(() => ({}));
  return typeof body.error === "string" ? body.error : fallback;
}

export function PushToggle({
  matchId,
  session,
  signIn,
}: {
  matchId: string;
  session?: Session;
  signIn: () => void;
}) {
  const [state, setState] = useState<PushState>(() =>
    supported() ? "loading" : "unsupported",
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function saveSubscription(
    subscription: PushSubscription,
    token: string,
  ) {
    const response = await fetch("/api/push/subscribe", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify({
        matchId,
        subscription: subscription.toJSON(),
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok)
      throw Error(await pushError(response, "Could not save wicket alerts."));
  }

  useEffect(() => {
    let active = true;
    if (!supported()) {
      setState("unsupported");
      setMessage("Wicket alerts are not supported in this browser.");
      return;
    }
    if (!session) {
      setState("signed-out");
      setMessage("");
      return;
    }
    setState("loading");
    setMessage("");
    (async () => {
      try {
        const registration = await navigator.serviceWorker.getRegistration();
        const subscription = registration
          ? await registration.pushManager.getSubscription()
          : null;
        if (!active) return;
        if (subscription) {
          // Associate an already-enabled browser subscription with this signed-in
          // account (or restore a missing server record) unless the match changed.
          await saveSubscription(subscription, session.token);
          if (!active) return;
          setState("on");
          setMessage("Wicket alerts are on for this device.");
        } else {
          setState("off");
        }
      } catch (error) {
        if (!active) return;
        setState("off");
        setMessage(
          error instanceof Error
            ? error.message
            : "Could not check notification settings.",
        );
      }
    })();
    return () => {
      active = false;
    };
  }, [session?.token, session?.user.id, matchId]);

  async function toggle() {
    if (!session) {
      signIn();
      return;
    }
    if (busy || !supported()) return;
    setBusy(true);
    setMessage("");
    try {
      if (state === "on") {
        const registration = await navigator.serviceWorker.getRegistration();
        const subscription = registration
          ? await registration.pushManager.getSubscription()
          : null;
        if (subscription) {
          const response = await fetch("/api/push/subscribe", {
            method: "DELETE",
            headers: {
              "Content-Type": "application/json",
              Authorization: "Bearer " + session.token,
            },
            body: JSON.stringify({ endpoint: subscription.endpoint }),
            signal: AbortSignal.timeout(10000),
          });
          if (!response.ok)
            throw Error(
              await pushError(response, "Could not turn off wicket alerts."),
            );
          await subscription.unsubscribe().catch(() => {});
        }
        setState("off");
        setMessage("Wicket alerts are off for this device.");
        return;
      }
      if (Notification.permission === "denied") {
        setMessage(
          "Notifications are blocked. Allow them in your browser settings to get wicket alerts.",
        );
        return;
      }
      const permission =
        Notification.permission === "granted"
          ? "granted"
          : await Notification.requestPermission();
      if (permission !== "granted") {
        setMessage("Notification permission is needed for wicket alerts.");
        return;
      }
      const keyResponse = await fetch("/api/push/key", {
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
      });
      if (!keyResponse.ok)
        throw Error("Could not load notification settings.");
      const keyBody = (await keyResponse.json()) as { publicKey?: unknown };
      if (typeof keyBody.publicKey !== "string" || !keyBody.publicKey)
        throw Error("Notification settings are unavailable.");
      const registration = await activeRegistration();
      const applicationServerKey = decodeBase64Url(keyBody.publicKey);
      let subscription = await registration.pushManager.getSubscription();
      if (
        subscription &&
        !sameApplicationKey(subscription, applicationServerKey)
      ) {
        await subscription.unsubscribe();
        subscription = null;
      }
      if (!subscription)
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey,
        });
      try {
        await saveSubscription(subscription, session.token);
      } catch (error) {
        await subscription.unsubscribe().catch(() => {});
        throw error;
      }
      setState("on");
      setMessage("Wicket alerts are on for this device.");
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not update wicket alerts. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  const signingOut = !session && state !== "unsupported";
  const pressed = !!session && state === "on";
  return (
    <div className="push-alerts">
      <button
        type="button"
        className="push-toggle"
        aria-pressed={pressed}
        disabled={state === "unsupported" || state === "loading" || busy}
        onClick={toggle}
      >
        <span>
          {pressed ? <BellRing size={15} /> : <Bell size={15} />}
          Wicket alerts
        </span>
        <span>
          {signingOut
            ? "Sign in"
            : state === "loading"
              ? "Checking…"
              : busy
                ? "Updating…"
                : state === "unsupported"
                  ? "Unavailable"
                  : pressed
                    ? "On"
                    : "Off"}
        </span>
      </button>
      {message && (
        <p className="push-message" role="status">
          {message}
        </p>
      )}
    </div>
  );
}
