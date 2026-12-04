// FSDP-104: the admin's list of private grading requests (Requests view on Grading Sessions).
// "Schedule" opens FSDP-101's private grading form filled in from the request; "Decline" needs a reason.
import { useState } from "react";
import { declinePrivateGradingRequest } from "../../../js/services/gradingService.js";
import { formatShortDate } from "../../../js/utils/formatters.js";
import "../../../css/private-grading.css";

const dayLabel = (ymd) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-SG", { weekday: "short", day: "numeric", month: "short" });
};

function RequestItem({ request, onSchedule, onDeclined }) {
  const r = request;
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function decline(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await declinePrivateGradingRequest(r.id, reason);
      onDeclined(r);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <li className="pgr-item">
      <div>
        <span className="att-name">{r.student.name}</span>
        <span className="att-sub">{r.student.email}</span>
        <span className="att-sub">{r.student.homeDojo || "No home dojo"} · {r.memberUntil ? `Member until ${formatShortDate(r.memberUntil)}` : "No active membership"}</span>
        <span className="pgr-asked">Asked on {formatShortDate(r.requestedOn)}</span>
      </div>

      <div>
        <p>
          <strong>{r.nextBelt ? r.nextBelt.name : r.belt.name}</strong>
          <span className="adm-muted"> from {r.currentBelt || "no belt"} · at {r.centre.name}</span>
        </p>
        {r.eligible ? (
          <span className="grd-tag grd-eligible">Eligible</span>
        ) : (
          <>
            <span className="grd-tag grd-not">Not eligible now</span>
            <ul className="grd-reasons">{r.unmet.map((u) => <li key={u}>{u}</li>)}</ul>
          </>
        )}
        <div className="pgr-item-dates" aria-label="Dates that suit them">
          {r.preferredDates.map((d) => <span key={d}>{dayLabel(d)}</span>)}
        </div>
        {r.note && <p className="pgr-item-note">“{r.note}”</p>}
      </div>

      {!declining && (
        <div className="pgr-item-actions">
          <button type="button" className="btn btn-primary btn-small" onClick={() => onSchedule(r)}>Schedule</button>
          <button type="button" className="btn btn-outline btn-small" onClick={() => setDeclining(true)}>Decline</button>
        </div>
      )}

      {declining && (
        <form className="pgr-decline" onSubmit={decline}>
          {error && <p className="form-error" role="alert">{error}</p>}
          <label>
            Reason for declining
            <textarea
              rows={2} maxLength={500} required autoFocus value={reason} onChange={(e) => setReason(e.target.value)}
              placeholder="For example: no examiner is free on those dates. The next group grading is on 13 Dec."
            />
          </label>
          <span className="form-hint">They get a notice and an email with this reason.</span>
          <div className="button-row">
            <button type="submit" className="btn btn-primary btn-small" disabled={busy || reason.trim().length < 3}>
              {busy ? "Declining..." : "Decline Request"}
            </button>
            <button type="button" className="link-button" disabled={busy} onClick={() => setDeclining(false)}>Cancel</button>
          </div>
        </form>
      )}
    </li>
  );
}

export default function PrivateGradingRequests({ requests, error, onSchedule, onChanged }) {
  const [notice, setNotice] = useState("");
  if (error) return <p className="form-error" role="alert">{error}</p>;
  if (!requests) return <p>Loading...</p>;
  return (
    <>
      {notice && <p className="notice admin-notice" role="status">{notice}</p>}
      {requests.length === 0 ? (
        <p className="adm-empty">No private grading requests are waiting.</p>
      ) : (
        <ul className="pgr-list" aria-label="Private grading requests">
          {requests.map((r) => (
            <RequestItem
              key={r.id}
              request={r}
              onSchedule={onSchedule}
              onDeclined={(d) => {
                setNotice(`Declined ${d.student.name}'s request. They've been told why.`);
                onChanged();
              }}
            />
          ))}
        </ul>
      )}
    </>
  );
}
