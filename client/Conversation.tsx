import { useEffect, useRef, useState, type FormEvent } from "react";
import { MessagesSquare, Send, Sparkles } from "lucide-react";
import type { ChatMessage } from "../shared/chat";
import type { FanProps } from "./Predictions";
import "./conversation.css";

export function Conversation({
  chat,
  matchId,
  messages,
  session,
  connected,
  signIn,
}: FanProps & { chat: boolean; matchId: string; messages: ChatMessage[] }) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [answer, setAnswer] = useState<{
    question: string;
    answer: string;
    seq: string | null;
  }>();
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    if (list.current && follow.current)
      list.current.scrollTop = list.current.scrollHeight;
  }, [messages]);
  async function send(e: FormEvent) {
    e.preventDefault();
    if (!session) {
      signIn();
      return;
    }
    if (!connected || busy || !draft.trim()) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        "/api/matches/" + matchId + (chat ? "/chat" : "/ask"),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + session.token,
          },
          body: JSON.stringify(chat ? { text: draft } : { question: draft }),
          signal: AbortSignal.timeout(12000),
        },
      );
      const result = await response.json();
      if (!response.ok) {
        setError(result.error || "Please try again.");
        return;
      }
      if (!chat)
        setAnswer({
          question: draft,
          answer: result.answer,
          seq: response.headers.get("X-Answer-Seq"),
        });
      else {
        follow.current = true;
        if (list.current) list.current.scrollTop = list.current.scrollHeight;
      }
      setDraft("");
    } catch {
      setError("No confirmation received. Check your connection.");
    } finally {
      setBusy(false);
    }
  }
  const suggestions = [
    "Who is the top scorer?",
    "What is the run rate?",
    "How many sixes?",
    "What happened on the last ball?",
  ];
  return (
    <section className="conversation">
      <h2>
        {chat ? <MessagesSquare size={18} /> : <Sparkles size={18} />}
        {chat ? "Fan chat" : "Ask the match"}
      </h2>
      <p>
        {chat
          ? "Public match room · 5 messages per 10 seconds"
          : "Answers use recorded deliveries from this game."}
      </p>
      {chat ? (
        <div
          className="room"
          role="log"
          tabIndex={0}
          aria-label="Match messages"
          ref={list}
          onScroll={(e) => {
            const el = e.currentTarget;
            follow.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 35;
          }}
        >
          {messages.length === 0 ? (
            <p>No messages yet. Start the conversation.</p>
          ) : (
            messages.map((m) => (
              <article key={m.id}>
                <b>{m.name}</b>
                <time dateTime={m.createdAt}>
                  {new Date(m.createdAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </time>
                <div>{m.text}</div>
              </article>
            ))
          )}
        </div>
      ) : (
        <>
          <div className="questions">
            {suggestions.map((q) => (
              <button
                key={q}
                disabled={busy}
                onClick={() => {
                  if (!session) return signIn();
                  setDraft(q);
                  input.current?.focus();
                }}
              >
                {q}
              </button>
            ))}
          </div>
          {answer && (
            <div className="answer" role="status">
              <b>{answer.question}</b>
              <div>{answer.answer}</div>
              <p>Through delivery #{answer.seq}</p>
            </div>
          )}
        </>
      )}
      {session ? (
        <form onSubmit={send}>
          <input
            ref={input}
            required
            maxLength={chat ? 400 : 280}
            readOnly={busy}
            value={draft}
            aria-label={chat ? "Message" : "Question"}
            placeholder={chat ? "Cheer for your team…" : "Ask about the match…"}
            onChange={(e) => setDraft(e.target.value)}
          />
          <button type="submit" disabled={busy || !draft.trim() || !connected}>
            {busy ? "Wait…" : chat ? "Send" : "Ask"}
            <Send size={15} />
          </button>
        </form>
      ) : (
        <button className="join" onClick={signIn}>
          {chat ? "Sign in to chat" : "Sign in to ask"}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      <p className="privacy">
        {chat
          ? "Messages are checked before posting."
          : "Stats are calculated from the scorebook."}{" "}
        {chat ? "Messages" : "Questions"} may be sent to Groq. Avoid personal
        information.
      </p>
    </section>
  );
}
