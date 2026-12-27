// Loaded only in the isolated Playwright child process. No real credentials or calls.
globalThis.fetch = async (url, init) => {
  if (url !== "https://api.groq.com/openai/v1/chat/completions")
    throw Error("Unexpected remote call");
  const { messages } = JSON.parse(init.body);
  const data = JSON.parse(messages[1].content);
  let result;
  if (data.kind === "innings") {
    const options = [
      ["batting", "{batter} top-scored with {batterRuns} runs."],
      ["over", "The over {over} brought {overRuns} runs."],
      [
        "boundaries",
        "{fours} fours and {sixes} sixes contributed {boundaryRuns} runs.",
      ],
      ["extras", "The bowlers gave away {extras} extras."],
      ["dots", "There were {dots} dot balls in this innings."],
      ["wicket", "{bowler} bowled {dismissed} in over {dismissalOver}."],
    ];
    result = {
      summary: "{team} {result} after making {score} in {overs} overs.",
      highlights: options
        .filter(([category]) => data.categories[category]?.available)
        .slice(0, 3)
        .map(([, text]) => text),
    };
  } else if (data.kind === "delivery") {
    const line = data.wicket
      ? "{bowler} strikes with a wicket as {batter} departs."
      : data.extra === "wide"
        ? "{bowler} sends down a wide to {batter}."
        : data.extra === "no-ball"
          ? "{bowler} oversteps with a no-ball to {batter}."
          : data.batRuns === 4
            ? "{batter} finds the boundary off {bowler}."
            : data.batRuns === 6
              ? "{batter} launches a maximum off {bowler}."
              : data.legal && data.runs === 0
                ? "{bowler} keeps {batter} quiet with a dot ball."
                : "{batter} finds a gap off {bowler}, with {nonStriker} at the other end.";
    result = { line };
  } else if (data.question) {
    result = { intent: "score" };
  } else {
    result = { decision: data.text === "Unsafe fixture" ? "block" : "allow" };
  }
  return Response.json({
    choices: [{ message: { content: JSON.stringify(result) } }],
  });
};
