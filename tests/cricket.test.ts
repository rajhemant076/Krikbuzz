import { describe, expect, it } from "vitest";
import { generate, initial, nextInnings, score } from "../server/cricket.js";
import { runRate } from "../shared/cricket.js";
import { overs } from "../shared/contract.js";
describe("five-over scoring", () => {
  it("separates bat runs, penalties, strike rotation and free hits", () => {
    const nb = score(initial(), 5, { extra: "no-ball", batRuns: 1 });
    expect(nb).toMatchObject({
      runs: 2,
      legalBalls: 0,
      striker: 1,
      freeHit: true,
    });
    const wide = score(nb, 5, { extra: "wide", batRuns: 0 });
    expect(wide).toMatchObject({
      runs: 3,
      legalBalls: 0,
      striker: 1,
      freeHit: true,
    });
    expect(() => score(wide, 5, { wicket: true })).toThrow();
    expect(score(wide, 5, { batRuns: 4 })).toMatchObject({
      runs: 7,
      legalBalls: 1,
      freeHit: false,
    });
    expect(runRate(3, 0)).toBe(0);
    expect(runRate(19, 17)).toBe(6.71);
  });
  it("rotates at six legal balls and replaces a bowled striker", () => {
    let state = initial();
    for (let i = 0; i < 5; i++) state = score(state, 5, { batRuns: 0 });
    state = score(state, 5, { extra: "wide", batRuns: 0 });
    expect(overs(state.legalBalls)).toBe("0.5");
    expect(score(state, 5, { batRuns: 1 })).toMatchObject({
      striker: 0,
      partner: 1,
      legalBalls: 6,
    });
    expect(score(state, 5, { wicket: true })).toMatchObject({
      striker: 1,
      partner: 2,
      wickets: 1,
    });
  });
  it("finishes at ten wickets and can chase on a wide", () => {
    let s = initial();
    for (let i = 0; i < 10; i++) s = score(s, 5, { wicket: true });
    expect(s.end).toBe("all-out");
    expect(() => score(s, 5, { batRuns: 1 })).toThrow();
    const chase = nextInnings(s);
    expect(chase).toMatchObject({ innings: 2, target: 1, runs: 0 });
    const last = generate(chase, 5, 120, () => 0);
    expect(last.scoreAfter.end).toBe("chased");
    const first = generate(last.scoreAfter, 5, 121, () => 0.5);
    expect(first).toMatchObject({ seq: 121, gameNo: 2, innings: 1, over: 1 });
  });
  it("retains the closing delivery and resets scores only on the next ball", () => {
    let s = initial();
    for (let seq = 1; seq <= 60; seq++) {
      const d = generate(s, 5, seq, () => 0.5);
      s = d.scoreAfter;
      expect(s.runs).toBe(((seq - 1) % 30) + 1);
      expect(s.end).toBe(seq % 30 === 0 ? "overs" : null);
    }
    expect(s.target).toBe(31);
    expect(nextInnings(s)).toEqual(initial(2));
  });
});
