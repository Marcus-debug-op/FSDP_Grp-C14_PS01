import { Fragment, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";
import { askChatbot } from "../../js/services/chatbotService.js";
import "../../css/chatbot.css";

// FSDP-127: help chatbot for signed-in students. A button in the bottom-right
// corner opens a small chat window. Answers come from the student's own data
// and a guide to the app. It only explains: it never books, cancels or pays.
const STARTERS = [
  "What classes can I book this week?",
  "When is my next class?",
  "Can I grade for my next belt yet?",
  "How many credits do I have left?",
];

// Friendly robot-head icon, so students recognise it as a chat assistant.
// Our own drawing (no image file): antenna, rounded head, side "ears",
// a dark face screen with two eyes and a smile.
function AssistantIcon({ size = 24 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <line x1="16" y1="4.5" x2="16" y2="8.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <circle cx="16" cy="3.6" r="2" fill="currentColor" />
      <rect x="2.5" y="14" width="3.5" height="8" rx="1.75" fill="currentColor" />
      <rect x="26" y="14" width="3.5" height="8" rx="1.75" fill="currentColor" />
      <rect x="5.5" y="8.5" width="21" height="19" rx="7" fill="currentColor" />
      <rect x="8.5" y="12" width="15" height="11" rx="4.5" className="helpchat-icon-face" />
      <circle cx="13" cy="16.6" r="1.7" fill="currentColor" />
      <circle cx="19" cy="16.6" r="1.7" fill="currentColor" />
      <path d="M13.6 19.8c1.4 1.2 3.4 1.2 4.8 0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

// Turns [label](/path) in a reply into in-app links. The server only lets
// through paths to our own pages, and this checks again.
function Reply({ text }) {
  const parts = [];
  const pattern = /\[([^\]]+)\]\((\/[a-z-]*)\)/g;
  let last = 0;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    parts.push(<Link key={match.index} to={match[2]}>{match[1]}</Link>);
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts.map((p, i) => <Fragment key={i}>{p}</Fragment>)}</>;
}

export default function HelpChat() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([]); // { role: "user" | "model", text }
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const listRef = useRef(null);
  const inputRef = useRef(null);

  // Keep the newest message in view.
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, busy, open]);

  useEffect(() => { if (open) inputRef.current?.focus(); }, [open]);

  // Signing out clears the conversation.
  useEffect(() => { if (!user) { setMessages([]); setOpen(false); } }, [user]);

  if (!user || user.role !== "student") return null;

  async function send(text) {
    const question = text.trim();
    if (!question || busy) return;
    setError("");
    setInput("");
    const history = messages;
    setMessages([...history, { role: "user", text: question }]);
    setBusy(true);
    try {
      const { reply } = await askChatbot(question, history);
      setMessages((m) => [...m, { role: "model", text: reply }]);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="helpchat">
      {open && (
        <section className="helpchat-panel" role="dialog" aria-label="Help chat">
          <header className="helpchat-head">
            <span className="helpchat-avatar"><AssistantIcon size={28} /></span>
            <div className="helpchat-title">
              <strong>Dojo assistant</strong>
              <span>Ask about your classes, credits, belt or the app</span>
            </div>
            <button type="button" className="helpchat-close" onClick={() => setOpen(false)} aria-label="Close help chat">×</button>
          </header>

          <div className="helpchat-list" ref={listRef} aria-live="polite">
            {messages.length === 0 && (
              <div className="helpchat-welcome">
                <p>Hi {user.fullName?.split(" ")[0] || "there"}! What can I help with?</p>
                <div className="helpchat-starters">
                  {STARTERS.map((s) => (
                    <button type="button" key={s} onClick={() => send(s)} disabled={busy}>{s}</button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m, i) => (
              <p key={i} className={`helpchat-msg helpchat-${m.role === "user" ? "user" : "bot"}`}>
                {m.role === "user" ? m.text : <Reply text={m.text} />}
              </p>
            ))}
            {busy && <p className="helpchat-msg helpchat-bot helpchat-typing">Thinking…</p>}
            {error && <p className="helpchat-error" role="alert">{error}</p>}
          </div>

          <form className="helpchat-form" onSubmit={(e) => { e.preventDefault(); send(input); }}>
            <input
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={500}
              placeholder="Type your question"
              aria-label="Your question"
            />
            <button type="submit" className="btn btn-primary btn-small" disabled={busy || !input.trim()}>Send</button>
          </form>
          <p className="helpchat-note">Answers are AI-generated and may be wrong. For anything important, check with your dojo.</p>
        </section>
      )}

      <button
        type="button"
        className="helpchat-toggle"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={open ? "Close help chat" : "Open help chat"}
      >
        {open ? <span className="helpchat-x" aria-hidden="true">×</span> : <AssistantIcon size={32} />}
        <span>{open ? "" : "Ask assistant"}</span>
      </button>
    </div>
  );
}
