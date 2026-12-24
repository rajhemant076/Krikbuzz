import { expect, it } from "vitest";
import { groq, moderate } from "../server/ai.js";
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
