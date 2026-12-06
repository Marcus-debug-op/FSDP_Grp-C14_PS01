import { useEffect, useState } from "react";
import { cancelLeave, getLeave, previewLeave, takeLeave } from "../../js/services/instructorService.js";
import { formatTime, todayString } from "../../js/utils/formatters.js";

// "2026-12-10" -> "Thu 10 Dec"
function shortDay(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-SG", { weekday: "short", day: "numeric", month: "short" });
}
const range = (from, to) => (from === to ? shortDay(from) : `${shortDay(from)} to ${shortDay(to)}`);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const COVER_NOTE = {
  will_ask: "Cover will be asked for",
  already_asked: "Already waiting for cover",
  too_late: "Too soon to ask online. Contact the dojo.",
};

// What taking leave on the chosen dates would affect, before confirming.
function LeavePreview({ preview }) {
  const { classes, privateLessons } = preview;
  if (classes.length === 0 && privateLessons.length === 0) {
    return <p className="notice">You have no classes or private lessons on these days.</p>;
  }
  const asking = classes.filter((c) => c.cover === "will_ask").length;
  return (
    <>
      <p className="trends-note">
        {plural(asking, "class", "classes")} will get a cover request
        {privateLessons.length > 0 && `, and the admin will sort out ${plural(privateLessons.length, "private lesson")}`}.
      </p>
      <ul className="check-on-list leave-preview">
        {classes.map((c) => (
          <li key={`c-${c.id}`} className={`leave-preview-row is-${c.cover}`}>
            <div>
              <strong>{c.title}</strong>
              <span className="check-on-dojo">{shortDay(c.date)}, {formatTime(c.startTime)} · {c.centre}</span>
            </div>
            <span className="leave-preview-note">{COVER_NOTE[c.cover]}</span>
          </li>
        ))}
        {privateLessons.map((p) => (
          <li key={`p-${p.id}`} className="leave-preview-row is-private">
            <div>
              <strong>Private lesson with {p.studentName}</strong>
              <span className="check-on-dojo">{shortDay(p.date)}, {formatTime(p.startTime)} · {p.centre}</span>
            </div>
            <span className="leave-preview-note">The admin will sort this out</span>
          </li>
        ))}
      </ul>
    </>
  );
}

// Instructor leave on the Calendar. Closed, it's a "Take leave" button under
// the calendar. Open (leave mode), it shows the instructor's upcoming leave
// with Cancel buttons, and a form to take new leave: the dates can be typed or
// picked by clicking days on the calendar (the calendar owns `dates` for that).
// Taking leave asks for cover for every class in it at once. onChange tells
// the calendar to reload.
export default function LeavePanel({ open, onOpen, onClose, dates, onDatesChange, onChange }) {
  const today = todayString();
  const [leave, setLeave] = useState(null);
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    getLeave().then((d) => setLeave(d.leave)).catch((err) => setError(err.message));
  }, []);

  // Preview again whenever both dates are filled in and in order.
  const { from, to } = dates;
  const datesReady = from && to && from <= to;
  useEffect(() => {
    if (!open || !datesReady) {
      setPreview(null);
      return undefined;
    }
    let current = true;
    setError("");
    previewLeave(from, to)
      .then((d) => current && setPreview(d))
      .catch((err) => current && (setPreview(null), setError(err.message)));
    return () => { current = false; };
  }, [open, datesReady, from, to]);

  function back() {
    setReason("");
    setPreview(null);
    setError("");
    setNotice("");
    onClose();
  }

  async function confirm() {
    setBusy(true);
    setError("");
    try {
      const result = await takeLeave({ from, to, reason });
      setLeave(result.leave);
      setNotice(`Leave saved for ${range(from, to)}. ${plural(result.coverRequested, "cover request")} sent to the admin.`);
      setReason("");
      onDatesChange({ from: "", to: "" });
      onChange?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function cancel(item) {
    if (!window.confirm(`Cancel your leave for ${range(item.startDate, item.endDate)}? Classes nobody has agreed to cover yet come back to you.`)) return;
    setBusy(true);
    setError("");
    try {
      const result = await cancelLeave(item.id);
      setLeave(result.leave);
      setNotice(result.withdrawn > 0
        ? `Leave cancelled. ${plural(result.withdrawn, "cover request")} withdrawn, so you're teaching those classes again.`
        : "Leave cancelled.");
      onChange?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div className="leave-bar">
        <button type="button" className="btn btn-primary btn-small" onClick={onOpen}>Take leave</button>
      </div>
    );
  }

  return (
    <div className="leave-panel">
      <div className="leave-head">
        <h2 className="calendar-list-title">Leave</h2>
        <button type="button" className="btn btn-outline btn-small" disabled={busy} onClick={back}>
          <span aria-hidden="true">←</span> Back to lessons
        </button>
      </div>

      {notice && <p className="notice" role="status">{notice}</p>}

      <h3 className="leave-subtitle">Your leave</h3>
      {!leave && !error && <p className="trends-loading">Loading leave...</p>}
      {leave && leave.length === 0 && <p className="trends-note">No leave coming up.</p>}
      {leave && leave.length > 0 && (
        <ul className="check-on-list leave-list">
          {leave.map((item) => (
            <li key={item.id} className="leave-row">
              <div>
                <strong>{range(item.startDate, item.endDate)}</strong>
                {item.reason && <span className="check-on-dojo">{item.reason}</span>}
                <span className="check-on-dojo">
                  {item.waitingForCover + item.covered === 0
                    ? "No classes needed cover"
                    : `${item.covered} covered · ${item.waitingForCover} waiting for cover`}
                </span>
              </div>
              <button type="button" className="btn btn-outline btn-small" disabled={busy} onClick={() => cancel(item)}>
                Cancel leave
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="cover-form leave-form">
        <h3 className="cover-title">Take leave</h3>
        <p className="cover-help">
          Click the first and last day on the calendar, or type the dates. Every class you teach on those days gets a
          cover request, so the admin can find someone. Students see "Instructor TBC" until it's covered.
        </p>
        <div className="filters leave-dates">
          <label>
            From
            <input type="date" value={from} min={today} max={to || undefined} onChange={(e) => onDatesChange({ from: e.target.value, to })} />
          </label>
          <label>
            To
            <input type="date" value={to} min={from || today} onChange={(e) => onDatesChange({ from, to: e.target.value })} />
          </label>
        </div>
        <label className="assess-label" htmlFor="leave-reason">Reason (optional)</label>
        <input
          id="leave-reason"
          className="leave-reason"
          type="text"
          maxLength={300}
          value={reason}
          placeholder="Overseas trip"
          onChange={(e) => setReason(e.target.value)}
        />

        {from && to && from > to && <p className="form-error" role="alert">The end date must be on or after the start date.</p>}
        {preview?.overlap && (
          <p className="form-error" role="alert">
            You already have leave {range(preview.overlap.startDate, preview.overlap.endDate)}. Cancel it first, or pick other dates.
          </p>
        )}
        {preview && !preview.overlap && <LeavePreview preview={preview} />}
        {error && <p className="form-error" role="alert">{error}</p>}

        <div className="offer-actions">
          <button type="button" className="btn btn-primary" disabled={busy || !preview || !!preview.overlap} onClick={confirm}>
            {busy ? "Saving..." : "Confirm leave"}
          </button>
        </div>
      </div>
    </div>
  );
}
