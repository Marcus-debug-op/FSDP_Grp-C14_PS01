import { useEffect, useRef, useState } from "react";
import {
  createPrivateGrading,
  getPrivateGradingStanding,
  searchStudents,
} from "../../../js/services/adminService.js";
import { formatShortDate, todayString } from "../../../js/utils/formatters.js";
import DateInput from "./DateInput.jsx";
import PanelPicker from "./PanelPicker.jsx";
import "../../../css/private-grading.css"; // FSDP-104: preferred-date buttons

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function StudentSearch({ onPick }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults(null);
      return undefined;
    }
    let active = true;
    const timer = setTimeout(() => {
      searchStudents({ q })
        .then((d) => active && setResults(d.students))
        .catch((err) => active && setError(err.message));
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query]);

  return (
    <div className="pg-search">
      <label>
        Student
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by name or email"
          autoComplete="off"
          aria-describedby="pg-search-hint"
        />
        <span id="pg-search-hint" className="form-hint">Type at least 2 letters.</span>
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
      {results && results.length === 0 && <p className="adm-empty">No students match "{query.trim()}".</p>}
      {results && results.length > 0 && (
        <ul className="pg-results" aria-label="Matching students">
          {results.slice(0, 8).map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => onPick(s)}>
                <span className="att-name">{s.fullName}</span>
                <span className="att-sub">
                  {s.beltName || "No belt"} · {s.centreName || "No home dojo"}
                  {!s.membershipActive && " · No active membership"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function StandingCard({ data, onChange }) {
  const { standing, upcoming } = data;
  return (
    <div className={standing.ready ? "pg-standing" : "pg-standing is-warn"}>
      <div className="pg-standing-head">
        <div>
          <p className="att-name">{standing.student.name}</p>
          <p className="att-sub">{standing.student.homeDojo || "No home dojo"}</p>
        </div>
        <button type="button" className="link-button" onClick={onChange}>Change student</button>
      </div>
      {standing.nextBelt ? (
        <dl className="pg-facts">
          <div><dt>Grading for</dt><dd>{standing.nextBelt.name} <span className="adm-muted">from {standing.currentBelt}</span></dd></div>
          <div>
            <dt>Classes</dt>
            <dd>{standing.classes.need === 0 ? plural(standing.classes.have, "class", "classes") : `${standing.classes.have} of ${standing.classes.need}`}</dd>
          </div>
          <div>
            <dt>Time at belt</dt>
            <dd>{standing.months.need === 0 ? plural(standing.months.have, "month") : `${standing.months.have} of ${plural(standing.months.need, "month")}`}</dd>
          </div>
          <div><dt>Membership</dt><dd>{standing.memberUntil ? `Until ${formatShortDate(standing.memberUntil)}` : "None"}</dd></div>
        </dl>
      ) : null}
      {upcoming && (
        <p className="form-error" role="alert">
          {upcoming.isPrivate
            ? `${standing.student.name} already has a private grading on ${formatShortDate(upcoming.date)}.`
            : `${standing.student.name} has already applied for the grading on ${formatShortDate(upcoming.date)} at ${upcoming.centre}.`}
        </p>
      )}
      {!upcoming && !standing.ready && (
        <div className="pg-warn" role="note">
          <p><strong>Not ready yet.</strong> You can still set this up, but they can only apply once they meet every requirement:</p>
          <ul>{standing.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        </div>
      )}
      {!upcoming && standing.ready && <p className="pg-ready">Meets every requirement for {standing.nextBelt.name}.</p>}
    </div>
  );
}

// FSDP-104: `request` (optional) is a student's private grading request; it fills in the student, dojo and first date.
export default function PrivateGradingForm({ centres, onSaved, onCancel, request = null }) {
  const today = todayString();
  const [student, setStudent] = useState(request ? { id: request.student.id, fullName: request.student.name } : null);
  const [standing, setStanding] = useState(null);
  const [centreId, setCentreId] = useState(request ? String(request.centre.id) : "");
  const [gradingDate, setGradingDate] = useState(request?.preferredDates.find((d) => d >= today) || "");
  const [startTime, setStartTime] = useState("10:00");
  const [panel, setPanel] = useState({ examinerId: "", panelIds: [] });
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const headingRef = useRef(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!student) {
      setStanding(null);
      return undefined;
    }
    let active = true;
    getPrivateGradingStanding(student.id)
      .then((d) => {
        if (!active) return;
        setStanding(d);
        const home = d.standing.student.homeCentreId;
        if (!request && home && centres.some((c) => c.id === home)) setCentreId(String(home)); // FSDP-104: keep the requested dojo
      })
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [student, centres]);

  const blocked = !standing || Boolean(standing.upcoming) || !standing.standing.nextBelt;

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setSaving(true);
    try {
      const result = await createPrivateGrading({
        studentId: student.id,
        centreId: Number(centreId),
        gradingDate,
        startTime,
        examinerId: panel.examinerId ? Number(panel.examinerId) : null,
        panelIds: panel.panelIds,
        note,
        requestId: request?.id, // FSDP-104: mark this student's request scheduled, and only this one
      });
      onSaved(result.session);
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <section className="dojo-form-panel" aria-labelledby="private-grading-title">
      <h2 id="private-grading-title" ref={headingRef} tabIndex={-1}>{request ? `Schedule ${request.student.name}'s Private Grading` : "New Private Grading"}</h2>
      <p className="pg-lead">
        For a student who asked to grade on their own. Only they can see it and apply. They're emailed to apply and pay
        the usual fee, then their instructor approves them as normal.
      </p>
      <form className="auth-form lesson-form" onSubmit={handleSubmit}>
        {error && <p className="form-error" role="alert">{error}</p>}

        {!student && <StudentSearch onPick={setStudent} />}
        {student && !standing && <p>Checking {student.fullName}'s progress...</p>}
        {standing && (
          <StandingCard
            data={standing}
            onChange={() => {
              setStudent(null);
              setStanding(null);
            }}
          />
        )}

        {standing && !blocked && (
          <>
            <label>
              Dojo
              <select value={centreId} onChange={(e) => setCentreId(e.target.value)} required>
                <option value="">Choose a dojo</option>
                {centres.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <div className="lesson-row">
              <label>
                Grading date
                <DateInput value={gradingDate} min={today} onChange={setGradingDate} required />
              </label>
              <label>
                Start time
                <input type="time" value={startTime} step={900} onChange={(e) => setStartTime(e.target.value)} required />
              </label>
            </div>
            <span className="form-hint grd-hint">Applications stay open until the grading day.</span>
            {/* FSDP-104: the dates the student asked for */}
            {request && (
              <div className="pgr-picks" role="group" aria-label="Dates the student asked for">
                <span>They asked for:</span>
                {request.preferredDates.map((d) => (
                  <button key={d} type="button" aria-pressed={gradingDate === d} disabled={d < today} onClick={() => setGradingDate(d)}>
                    {formatShortDate(d)}
                  </button>
                ))}
              </div>
            )}
            {request?.note && <p className="pgr-request-note">Their note: {request.note}</p>}

            <PanelPicker
              date={gradingDate}
              startTime={startTime}
              centreId={centreId}
              examinerId={panel.examinerId}
              panelIds={panel.panelIds}
              onChange={setPanel}
              chiefRequired
            />

            <label>
              Note to the student (optional)
              <textarea rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: please arrive 15 minutes early." />
            </label>
          </>
        )}

        <div className="button-row form-buttons">
          <button type="submit" className="btn btn-primary" disabled={saving || blocked}>
            {saving ? "Setting up..." : "Set Up Private Grading"}
          </button>
          <button type="button" className="link-button" onClick={onCancel}>Cancel</button>
        </div>
      </form>
    </section>
  );
}
