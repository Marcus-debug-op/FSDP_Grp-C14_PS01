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

// Tomo, the dojo assistant mascot ("tomo" means friend in Japanese): a small aikidoka in a white gi and black belt,
// inside an ensō (the brush circle also used on the sign-in page).
// Our own drawing, kept in the code so no image file is needed.
const INK = "#26231f";
function AssistantIcon({ size = 24 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <path d="M24.9 4.6 A14 14 0 1 0 29.9 18.4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity="0.85" />
      <path d="M29.9 18.4 A14 14 0 0 0 27.6 8.2" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
      <g transform="translate(16 16.6) scale(1.2) translate(-16 -16.6)">
        <path d="M10.8 11.4C10.8 8.9 12.9 7.6 16 7.6S21.2 8.9 21.2 11.4C21.2 14.6 19 16.6 16 16.6S10.8 14.6 10.8 11.4Z" fill="currentColor" />
        <path d="M10.7 11.2C11.9 9.3 13.6 8.6 16 8.6S20.1 9.3 21.3 11.2C21.4 8.2 19.2 6.2 16 6.2S10.6 8.2 10.7 11.2Z" fill={INK} />
        <circle cx="13.9" cy="12.2" r="1" fill={INK} />
        <circle cx="18.1" cy="12.2" r="1" fill={INK} />
        <path d="M14.4 14.2C15.3 15 16.7 15 17.6 14.2" fill="none" stroke={INK} strokeWidth="0.95" strokeLinecap="round" />
        <circle cx="12.6" cy="13.7" r="0.75" fill="#e8a49a" />
        <circle cx="19.4" cy="13.7" r="0.75" fill="#e8a49a" />
        <path d="M9.2 25.6C9.3 20.2 11.8 17.6 16 17.6S22.7 20.2 22.8 25.6Z" fill="currentColor" />
        <path d="M13.1 17.9L16 22.6L18.9 17.9" fill="none" stroke="#bdb5aa" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="9.4" y="22.6" width="13.2" height="1.7" fill={INK} />
        <path d="M15.3 24.1L14.5 25.8M16.7 24.1L17.6 25.7" stroke={INK} strokeWidth="1.1" strokeLinecap="round" />
      </g>
    </svg>
  );
}

// Turns [label](/path) into in-app links (the server only lets through
// paths to our own pages, and this checks again) and **text** into bold.
function inline(text, keyBase) {
  const parts = [];
  const pattern = /\[([^\]]+)\]\((\/[a-z-]*)\)|\*\*([^*]+)\*\*/g;
  let last = 0;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    const key = `${keyBase}-${match.index}`;
    parts.push(match[1] ? <Link key={key} to={match[2]}>{match[1]}</Link> : <strong key={key}>{match[3]}</strong>);
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

// A reply as paragraphs and bullet lists ("• ", "- " or "* " lines).
function Reply({ text }) {
  const blocks = [];
  let list = null;
  text.split("\n").forEach((raw, i) => {
    const line = raw.trim();
    const bullet = line.match(/^(?:[•*-]|\d+[.)])\s+(.*)$/);
    if (bullet) {
      if (!list) { list = []; blocks.push({ list }); }
      list.push(bullet[1]);
      return;
    }
    list = null;
    if (line) blocks.push({ text: line.replace(/^#+\s*/, ""), i });
  });
  return (
    <>
      {blocks.map((b, i) => (b.list
        ? <ul key={i} className="helpchat-list-items">{b.list.map((item, j) => <li key={j}>{inline(item, `${i}-${j}`)}</li>)}</ul>
        : <span key={i} className="helpchat-line">{inline(b.text, i)}</span>))}
    </>
  );
}

// The conversation is kept in sessionStorage, so it survives a page refresh
// or coming back from Stripe, but disappears when the student signs out or
// closes the tab (good for shared computers).
const STORAGE_PREFIX = "shinjukai_helpchat_";
const MAX_SAVED = 40;

function loadChat(userId) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_PREFIX + userId) || "null");
    return saved && Array.isArray(saved.messages) ? saved : null;
  } catch {
    return null;
  }
}

function saveChat(userId, messages, view, full) {
  try {
    sessionStorage.setItem(STORAGE_PREFIX + userId, JSON.stringify({ messages: messages.slice(-MAX_SAVED), view, full }));
  } catch { /* storage full or blocked: the chat still works, it just isn't remembered */ }
}

function clearSavedChats() {
  try {
    Object.keys(sessionStorage).filter((k) => k.startsWith(STORAGE_PREFIX)).forEach((k) => sessionStorage.removeItem(k));
  } catch { /* nothing to clear */ }
}

// Small window-control icons for the chat header.
const MinimiseIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5h10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
);
const MaximiseIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="3" width="10" height="10" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
);
const RestoreIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2.5" y="5.5" width="8" height="8" rx="1.3" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <path d="M5.5 5.5V3.8c0-.7.6-1.3 1.3-1.3h5.4c.7 0 1.3.6 1.3 1.3v5.4c0 .7-.6 1.3-1.3 1.3h-1.7" fill="none" stroke="currentColor" strokeWidth="1.5" />
  </svg>
);
const CloseIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
);

export default function HelpChat() {
  const { user, loading } = useAuth();
  // closed: only the "Ask Tomo" button. open: the chat window.
  // minimised: a small "Tomo" bar that keeps the conversation and reopens it.
  const [view, setView] = useState("closed");
  const [full, setFull] = useState(false); // full-screen chat
  // { role: "user" | "model", text, suggestions?: [follow-up questions] }
  const [messages, setMessages] = useState([]);
  const [restoredFor, setRestoredFor] = useState(null); // which student's saved chat is loaded
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const open = view === "open";
  const fullScreen = open && full;

  // Keep the newest message in view.
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, busy, open, full]);

  useEffect(() => { if (open) inputRef.current?.focus(); }, [open, full]);

  // Full screen: stop the page behind from scrolling, and Esc goes back to the small window.
  useEffect(() => {
    if (!fullScreen) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e) => { if (e.key === "Escape") setFull(false); };
    window.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = previous; window.removeEventListener("keydown", onKey); };
  }, [fullScreen]);

  // When a student is signed in, bring back their conversation from this tab.
  useEffect(() => {
    if (!user || user.role !== "student" || restoredFor === user.id) return;
    const saved = loadChat(user.id);
    setMessages(saved?.messages || []);
    setView(["open", "minimised"].includes(saved?.view) ? saved.view : saved?.open ? "open" : "closed");
    setFull(Boolean(saved?.full));
    setRestoredFor(user.id);
  }, [user, restoredFor]);

  // Save after every change (only once the saved chat has been loaded).
  useEffect(() => {
    if (user && restoredFor === user.id) saveChat(user.id, messages, view, full);
  }, [user, restoredFor, messages, view, full]);

  // Signing out (or the session expiring) clears the conversation.
  useEffect(() => {
    if (loading || user) return;
    clearSavedChats();
    setMessages([]);
    setView("closed");
    setFull(false);
    setRestoredFor(null);
  }, [user, loading]);

  if (!user || user.role !== "student") return null;

  async function send(text) {
    const question = text.trim();
    if (!question || busy) return;
    setError("");
    setInput("");
    // Only answered messages go back to the server (no failed questions, no suggestions).
    const kept = messages.filter((m) => !m.failed);
    const history = kept.map((m) => ({ role: m.role, text: m.text }));
    setMessages([...kept, { role: "user", text: question }]);
    setBusy(true);
    try {
      const { reply, suggestions } = await askChatbot(question, history);
      setMessages((m) => [...m, { role: "model", text: reply, suggestions: Array.isArray(suggestions) ? suggestions : [] }]);
    } catch (err) {
      setError(err.message);
      // Mark the question as not answered, so it can be retried and isn't
      // sent as part of the conversation later.
      setMessages((m) => m.map((msg, i) => (i === m.length - 1 && msg.role === "user" ? { ...msg, failed: true } : msg)));
    } finally {
      setBusy(false);
    }
  }

  const firstName = user.fullName?.split(" ")[0] || "there";
  const last = messages[messages.length - 1];

  return (
    <div className={`helpchat${fullScreen ? " helpchat-is-full" : ""}`}>
      {open && (
        <section className={`helpchat-panel${full ? " helpchat-full" : ""}`} role="dialog" aria-label="Chat with Tomo" aria-modal={full || undefined}>
          <header className="helpchat-head">
            <span className="helpchat-avatar"><AssistantIcon size={42} /></span>
            <div className="helpchat-title">
              <strong>Tomo</strong>
              <span>Your dojo assistant</span>
            </div>
            <div className="helpchat-controls">
              <button type="button" onClick={() => { setView("minimised"); setFull(false); }} aria-label="Minimise chat" title="Minimise">
                <MinimiseIcon />
              </button>
              <button type="button" className="helpchat-max" onClick={() => setFull((f) => !f)}
                      aria-label={full ? "Exit full screen" : "Full screen"} title={full ? "Exit full screen" : "Full screen"}>
                {full ? <RestoreIcon /> : <MaximiseIcon />}
              </button>
              <button type="button" onClick={() => { setView("closed"); setFull(false); }} aria-label="Close chat with Tomo" title="Close">
                <CloseIcon />
              </button>
            </div>
          </header>

          <div className="helpchat-list" ref={listRef} aria-live="polite">
            <div className="helpchat-inner">
              {messages.length === 0 && (
                <div className="helpchat-welcome">
                  {full && <span className="helpchat-welcome-art"><AssistantIcon size={88} /></span>}
                  <p>
                    Hi {firstName}! I'm <strong>Tomo-chan</strong>, your dojo assistant.
                    Ask me about your classes, credits, belt or grading, and I'll look it up for you.
                  </p>
                  <div className="helpchat-starters">
                    {STARTERS.map((s) => (
                      <button type="button" key={s} onClick={() => send(s)} disabled={busy}>{s}</button>
                    ))}
                  </div>
                </div>
              )}
              {messages.map((m, i) => (
                <div key={i} className={`helpchat-msg helpchat-${m.role === "user" ? "user" : "bot"}${m.failed ? " helpchat-failed" : ""}`}>
                  {m.role === "user" ? m.text : <Reply text={m.text} />}
                </div>
              ))}
              {/* Follow-up questions under the latest answer: tap to ask. */}
              {!busy && last?.role === "model" && last.suggestions?.length > 0 && (
                <div className="helpchat-followups" aria-label="Suggested follow-up questions">
                  {last.suggestions.map((s) => (
                    <button type="button" key={s} onClick={() => send(s)}>{s}</button>
                  ))}
                </div>
              )}
              {busy && <p className="helpchat-msg helpchat-bot helpchat-typing">Tomo is thinking…</p>}
              {error && (
                <div className="helpchat-error" role="alert">
                  <p>{error}</p>
                  {last?.failed && (
                    <button type="button" className="btn btn-outline btn-small" disabled={busy}
                            onClick={() => { const text = last.text; setMessages((m) => m.slice(0, -1)); send(text); }}>
                      Try again
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="helpchat-bottom">
            <form className="helpchat-form" onSubmit={(e) => { e.preventDefault(); send(input); }}>
              <input
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                maxLength={500}
                placeholder="Ask Tomo a question"
                aria-label="Your question"
              />
              <button type="submit" className="btn btn-primary btn-small" disabled={busy || !input.trim()}>Send</button>
            </form>
            <p className="helpchat-note">Answers are AI-generated and may be wrong. For anything important, check with your dojo.</p>
          </div>
        </section>
      )}

      {view === "minimised" && (
        <button type="button" className="helpchat-minibar" onClick={() => setView("open")} aria-label="Open chat with Tomo">
          <span className="helpchat-minibar-icon"><AssistantIcon size={30} /></span>
          <span className="helpchat-minibar-text">
            <strong>Tomo</strong>
            <span>{busy ? "Thinking…" : messages.length ? "Tap to continue your chat" : "Your dojo assistant"}</span>
          </span>
          <span className="helpchat-minibar-up" aria-hidden="true">▲</span>
        </button>
      )}

      {view === "closed" && (
        <button
          type="button"
          className="helpchat-toggle"
          onClick={() => setView("open")}
          aria-label="Ask Tomo, your dojo assistant"
        >
          <AssistantIcon size={36} />
          <span>Ask Tomo</span>
        </button>
      )}
    </div>
  );
}
