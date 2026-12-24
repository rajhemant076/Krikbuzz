// Loaded only in the isolated Playwright child process. No real credentials or calls.
globalThis.fetch = async (url, init) => {
  if (url !== "https://api.groq.com/openai/v1/chat/completions")
    throw Error("Unexpected remote call");
  const { messages } = JSON.parse(init.body);
  const data = JSON.parse(messages[1].content);
  const result = data.headlines
    ? { headline: 1, picks: [1, 2, 0] }
    : data.clauses
      ? { lines: [data.clauses[1]] }
      : data.question
        ? { intent: "score" }
        : { decision: data.text === "Unsafe fixture" ? "block" : "allow" };
  return Response.json({
    choices: [{ message: { content: JSON.stringify(result) } }],
  });
};
