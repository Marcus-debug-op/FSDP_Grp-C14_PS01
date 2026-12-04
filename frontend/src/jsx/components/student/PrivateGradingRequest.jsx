// FSDP-104: request a private grading from the Grading page, see where it stands, withdraw it.
// The dojo schedules it (FSDP-101); the student then applies and pays in the Next grading card as usual.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  getMyPrivateGradingRequest, requestPrivateGrading, withdrawPrivateGradingRequest,
} from "../../../js/services/gradingService.js";
import { formatDate } from "../../../js/utils/beltFormat.js";
import { formatTime } from "../../../js/utils/formatters.js";
import "../../../css/private-grading.css";

const PILL = {
  requested: { label: "Requested", cls: "is-accent" },
  scheduled: { label: "Scheduled", cls: "is-ok" },
  declined: { label: "Declined", cls: "is-closed" },
  cancelled: { label: "Cancelled", cls: "is-closed" },
};

// "Tue, 15 Dec"
function dayLabel(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-SG", { weekday: "short", day: "numeric", month: "short" });
}

function RequestForm({ data, onSent, onCancel }) {
  const home = data.centres.some((c) => c.id === data.homeCentreId) ? String(data.homeCentreId) : "";
  const [centreId, setCentreId] = useState(home);
  const [dates, setDates] = useState(Array(data.maxDates).fill(""));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const headingRef = useRef(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  async function submit(e) {
    e.preventDefault();
    setError("");
    const picked = dates.filter(Boolean);
    if (!centreId || picked.length === 0) return setError("Please choose a dojo and at least one date.");
    if (new Set(picked).size !== picked.length) return setError("Please choose different dates.");
    setBusy(true);
    try {
      await requestPrivateGrading({ centreId: Number(centreId), dates: picked, note });
      onSent();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  const labels = ["First choice", "Second choice (optional)", "Third choice (optional)"];

  return (
    <form className="pgr-form" onSubmit={submit} noValidate>
      <h3 ref={headingRef} tabIndex={-1}>Request a private grading for {data.belt.name}</h3>
      {error && <p className="prog-alert" role="alert">{error}</p>}
      <label className="pgr-field">
        <span>Dojo</span>
        <select value={centreId} onChange={(e) => setCentreId(e.target.value)} required>
          <option value="">Choose a dojo</option>
          {data.centres.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <fieldset className="pgr-dates">
        <legend>Dates that suit you</legend>
        <p className="pgr-hint" id="pgr-date-hint">
          Between {formatDate(data.firstDate)} and {formatDate(data.lastDate)}, so the dojo has time to arrange an examiner.
        </p>
        <div className="pgr-date-row">
          {dates.map((value, i) => (
            <label key={i} className="pgr-field">
              <span>{labels[i] || `Choice ${i + 1}`}</span>
              <input
                type="date"
                value={value}
                min={data.firstDate}
                max={data.lastDate}
                required={i === 0}
                aria-describedby="pgr-date-hint"
                onChange={(e) => setDates(dates.map((d, j) => (j === i ? e.target.value : d)))}
              />
            </label>
          ))}
        </div>
      </fieldset>
      <label className="pgr-field">
        <span>Note for the dojo (optional)</span>
        <textarea rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)}
          placeholder="For example: I'm overseas for the scheduled grading on 13 Dec." />
      </label>
      <div className="pgr-actions">
        <button type="submit" className="prog-btn pgr-btn" disabled={busy}>{busy ? "Sending…" : "Send Request"}</button>
        <button type="button" className="pgr-link" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}

// What the dojo said or did last: a declined or cancelled request, shown above the Request button.
function LastOutcome({ request }) {
  if (request.status === "declined") {
    return (
      <p className="pgr-callout">
        Your request on {formatDate(request.requestedOn)} was declined. <strong>From the dojo:</strong> {request.declineReason}
      </p>
    );
  }
  if (request.status === "cancelled") {
    return <p className="pgr-callout">The dojo cancelled your private grading on {formatDate(request.grading.date)}.</p>;
  }
  return null;
}

// liveApplicationGradingId: the grading the student has a live application for (from the Grading page), if any.
export default function PrivateGradingRequest({ liveApplicationGradingId = null }) {
  const [data, setData] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = () => getMyPrivateGradingRequest().then(setData).catch(() => setData(null));
  useEffect(() => {
    load();
  }, []);

  if (!data) return null;
  const { request, canRequest } = data;
  if (!request && !canRequest) return null; // not eligible yet, or already applied for a grading

  async function withdraw() {
    setBusy(true);
    setError("");
    try {
      await withdrawPrivateGradingRequest(request.id);
      setConfirming(false);
      setMessage("Request withdrawn. You can send a new one any time.");
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const pill = request && PILL[request.status];
  const open = request?.status === "requested";
  const scheduled = request?.status === "scheduled";
  const applied = scheduled && liveApplicationGradingId === request.grading.id;

  return (
    <article className="prog-card pgr" aria-labelledby="pgr-title">
      <div className="prog-card-head">
        <h2 className="prog-card-title" id="pgr-title">Private grading</h2>
        {pill && (open || scheduled) && <span className={`prog-pill ${pill.cls}`}>{pill.label}</span>}
      </div>

      {message && <p className="pgr-done" role="status">{message}</p>}
      {error && <p className="prog-alert" role="alert">{error}</p>}

      {open && (
        <>
          <p className="prog-muted">
            For {request.belt.name} at {request.centre.name} · asked on {formatDate(request.requestedOn)}
          </p>
          <div className="pgr-chosen">
            <span className="prog-label">Dates that suit you</span>
            <ul>{request.preferredDates.map((d) => <li key={d}>{dayLabel(d)}</li>)}</ul>
          </div>
          {request.note && <p className="pgr-note">Your note: {request.note}</p>}
          <p className="prog-muted">
            The dojo will pick one of your dates and an examiner. You'll get an email once it's scheduled, then you pay the exam fee here.
          </p>
          {!confirming ? (
            <button type="button" className="pgr-link" onClick={() => { setMessage(""); setConfirming(true); }}>
              Withdraw Request
            </button>
          ) : (
            <div className="pgr-confirm" role="group" aria-label="Withdraw this request">
              <p>Withdraw this request? You can send a new one later.</p>
              <div className="pgr-actions">
                <button type="button" className="prog-btn pgr-btn" disabled={busy} onClick={withdraw}>
                  {busy ? "Withdrawing…" : "Withdraw"}
                </button>
                <button type="button" className="pgr-link" disabled={busy} onClick={() => setConfirming(false)}>Keep it</button>
              </div>
            </div>
          )}
        </>
      )}

      {scheduled && (
        <>
          <p className="pgr-when">
            Your private {request.belt.name} grading is on <strong>{formatDate(request.grading.date)}</strong> at{" "}
            {formatTime(request.grading.startTime)}, {request.grading.centre}.
          </p>
          {applied ? (
            <p className="prog-muted">You've applied, and it's on your timetable. <Link to="/timetable">View my timetable</Link></p>
          ) : (
            <p className="prog-muted">To confirm your place, apply and pay the exam fee in the grading card above.</p>
          )}
        </>
      )}

      {!open && !scheduled && request && <LastOutcome request={request} />}
      {!open && !scheduled && canRequest && (
        <>
          {!formOpen && (
            <>
              <p className="prog-muted">
                Can't make a scheduled grading? Ask for a private one. Pick up to {data.maxDates} dates and a dojo, and the
                dojo will arrange an examiner. You only pay the exam fee once it's scheduled.
              </p>
              <button type="button" className="prog-btn pgr-btn" onClick={() => { setMessage(""); setFormOpen(true); }}>
                Request a Private Grading
              </button>
            </>
          )}
          {formOpen && (
            <RequestForm
              data={data}
              onCancel={() => setFormOpen(false)}
              onSent={async () => {
                setFormOpen(false);
                setMessage("Request sent. You'll get an email once the dojo schedules it.");
                await load();
              }}
            />
          )}
        </>
      )}
    </article>
  );
}
