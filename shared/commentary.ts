import type { Delivery } from "./cricket.js";
export function descriptions(b: Delivery) {
  const { batter: a, bowler: p } = b;
  if (b.wicket)
    return [
      p + " bowls " + a + "!",
      a + " is out, bowled by " + p + ".",
      "Wicket! " + p + " bowls " + a + ".",
    ];
  if (b.extra === "wide")
    return [
      "Wide from " + p + ". One extra.",
      "One wide from " + p + ".",
      p + " sends down a wide.",
    ];
  if (b.extra === "no-ball")
    return [
      "No-ball from " + p + ". Free hit to follow.",
      p + " delivers a no-ball.",
      "Free hit coming up after a no-ball from " + p + ".",
    ];
  if (b.batRuns === 0)
    return [
      "No run for " + a + ".",
      p + " keeps " + a + " scoreless on this ball.",
      "Dot ball from " + p + ".",
    ];
  const word = ["", "one", "two", "three", "four", "", "six"][b.batRuns];
  return [
    a + " scores " + word + ".",
    a + " takes " + word + " off " + p + ".",
    b.batRuns >= 4
      ? word.toUpperCase() + "! " + a + " adds " + word + "."
      : a + " adds " + word + " to the total.",
  ];
}
