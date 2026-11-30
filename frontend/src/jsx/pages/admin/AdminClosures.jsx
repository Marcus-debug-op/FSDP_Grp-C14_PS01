import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  createClosure, deleteClosure, getCentres, getClosures, getPublicHolidays, previewClosure,
  refreshPublicHolidays, setHolidayAutoClose, setHolidayClosing,
} from "../../../js/services/adminService.js";
import { todayString } from "../../../js/utils/formatters.js";
import PageHeader from "../../components/admin/PageHeader.jsx";
import DateInput from "../../components/admin/DateInput.jsx";
import "../../../css/auth.css";
import "../../../css/admin.css";

const VIEWS = [
  { key: "upcoming", label: "Other closures" },
  { key: "past", label: "Past" },
];

const KINDS = [
  { key: "public_holiday", label: "Public holiday" },
  { key: "closure", label: "Other closure" },
];

const EMPTY = { date: "", centreId: "", kind: "public_holiday", reason: "" };

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function longDay(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-SG", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

function whereText(closure) {
  return closure.allDojos ? "All dojos" : closure.centreName;
}

function Impact({ preview, loading }) {
  if (loading) return <p className="closure-impact closure-impact-loading">Checking what this day affects...</p>;
  if (!preview) return null;
  if (preview.alreadyClosed) {
    return (
      <p className="form-error" role="alert">
        {preview.alreadyClosed.allDojos ? "All dojos are" : `${preview.alreadyClosed.centreName} is`} already closed on this day
        for {preview.alreadyClosed.reason}.
      </p>
    );
  }
  const nothing = preview.classes === 0 && preview.privateLessons === 0;
  return (
    <div className="closure-impact" role="status">
      <p className="closure-impact-title">What happens when you close {preview.centreName || "every dojo"} on {longDay(preview.date)}</p>
      {nothing ? (
        <p>No classes or private lessons are booked that day. New bookings will be blocked.</p>
      ) : (
        <ul>
          <li><strong>{plural(preview.classes, "class", "classes")}</strong> cancelled</li>
          {preview.privateLessons > 0 && <li><strong>{plural(preview.privateLessons, "private lesson")}</strong> cancelled</li>}
          {preview.bookings + preview.privateLessons > 0 ? (
            <li><strong>{plural(preview.bookings + preview.privateLessons, "student booking")}</strong> refunded, and each student emailed</li>
          ) : (
            <li>No students have booked yet, so there's nothing to refund</li>
          )}
          {preview.instructors > 0 && <li><strong>{plural(preview.instructors, "instructor")}</strong> told their lessons are off</li>}
          <li>New bookings and private lesson requests for that day are blocked</li>
        </ul>
      )}
      {preview.privateRequests > 0 && (
        <p className="closure-warn">
          {plural(preview.privateRequests, "student")} asked for a private lesson on this day. Their requests stay open so you can
          schedule them for another day.
        </p>
      )}
      {preview.startedClasses > 0 && (
        <p className="closure-warn">{plural(preview.startedClasses, "class", "classes")} today already started, so they won't be cancelled.</p>
      )}
      {preview.gradings.length > 0 && (
        <p className="closure-warn">
          A grading is planned that day at {preview.gradings.map((g) => g.centre).join(", ")}. It isn't changed here, so
          please <Link to="/admin/grading" className="adm-link">move or cancel it</Link> separately.
        </p>
      )}
    </div>
  );
}

function ClosureForm({ centres, initial, onSaved, onCancel }) {
  const [form, setForm] = useState(initial);
  const [preview, setPreview] = useState(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const headingRef = useRef(null);
  const today = todayString();

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!form.date || form.date < today) {
      setPreview(null);
      return undefined;
    }
    let active = true;
    setChecking(true);
    const timer = setTimeout(() => {
      previewClosure({ date: form.date, centreId: form.centreId })
        .then((p) => active && setPreview(p))
        .catch((err) => active && setError(err.message))
        .finally(() => active && setChecking(false));
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [form.date, form.centreId, today]);

  function change(key, value) {
    setError("");
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setSaving(true);
    try {
      const result = await createClosure({
        date: form.date,
        centreId: form.centreId || null,
        kind: form.kind,
        reason: form.reason,
      });
      onSaved(result);
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  const blocked = Boolean(preview?.alreadyClosed);

  return (
    <section className="dojo-form-panel" aria-labelledby="closure-form-title">
      <h2 id="closure-form-title" ref={headingRef} tabIndex={-1}>Close a Dojo for a Day</h2>
      <form className="auth-form lesson-form closure-form" onSubmit={handleSubmit}>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="lesson-row closure-row">
          <label>
            Date
            <DateInput value={form.date} min={today} onChange={(v) => change("date", v)} required />
          </label>
          <label>
            Dojo
            <select value={form.centreId} onChange={(e) => change("centreId", e.target.value)}>
              <option value="">All dojos</option>
              {centres.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        </div>
        <fieldset className="closure-kind">
          <legend>Type</legend>
          <div className="tt-seg" role="group" aria-label="Type of closure">
            {KINDS.map((k) => (
              <button key={k.key} type="button" aria-pressed={form.kind === k.key} onClick={() => change("kind", k.key)}>
                {k.label}
              </button>
            ))}
          </div>
        </fieldset>
        <label>
          Reason
          <input
            value={form.reason}
            onChange={(e) => change("reason", e.target.value)}
            maxLength={120}
            placeholder={form.kind === "public_holiday" ? "Christmas Day" : "Floor repairs"}
            required
          />
          <span className="form-hint">Students and instructors see this, for example "HQ is closed for Floor repairs".</span>
        </label>

        <Impact preview={preview} loading={checking && !preview} />

        <div className="button-row form-buttons">
          <button type="submit" className="btn btn-primary" disabled={saving || blocked || !form.date}>
            {saving ? "Closing..." : form.centreId ? "Close This Dojo" : "Close All Dojos"}
          </button>
          <button type="button" className="link-button" onClick={onCancel}>Cancel</button>
        </div>
      </form>
    </section>
  );
}

const SHOWN_HOLIDAYS = 6;

function syncedText(settings) {
  if (!settings) return "";
  if (settings.source === "data.gov.sg" && settings.lastSyncedAt) {
    const when = new Date(settings.lastSyncedAt).toLocaleString("en-SG", {
      day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
    });
    return `From the Ministry of Manpower on data.gov.sg. Checked ${when}.`;
  }
  return "Using the saved list for now. It updates from data.gov.sg once it can be reached.";
}

function HolidayRow({ holiday, autoClose, busy, onChange }) {
  const [confirming, setConfirming] = useState(false);
  const closed = Boolean(holiday.closureId);
  let status;
  if (closed) status = <span className="holiday-status is-closed">Dojos closed</span>;
  else if (!holiday.closeDojos) status = <span className="holiday-status is-open">Kept open</span>;
  else status = <span className="holiday-status">{autoClose ? "Closing soon" : "Not closed"}</span>;

  return (
    <li className={closed ? "holiday is-closed" : "holiday"}>
      <span className="holiday-date">{longDay(holiday.date)}</span>
      <span className="holiday-name">{holiday.name}</span>
      <span className="holiday-side">
        {status}
        {closed && !confirming && (
          <button type="button" className="link-button" disabled={busy} onClick={() => setConfirming(true)}>Keep open</button>
        )}
        {!closed && (
          <button type="button" className="link-button" disabled={busy} onClick={() => onChange(holiday, true)}>
            {busy ? "Closing..." : "Close dojos"}
          </button>
        )}
      </span>
      {confirming && (
        <span className="holiday-confirm">
          <span>Open every dojo on this day? Lessons already cancelled stay cancelled.</span>
          <button type="button" className="btn btn-primary btn-small" disabled={busy} onClick={() => onChange(holiday, false)}>
            {busy ? "Opening..." : "Keep open"}
          </button>
          <button type="button" className="link-button" onClick={() => setConfirming(false)}>Cancel</button>
        </span>
      )}
    </li>
  );
}

function HolidayPanel({ state, busy, onRefresh, onToggle, onChange }) {
  const [showAll, setShowAll] = useState(false);
  if (!state) return <p className="adm-empty">Loading public holidays...</p>;
  const { settings, holidays } = state;
  const shown = showAll ? holidays : holidays.slice(0, SHOWN_HOLIDAYS);
  return (
    <>
      <label className="holiday-switch">
        <input
          type="checkbox"
          role="switch"
          checked={settings.autoClose}
          disabled={busy === "settings"}
          onChange={(e) => onToggle(e.target.checked)}
        />
        <span className="holiday-switch-track" aria-hidden="true"></span>
        <span>Close every dojo on public holidays automatically</span>
      </label>
      <p className="closure-side-lead">
        {syncedText(settings)}{" "}
        <button type="button" className="link-button" disabled={busy === "refresh"} onClick={onRefresh}>
          {busy === "refresh" ? "Checking..." : "Check now"}
        </button>
      </p>
      {holidays.length === 0 ? (
        <p className="adm-empty">No upcoming public holidays found.</p>
      ) : (
        <ul className="holiday-list">
          {shown.map((h) => (
            <HolidayRow key={h.date} holiday={h} autoClose={settings.autoClose} busy={busy === h.date} onChange={onChange} />
          ))}
        </ul>
      )}
      {holidays.length > SHOWN_HOLIDAYS && (
        <button type="button" className="link-button holiday-more" onClick={() => setShowAll(!showAll)}>
          {showAll ? "Show fewer" : `Show all ${holidays.length} holidays`}
        </button>
      )}
    </>
  );
}

function ClosureRow({ closure, onRemove, busy }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <tr>
      <td data-label="Date" className="tt-nowrap">{longDay(closure.date)}</td>
      <td data-label="Dojo">{whereText(closure)}</td>
      <td data-label="Type">
        <span className={closure.kind === "public_holiday" ? "closure-tag closure-tag-holiday" : "closure-tag"}>
          {closure.kind === "public_holiday" ? "Public holiday" : "Closure"}
        </span>
      </td>
      <td data-label="Reason">
        <div>
          <span className="att-name">{closure.reason}</span>
          {closure.isAutomatic ? (
            <span className="att-sub">Public holiday from data.gov.sg</span>
          ) : (
            closure.createdBy && <span className="att-sub">Added by {closure.createdBy}</span>
          )}
        </div>
      </td>
      <td className="lesson-actions">
        {!closure.isPast && !confirming && (
          <button type="button" className="link-button" onClick={() => setConfirming(true)}>Reopen</button>
        )}
        {confirming && (
          <span className="closure-confirm">
            <span>Reopen for new bookings? Lessons already cancelled stay cancelled.</span>
            <button type="button" className="btn btn-primary btn-small" disabled={busy} onClick={() => onRemove(closure)}>
              {busy ? "Reopening..." : "Reopen"}
            </button>
            <button type="button" className="link-button" onClick={() => setConfirming(false)}>Keep closed</button>
          </span>
        )}
      </td>
    </tr>
  );
}

export default function AdminClosures() {
  const [view, setView] = useState("upcoming");
  const [closures, setClosures] = useState(null);
  const [centres, setCentres] = useState([]);
  const [holidayState, setHolidayState] = useState(null);
  const [holidayBusy, setHolidayBusy] = useState(null);
  const [form, setForm] = useState(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    getCentres()
      .then((list) => setCentres(list.filter((c) => c.isActive)))
      .catch((err) => setError(err.message));
  }, []);

  useEffect(() => {
    getPublicHolidays()
      .then(setHolidayState)
      .catch((err) => setError(err.message));
  }, [reload]);

  useEffect(() => {
    let active = true;
    setClosures(null);
    getClosures(view)
      .then((list) => active && setClosures(list))
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [view, reload]);

  function openForm(initial = EMPTY) {
    setNotice("");
    setError("");
    setForm({ initial, key: `${initial.date}-${Date.now()}` });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleSaved(result) {
    setForm(null);
    const c = result.closure;
    const parts = [`${whereText(c)} closed on ${longDay(c.date)} for ${c.reason}.`];
    const cancelled = result.classesCancelled + result.privateLessonsCancelled;
    if (cancelled > 0) parts.push(`${plural(cancelled, "lesson")} cancelled.`);
    if (result.studentsTold > 0) parts.push(`${plural(result.studentsTold, "student")} told and given ${plural(result.creditsReturned, "credit")} back.`);
    if (result.instructorsTold > 0) parts.push(`${plural(result.instructorsTold, "instructor")} told.`);
    if (result.gradings.length > 0) parts.push("A grading is still planned that day, so move or cancel it on the Grading page.");
    setNotice(parts.join(" "));
    setView("upcoming");
    setReload((n) => n + 1);
  }

  function closedSummary(closed) {
    if (!closed || closed.length === 0) return "";
    const lessons = closed.reduce((n, r) => n + r.classesCancelled + r.privateLessonsCancelled, 0);
    const students = closed.reduce((n, r) => n + r.studentsTold, 0);
    return ` Closed every dojo on ${plural(closed.length, "holiday")}.${lessons > 0 ? ` ${plural(lessons, "lesson")} cancelled and ${plural(students, "student")} given their credits back.` : ""}`;
  }

  async function holidayAction(key, action, message) {
    setHolidayBusy(key);
    setError("");
    try {
      const result = await action();
      setHolidayState({ settings: result.settings, holidays: result.holidays });
      setNotice(`${message(result)}${closedSummary(result.closed)}`.trim());
      setReload((n) => n + 1);
    } catch (err) {
      setError(err.message);
    } finally {
      setHolidayBusy(null);
    }
  }

  function toggleAuto(on) {
    holidayAction("settings", () => setHolidayAutoClose(on), () =>
      on ? "Dojos now close automatically on public holidays." : "Automatic holiday closing is off. Holidays already closed stay closed."
    );
  }

  function changeHoliday(holiday, closeDojos) {
    holidayAction(holiday.date, () => setHolidayClosing(holiday.date, closeDojos), () =>
      closeDojos ? "" : `Every dojo stays open on ${longDay(holiday.date)} (${holiday.name}).`
    );
  }

  function refreshHolidays() {
    holidayAction("refresh", refreshPublicHolidays, (r) =>
      r.settings.error ? `Couldn't reach data.gov.sg: ${r.settings.error}` : "Public holidays are up to date."
    );
  }

  async function remove(closure) {
    setBusyId(closure.id);
    setError("");
    try {
      await deleteClosure(closure.id);
      setNotice(`${whereText(closure)} reopened for ${longDay(closure.date)}. Students can book again.`);
      setReload((n) => n + 1);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  const holidayClosureIds = new Set((holidayState?.holidays || []).map((h) => h.closureId).filter(Boolean));
  const shownClosures = closures && (view === "upcoming" ? closures.filter((c) => !holidayClosureIds.has(c.id)) : closures);

  return (
    <section className="section">
      <div className="container">
        <PageHeader
          eyebrow="Setup"
          title="Closures and Holidays"
          lead="Public holidays close every dojo automatically. Close a dojo yourself for anything else. That day's lessons are cancelled, students get their credits back, and everyone affected is emailed."
          actions={!form && <button type="button" className="btn btn-primary" onClick={() => openForm()}>Close a Dojo</button>}
        />

        {notice && <p className="notice admin-notice" role="status">{notice}</p>}
        {error && <p className="form-error" role="alert">{error}</p>}

        {form && (
          <ClosureForm
            key={form.key}
            centres={centres}
            initial={form.initial}
            onSaved={handleSaved}
            onCancel={() => setForm(null)}
          />
        )}

        <div className="closure-layout">
          <div className="closure-main">
            <div className="adm-toolbar">
              <div className="auth-toggle" role="group" aria-label="Closures to show">
                {VIEWS.map((v) => (
                  <button key={v.key} type="button" aria-pressed={view === v.key} onClick={() => setView(v.key)}>{v.label}</button>
                ))}
              </div>
            </div>

            {!closures && !error && <p>Loading...</p>}
            {shownClosures && shownClosures.length === 0 && (
              <p className="adm-empty">
                {view === "upcoming"
                  ? "No other closures coming up. Public holidays are listed on the right."
                  : "No past closures yet."}
              </p>
            )}
            {shownClosures && shownClosures.length > 0 && (
              <table className="att-table adm-table lesson-table closure-table">
                <caption className="visually-hidden">{view === "upcoming" ? "Upcoming closures that aren't public holidays" : "Past closures"}</caption>
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Dojo</th>
                    <th scope="col">Type</th>
                    <th scope="col">Reason</th>
                    <th scope="col"><span className="visually-hidden">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {shownClosures.map((c) => <ClosureRow key={c.id} closure={c} onRemove={remove} busy={busyId === c.id} />)}
                </tbody>
              </table>
            )}
          </div>

          <aside className="closure-side" aria-labelledby="holiday-title">
            <h2 id="holiday-title" className="adm-heading">Singapore public holidays</h2>
            <HolidayPanel
              state={holidayState}
              busy={holidayBusy}
              onRefresh={refreshHolidays}
              onToggle={toggleAuto}
              onChange={changeHoliday}
            />
          </aside>
        </div>
      </div>
    </section>
  );
}
