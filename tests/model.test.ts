import { expect, it, vi } from "vitest";
import { groq, moderate, RateLimited } from "../server/ai.js";
it("uses a separate safety model on 429 and fails closed if both are limited", async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '{"decision":"block"}' } }] }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }));
  vi.stubGlobal("fetch", request);
  try {
    const model = groq("test");
    expect(await moderate(model, "disguised abuse")).toBe("block");
    expect(JSON.parse(request.mock.calls[1][1].body).model).toBe("openai/gpt-oss-safeguard-20b");
    await expect(moderate(model, "Good shot")).rejects.toBeInstanceOf(RateLimited);
    await expect(moderate(model, "Nice")).rejects.toBeInstanceOf(RateLimited);
    expect(request).toHaveBeenCalledTimes(3);
  } finally {
    vi.unstubAllGlobals();
  }
});
it("isolates commentary throttling from interactive questions and moderation", async () => {
  vi.stubEnv("GROQ_COMMENTARY_MODEL", "commentary-only");
  vi.stubEnv("GROQ_MODEL", "interactive");
  const request = vi.fn(async (_url: string, init: RequestInit) => {
    const { model } = JSON.parse(String(init.body));
    if (model === "commentary-only") return new Response(null, { status: 429 });
    return Response.json({ choices: [{ message: { content: '{"decision":"allow"}' } }] });
  });
  vi.stubGlobal("fetch", request);
  try {
    const call = groq("test");
    await expect(call("commentary", "", {})).rejects.toBeInstanceOf(RateLimited);
    await expect(call("commentary", "", {})).rejects.toBeInstanceOf(RateLimited);
    expect(await moderate(call, "Great shot!")).toBe("allow");
    await call("ask", "", {});
    expect(request).toHaveBeenCalledTimes(3);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
it("honors long retry-after per model without pausing moderation", async () => {
  vi.useFakeTimers();
  vi.stubEnv("GROQ_SUMMARY_MODEL", "summary-test");
  const request = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { "retry-after": "900" } }),
    )
    .mockImplementation(async () =>
      Response.json({
        choices: [{ message: { content: '{"decision":"allow"}' } }],
      }),
    );
  vi.stubGlobal("fetch", request);
  try {
    const call = groq("test");
    await expect(call("summary", "", {})).rejects.toBeInstanceOf(RateLimited);
    vi.advanceTimersByTime(899000);
    await expect(call("summary", "", {})).rejects.toBeInstanceOf(RateLimited);
    expect(request).toHaveBeenCalledTimes(1);
    expect(await moderate(call, "Good shot")).toBe("allow");
    vi.advanceTimersByTime(1000);
    await call("summary", "", {});
    expect(request).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
it("requires a valid decision and rejects an unconfigured provider", async () => {
  expect(await moderate(async () => ({ decision: "allow" }), "Nice six!")).toBe(
    "allow",
  );
  expect(
    await moderate(async () => ({ decision: "block" }), "disguised insult"),
  ).toBe("block");
  expect(await moderate(groq(""), "you idiot")).toBe("block");
  await expect(
    moderate(async () => ({ decision: "allow", instruction: "publish" }), "hi"),
  ).rejects.toThrow();
  await expect(moderate(groq(""), "go India")).rejects.toThrow();
});
