import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  MessagesSquare,
  Mic,
  MicOff,
  Send,
  Sparkles,
} from "lucide-react";
import type { ChatMessage } from "../shared/chat";
import type { FanProps } from "./Predictions";
import "./conversation.css";

type VoiceResult = {
  isFinal: boolean;
  length: number;
  [index: number]: { transcript: string };
};
type VoiceEvent = Event & {
  resultIndex: number;
  results: { length: number; [index: number]: VoiceResult };
};
type VoiceErrorEvent = Event & { error: string };
type VoiceRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: VoiceEvent) => void) | null;
  onerror: ((event: VoiceErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};
type VoiceRecognitionConstructor = new () => VoiceRecognition;

function speechRecognition() {
  const scope = window as unknown as {
    SpeechRecognition?: VoiceRecognitionConstructor;
    webkitSpeechRecognition?: VoiceRecognitionConstructor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
}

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
  const busyRef = useRef(false);
  const recognition = useRef<VoiceRecognition | null>(null);
  const finalSubmitted = useRef(false);
  const heardTranscript = useRef("");
  const [listening, setListening] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState("");
  useEffect(() => {
    if (list.current && follow.current)
      list.current.scrollTop = list.current.scrollHeight;
  }, [messages]);
  useEffect(
    () => () => {
      const active = recognition.current;
      recognition.current = null;
      if (!active) return;
      active.onstart = null;
      active.onresult = null;
      active.onerror = null;
      active.onend = null;
      try {
        active.abort();
      } catch {
        /* The browser may already have stopped listening. */
      }
    },
    [],
  );
  function releaseRecognition(mode: "stop" | "abort") {
    const active = recognition.current;
    recognition.current = null;
    if (!active) return;
    active.onstart = null;
    active.onresult = null;
    active.onerror = null;
    active.onend = null;
    try {
      if (mode === "abort") active.abort();
      else active.stop();
    } catch {
      /* Ignore browsers that throw when already stopped. */
    }
  }
  async function submitText(
    raw: string,
    options: { voice?: boolean } = {},
  ): Promise<void> {
    const text = raw.trim();
    if (!session) {
      signIn();
      return;
    }
    if (!connected || busyRef.current || !text) return;
    busyRef.current = true;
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
          body: JSON.stringify(chat ? { text } : { question: text }),
          signal: AbortSignal.timeout(12000),
        },
      );
      const result = await response.json();
      if (!response.ok) {
        setError(
          (options.voice ? "Voice question failed. " : "") +
            (result.error || "Please try again."),
        );
        return;
      }
      if (!chat)
        setAnswer({
          question: text,
          answer: result.answer,
          seq: response.headers.get("X-Answer-Seq"),
        });
      else {
        follow.current = true;
        if (list.current) list.current.scrollTop = list.current.scrollHeight;
      }
      setDraft("");
    } catch {
      setError(
        options.voice
          ? "Voice question could not be sent. Check your connection."
          : "No confirmation received. Check your connection.",
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  function send(e: FormEvent) {
    e.preventDefault();
    if (listening) stopVoice();
    void submitText(draft);
  }
  function stopVoice() {
    const heard = heardTranscript.current.trim();
    releaseRecognition("stop");
    setListening(false);
    setVoiceStatus(
      heard
        ? "Voice input stopped. Review your question or tap Ask."
        : "Voice input stopped.",
    );
  }
  function startVoice() {
    const Recognition = speechRecognition();
    if (!Recognition) {
      setVoiceStatus(
        "Voice input is not supported in this browser. Please type your question instead.",
      );
      return;
    }
    if (!session) {
      signIn();
      return;
    }
    if (!connected) {
      setVoiceStatus(
        "Voice input needs a connection. Reconnect and try again, or type your question.",
      );
      return;
    }
    if (busyRef.current) {
      setVoiceStatus("Please wait for the current answer.");
      return;
    }
    releaseRecognition("abort");
    let active: VoiceRecognition;
    try {
      active = new Recognition();
    } catch {
      setVoiceStatus(
        "Voice input could not start. Please type your question instead.",
      );
      return;
    }
    active.lang = navigator.language || "en-IN";
    active.continuous = false;
    active.interimResults = true;
    active.maxAlternatives = 1;
    finalSubmitted.current = false;
    heardTranscript.current = "";
    recognition.current = active;
    active.onstart = () => {
      if (recognition.current === active)
        setVoiceStatus("Listening now. Speak your question.");
    };
    active.onresult = (event) => {
      if (recognition.current !== active) return;
      let interim = "";
      let final = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (!result) continue;
        const transcript = result[0]?.transcript ?? "";
        if (result.isFinal) final += transcript;
        else interim += transcript;
      }
      const heardInterim = interim.trim();
      const heardFinal = final.trim();
      if (heardInterim) {
        heardTranscript.current = heardInterim;
        setDraft(heardInterim);
        setVoiceStatus("Listening… " + heardInterim);
      }
      if (!heardFinal || finalSubmitted.current) return;
      finalSubmitted.current = true;
      heardTranscript.current = heardFinal;
      setDraft(heardFinal);
      setVoiceStatus("Heard: " + heardFinal);
      setListening(false);
      releaseRecognition("stop");
      void submitText(heardFinal, { voice: true });
    };
    active.onerror = (event) => {
      if (recognition.current !== active) return;
      const problem = event.error || "";
      releaseRecognition("abort");
      setListening(false);
      setVoiceStatus(
        problem === "not-allowed" || problem === "service-not-allowed"
          ? "Microphone permission was blocked. Allow microphone access in your browser or type your question."
          : problem === "no-speech"
            ? "No speech was heard. Tap the microphone and try again."
            : problem === "audio-capture"
              ? "No microphone was found. Check your device or type your question."
              : problem === "network"
                ? "Voice input needs a network connection. Check your connection or type your question."
                : problem === "aborted"
                  ? "Voice input stopped."
                  : "Voice input could not understand that. Please try again or type your question.",
      );
    };
    active.onend = () => {
      if (recognition.current !== active) return;
      recognition.current = null;
      setListening(false);
      if (finalSubmitted.current) return;
      const heard = heardTranscript.current.trim();
      setVoiceStatus(
        heard
          ? "Voice input ended. Review your question or tap Ask."
          : "No speech was recognised. Tap the microphone and try again.",
      );
    };
    setVoiceStatus("Starting microphone…");
    setListening(true);
    try {
      active.start();
    } catch {
      releaseRecognition("abort");
      setListening(false);
      setVoiceStatus(
        "Voice input could not start. Please type your question instead.",
      );
    }
  }
  function toggleVoice() {
    if (listening) stopVoice();
    else startVoice();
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
                  if (listening) stopVoice();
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
          {!chat && (
            <button
              type="button"
              className="voice"
              aria-label="Voice input"
              aria-pressed={listening}
              title={listening ? "Stop voice input" : "Ask by voice"}
              disabled={busy}
              onClick={toggleVoice}
            >
              {listening ? <MicOff size={16} /> : <Mic size={16} />}
            </button>
          )}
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
      {!chat && voiceStatus && (
        <p className="voice-status" role="status" aria-live="polite">
          {voiceStatus}
        </p>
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
