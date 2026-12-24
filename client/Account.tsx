import { useEffect, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import "./account.css";
export type Session = {
  token: string;
  user: { id: string; name: string; role: "fan" | "admin" };
};
export function Account({
  session,
  setSession,
  trigger,
}: {
  session?: Session;
  setSession: (s?: Session) => void;
  trigger: React.Ref<HTMLButtonElement>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [signup, setSignup] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!session) return;
    const timeout = setTimeout(() => {
      setSession(undefined);
      dialog.current?.close();
    }, 3600000);
    return () => clearTimeout(timeout);
  }, [session]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(
        signup ? "/api/auth/signup" : "/api/auth/login",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            Object.fromEntries(new FormData(e.currentTarget)),
          ),
        },
      );
      const data = await response.json();
      if (!response.ok) {
        setMessage(data.error);
        return;
      }
      setSession(data);
      dialog.current?.close();
    } catch {
      setMessage("Could not reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        className="account"
        aria-haspopup="dialog"
        ref={trigger}
        onClick={() => {
          setSignup(false);
          setMessage("");
          dialog.current?.showModal();
        }}
      >
        {session ? session.user.name : "Sign in"}
      </button>
      <dialog
        ref={dialog}
        className="auth"
        aria-labelledby="account-title"
        onClose={() => dialog.current?.querySelector("form")?.reset()}
      >
        <button
          className="close"
          aria-label="Close"
          onClick={() => dialog.current?.close()}
        >
          <X size={20} />
        </button>
        <h2 id="account-title">
          {session ? "Your account" : signup ? "Create account" : "Sign in"}
        </h2>
        {session ? (
          <>
            <p>
              {session.user.name} · {session.user.role}
            </p>
            {session.user.role === "admin" && (
              <button
                className="primary"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const r = await fetch("/api/matches/demo/simulate", {
                      method: "POST",
                      headers: { Authorization: "Bearer " + session.token },
                    });
                    setMessage(
                      r.ok
                        ? "Simulator running."
                        : "Could not start the simulator.",
                    );
                  } catch {
                    setMessage("Network unavailable.");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Start or resume demo
              </button>
            )}
            <button
              className="primary"
              onClick={() => {
                setSession(undefined);
                dialog.current?.close();
              }}
            >
              Sign out
            </button>
          </>
        ) : (
          <form key={String(signup)} onSubmit={submit}>
            {signup && (
              <label>
                Name
                <input
                  name="name"
                  required
                  maxLength={80}
                  autoComplete="name"
                />
              </label>
            )}
            <label>
              Email
              <input type="email" name="email" required autoComplete="email" />
            </label>
            <label>
              Password
              <input
                type="password"
                name="password"
                required
                minLength={signup ? 8 : 1}
                aria-describedby={signup ? "password-help" : undefined}
                maxLength={128}
                autoComplete={signup ? "new-password" : "current-password"}
              />
            </label>
            {signup && <p id="password-help">Use at least 8 characters.</p>}
            <button className="primary" disabled={busy}>
              {busy ? "Please wait…" : signup ? "Create account" : "Sign in"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setSignup(!signup);
                setMessage("");
                requestAnimationFrame(() =>
                  dialog.current?.querySelector("input")?.focus(),
                );
              }}
            >
              {signup ? "Already registered? Sign in" : "Create account"}
            </button>
          </form>
        )}
        {message && <p role="alert">{message}</p>}
      </dialog>
    </>
  );
}
