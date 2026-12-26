import { it, expect, vi } from "vitest";
import { stream } from "../client/stream.js";
import fixture from "./fixtures.json";
import { generate, initial } from "../server/cricket.js";

it.each([false, true])(
  "recovers without double counting and reconnects silent sockets (delayed previous ball %s)",
  async (delayed) => {
    vi.useFakeTimers();
    const one = generate(initial(), 5, 1, () => 0.5);
    const two = generate(one.scoreAfter, 5, 2, () => 0.9);
    const three = generate(two.scoreAfter, 5, 3, () => 0.3);
    const receive = vi.fn();
    const closed = vi.fn();
    class Socket {
      onopen = () => {};
      onmessage: (event: { data: string }) => void = () => {};
      close = closed;
      constructor() {
        receive.mockImplementation((b) =>
          this.onmessage({ data: JSON.stringify(b) }),
        );
        queueMicrotask(() => this.onopen());
      }
    }
    vi.stubGlobal("window", {
      setTimeout,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("location", new URL("https://test.invalid/"));
    vi.stubGlobal("WebSocket", Socket);
    const reads = vi
      .fn()
      .mockResolvedValueOnce(Response.json([fixture.match]))
      .mockResolvedValueOnce(Response.json({ balls: [] }))
      .mockImplementationOnce(async () => {
        if (!delayed) await new Promise((resolve) => setTimeout(resolve, 550));
        return Response.json({ balls: delayed ? [] : [two, three] });
      })
      .mockResolvedValueOnce(Response.json({ balls: [] }))
      .mockResolvedValueOnce(Response.json({ balls: delayed ? [three] : [] }))
      .mockResolvedValueOnce(Response.json({ balls: [] }));
    vi.stubGlobal("fetch", reads);
    const seen: number[] = [];
    const stop = stream(
      (s) => seen.push(s.match.lastSeq),
      vi.fn(),
      vi.fn(),
      vi.fn(),
      vi.fn(),
      vi.fn(),
    );
    try {
      await vi.advanceTimersByTimeAsync(0);
      receive(one);
      if (delayed) {
        // Arrives 1.5 s behind the two-second simulator cadence.
        await vi.advanceTimersByTimeAsync(3500);
        receive({ ...two, createdAtMs: one.createdAtMs + 2000 });
      }
      await vi.advanceTimersByTimeAsync(delayed ? 650 : 2150);
      expect(reads).toHaveBeenCalledTimes(delayed ? 4 : 2);
      await vi.advanceTimersByTimeAsync(200);
      if (!delayed) {
        // A 550 ms fallback used to miss the 3,000 ms deadline. With
        // 100 ms first-frame transit, the new deadline is still met.
        expect(seen).toEqual([0, 1]);
        await vi.advanceTimersByTimeAsync(500);
      }
      expect(reads.mock.calls.at(-1)?.[0]).toBe(
        "/api/matches/demo/balls?since=" + (delayed ? 2 : 1),
      );
      expect(seen).toEqual([0, 1, 2, 3]);
      receive(two);
      receive(three);
      expect(seen).toEqual([0, 1, 2, 3]);
      await vi.advanceTimersByTimeAsync(10000);
      expect(closed).toHaveBeenCalledTimes(1);
    } finally {
      stop();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  },
);
