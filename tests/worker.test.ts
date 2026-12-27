import { it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

type Listener = (event: Record<string, unknown>) => void;

function loadWorker() {
  const listeners = new Map<string, Listener>();
  const source = readFileSync(
    new URL("../client/worker.js", import.meta.url),
    "utf8",
  )
    .replace("__REVISION__", "test")
    .replace("__FILES__", JSON.stringify(["/index.html"]));
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const openWindow = vi.fn(async () => null);
  const sandbox: Record<string, unknown> = {
    URL,
    console,
    location: { origin: "https://app.test" },
    registration: {
      showNotification: vi.fn(async (title: string, options: object) => {
        shown.push({ title, options: options as Record<string, unknown> });
      }),
    },
    addEventListener: (type: string, listener: Listener) =>
      listeners.set(type, listener),
    clients: {
      matchAll: vi.fn(async () => []),
      openWindow,
    },
  };
  sandbox.self = sandbox;
  runInNewContext(source, sandbox);
  return { listeners, shown, openWindow, sandbox };
}

async function dispatch(listener: Listener | undefined, event: object) {
  const waits: Promise<unknown>[] = [];
  listener?.({
    ...event,
    waitUntil: (promise: Promise<unknown>) => waits.push(promise),
  });
  await Promise.all(waits);
}

it("shows push payloads and falls back for plain text or missing fields", async () => {
  const { listeners, shown } = loadWorker();
  await dispatch(listeners.get("push"), {
    data: {
      json: () => ({
        title: "Wicket! Asha b Rao",
        body: "India 10/1 after 2.0 overs",
        url: "/",
        tag: "wicket-2-9",
        seq: 9,
        gameNo: 2,
      }),
    },
  });
  await dispatch(listeners.get("push"), {
    data: {
      json: () => {
        throw Error("not JSON");
      },
      text: () => "Plain update",
    },
  });
  await dispatch(listeners.get("push"), { data: null });
  expect(shown[0]).toEqual({
    title: "Wicket! Asha b Rao",
    options: {
      body: "India 10/1 after 2.0 overs",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      tag: "wicket-2-9",
      data: { url: "/", seq: 9, gameNo: 2 },
    },
  });
  expect(shown[1].title).toBe("Krikbuzz Live");
  expect(shown[1].options.body).toBe("Plain update");
  expect(shown[2]).toMatchObject({
    title: "Krikbuzz Live",
    options: { body: "", data: { url: "/" } },
  });
});

it("focuses an existing app window without reloading and sanitizes targets", async () => {
  const { listeners, openWindow, sandbox } = loadWorker();
  const close = vi.fn();
  const focus = vi.fn(async () => {});
  const navigate = vi.fn(async () => {});
  const clients = sandbox.clients as {
    matchAll: ReturnType<typeof vi.fn>;
  };
  clients.matchAll.mockResolvedValue([
    { url: "https://app.test/", focus, navigate },
  ]);
  await dispatch(listeners.get("notificationclick"), {
    notification: { close, data: { url: "/" } },
  });
  expect(close).toHaveBeenCalledOnce();
  expect(focus).toHaveBeenCalledOnce();
  expect(navigate).not.toHaveBeenCalled();
  expect(openWindow).not.toHaveBeenCalled();

  clients.matchAll.mockResolvedValue([]);
  await dispatch(listeners.get("notificationclick"), {
    notification: {
      close,
      data: { url: "https://evil.test/phish?x=1" },
    },
  });
  expect(openWindow).toHaveBeenLastCalledWith("/");

  clients.matchAll.mockResolvedValue([
    { url: "https://evil.test/", focus, navigate },
  ]);
  await dispatch(listeners.get("notificationclick"), {
    notification: { close, data: { url: "/?delivery=4" } },
  });
  expect(openWindow).toHaveBeenLastCalledWith("/?delivery=4");

  clients.matchAll.mockResolvedValue([
    { url: "https://app.test/other", focus, navigate },
  ]);
  await dispatch(listeners.get("notificationclick"), {
    notification: { close, data: { url: "/?delivery=4" } },
  });
  expect(navigate).toHaveBeenCalledWith("/?delivery=4");
});
