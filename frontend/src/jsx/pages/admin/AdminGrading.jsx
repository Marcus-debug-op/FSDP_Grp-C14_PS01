import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  createGradingSession,
  getBelts,
  getCentres,
  getGradingSessions,
} from "../../../js/services/adminService.js";
import { addDays, formatShortDate, formatTime, todayString } from "../../../js/utils/formatters.js";
import PageHeader from "../../components/admin/PageHeader.jsx";
import BeltOptions from "../../components/admin/BeltOptions.jsx";
import PanelPicker from "../../components/admin/PanelPicker.jsx";
import DateInput from "../../components/admin/DateInput.jsx";
import PrivateGradingForm from "../../components/admin/PrivateGradingForm.jsx";
import PrivateGradingRequests from "../../components/admin/PrivateGradingRequests.jsx"; // FSDP-104
import { getPrivateGradingRequests } from "../../../js/services/gradingService.js"; // FSDP-104
import "../../../css/auth.css";
import "../../../css/admin.css";

const VIEWS = [
  { key: "upcoming", label: "Upcoming" },
  { key: "past", label: "Past" },
  { key: "requests", label: "Private Requests" }, // FSDP-104
];

function beltRange(session) {
  if (!session.minBelt || !session.maxBelt) return "Not set";
  if (session.minBelt.id === session.maxBelt.id) return session.minBelt.name;
  return `${session.minBelt.name} to ${session.maxBelt.name}`;
}

function statusText(session) {
  if (session.status === "cancelled") return "Cancelled";
  if (session.status === "completed") return "Completed";
  if (!session.isUpcoming) return "Past";
  if (session.registrationOpen) return `Open until ${formatShortDate(session.registrationClosesOn)}`;
  return "Applications closed";
}

function defaultCloseDate(gradingDate) {
  const today = todayString();
  const twoWeeksBefore = addDays(gradingDate, -14);
  return twoWeeksBefore < today ? today : twoWeeksBefore;
}

function GradingForm({ centres, belts, onSaved, onCancel }) {
  const today = todayString();
  const [centreId, setCentreId] = useState("");
  const [gradingDate, setGradingDate] = useState("");
  const [startTime, setStartTime] = useState("10:00");
  const [closesOn, setClosesOn] = useState("");
  const [closesTouched, setClosesTouched] = useState(false);
  const [minBeltId, setMinBeltId] = useState("");
  const [maxBeltId, setMaxBeltId] = useState("");
  const [panel, setPanel] = useState({ examinerId: "", panelIds: [] });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const headingRef = useRef(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  function changeDate(value) {
    setGradingDate(value);
    if (!closesTouched && value) setClosesOn(defaultCloseDate(value));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setSaving(true);
    try {
      const session = await createGradingSession({
        centreId: Number(centreId),
        gradingDate,
        startTime,
        registrationClosesOn: closesOn,
        minBeltId: Number(minBeltId),
        maxBeltId: Number(maxBeltId),
        examinerId: panel.examinerId ? Number(panel.examinerId) : null,
        panelIds: panel.panelIds,
      });
      onSaved(session);
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <section className="dojo-form-panel" aria-labelledby="grading-form-title">
      <h2 id="grading-form-title" ref={headingRef} tabIndex={-1}>New Grading Session</h2>
      <form className="auth-form lesson-form" onSubmit={handleSubmit}>
        {error && <p className="form-error" role="alert">{error}</p>}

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
            <DateInput value={gradingDate} min={today} onChange={changeDate} required />
          </label>
          <label>
            Start time
            <input type="time" value={startTime} step={900} onChange={(e) => setStartTime(e.target.value)} required />
          </label>
          <label>
            Applications close
            <DateInput
              value={closesOn}
              min={today}
              max={gradingDate || undefined}
              onChange={(value) => {
                setClosesTouched(true);
                setClosesOn(value);
              }}
              required
            />
          </label>
        </div>
        <span className="form-hint grd-hint">Applications usually close 2 weeks before the grading.</span>

        <div className="grd-belts">
          <label>
            Lowest belt graded
            <select value={minBeltId} onChange={(e) => setMinBeltId(e.target.value)} required>
              <option value="">Choose a belt</option>
              <BeltOptions belts={belts} />
            </select>
          </label>
          <label>
            Highest belt graded
            <select value={maxBeltId} onChange={(e) => setMaxBeltId(e.target.value)} required>
              <option value="">Choose a belt</option>
              <BeltOptions belts={belts} />
            </select>
          </label>
        </div>
        <span className="form-hint grd-hint">The belts students are grading for, from one ladder. For example, 6th Kyu to 3rd Kyu, or Children Kyu 12 Red to Junior Dan.</span>

        <PanelPicker
          date={gradingDate}
          startTime={startTime}
          centreId={centreId}
          examinerId={panel.examinerId}
          panelIds={panel.panelIds}
          onChange={setPanel}
        />

        <div className="button-row form-buttons">
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? "Creating..." : "Create Grading"}
          </button>
          <button type="button" className="link-button" onClick={onCancel}>Cancel</button>
        </div>
      </form>
    </section>
  );
}

function PanelCell({ session }) {
  if (!session.examiner) return <span className="adm-muted">Not decided</span>;
  return (
    <>
      <span className="att-name">{session.examiner.name}</span>
      <span className="att-sub">
        {session.panel.length === 0 ? "Chief examiner" : `Chief, with ${session.panel.map((p) => p.name).join(", ")}`}
      </span>
    </>
  );
}

function SessionsTable({ sessions, view }) {
  if (sessions.length === 0) {
    return <p className="adm-empty">{view === "upcoming" ? "No gradings scheduled yet." : "No past gradings yet."}</p>;
  }
  return (
    <table className="att-table adm-table grd-table">
      <caption className="visually-hidden">{view === "upcoming" ? "Upcoming gradings" : "Past gradings"}</caption>
      <thead>
        <tr>
          <th scope="col">Date</th>
          <th scope="col">Dojo</th>
          <th scope="col">Belts graded</th>
          <th scope="col">Panel</th>
          <th scope="col">Candidates</th>
          <th scope="col">Status</th>
          <th scope="col"><span className="visually-hidden">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        {sessions.map((s) => (
          <tr key={s.id}>
            <td data-label="Date">
              <span className="att-name">{formatShortDate(s.gradingDate)}</span>
              <span className="att-sub">{formatTime(s.startTime)}</span>
            </td>
            <td data-label="Dojo">
              {s.centre.name}
              {s.privateStudent && <span className="att-sub"><span className="grd-private">Private</span> {s.privateStudent.name}</span>}
            </td>
            <td data-label="Belts graded">{beltRange(s) === "Not set" ? <span className="adm-muted">Not set</span> : beltRange(s)}</td>
            <td data-label="Panel"><PanelCell session={s} /></td>
            <td data-label="Candidates">
              {s.candidateCount} {s.candidateCount === 1 ? "candidate" : "candidates"}
              {s.candidateCount > s.applicationCount && (
                <span className="att-sub">{s.candidateCount - s.applicationCount} waiting for instructor approval</span>
              )}
            </td>
            <td data-label="Status">{statusText(s)}</td>
            <td className="lesson-actions">
              <Link to={`/admin/grading/${s.id}`} className="btn btn-outline btn-small">Panel Overview</Link>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function AdminGrading() {
  const [data, setData] = useState(null);
  const [centres, setCentres] = useState([]);
  const [belts, setBelts] = useState([]);
  const [view, setView] = useState("upcoming");
  const [showForm, setShowForm] = useState(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  // FSDP-104: students' private grading requests, and the one being scheduled from the form
  const [requests, setRequests] = useState(null);
  const [requestsError, setRequestsError] = useState("");
  const [scheduling, setScheduling] = useState(null);
  const loadRequests = () => getPrivateGradingRequests().then(setRequests).catch((err) => setRequestsError(err.message));

  function load() {
    return getGradingSessions().then(setData).catch((err) => setError(err.message));
  }

  useEffect(() => {
    load();
    loadRequests(); // FSDP-104
    Promise.all([getCentres(), getBelts()])
      .then(([centreList, beltList]) => {
        setCentres(centreList.filter((c) => c.isActive));
        setBelts(beltList);
      })
      .catch((err) => setError(err.message));
  }, []);

  function handleSaved(session) {
    setShowForm(null);
    setScheduling(null); // FSDP-104
    loadRequests();
    setView("upcoming");
    const told = [session.examiner, ...session.panel].filter(Boolean).length;
    const panelText = told > 0 ? ` The ${told === 1 ? "examiner has" : `${told} panel instructors have`} been emailed.` : "";
    setNotice(
      session.privateStudent
        ? `Private grading set up for ${session.privateStudent.name} on ${formatShortDate(session.gradingDate)} at ${session.centre.name}. They've been emailed to apply and pay.${panelText}`
        : `Grading created for ${formatShortDate(session.gradingDate)} at ${session.centre.name}.${panelText}`
    );
    load();
  }

  const sessions = data ? data[view] : [];
  // FSDP-104: the Requests tab counts its own list
  const countFor = (key) => (key === "requests" ? requests?.length : data?.[key]?.length) || 0;

  return (
    <section className="section">
      <div className="container">
        <PageHeader
          eyebrow="Scheduling · Grading"
          title="Grading Sessions"
          lead="Schedule gradings and their panels, then open one to see every candidate on one page."
          actions={
            !showForm && (
              <div className="button-row">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    setNotice("");
                    setShowForm("group");
                  }}
                >
                  New Grading Session
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => {
                    setNotice("");
                    setScheduling(null); // FSDP-104
                    setShowForm("private");
                  }}
                >
                  New Private Grading
                </button>
              </div>
            )
          }
        />

        {notice && <p className="notice admin-notice" role="status">{notice}</p>}
        {error && <p className="form-error" role="alert">{error}</p>}

        {showForm === "group" && (
          <GradingForm centres={centres} belts={belts} onSaved={handleSaved} onCancel={() => setShowForm(null)} />
        )}
        {showForm === "private" && (
          <PrivateGradingForm
            key={scheduling?.id ?? "new"}
            centres={centres}
            request={scheduling} /* FSDP-104: filled in from a student's request */
            onSaved={handleSaved}
            onCancel={() => { setShowForm(null); setScheduling(null); }}
          />
        )}

        <div className="adm-toolbar">
          <div className="auth-toggle" role="group" aria-label="Gradings to show">
            {VIEWS.map((v) => (
              <button key={v.key} type="button" aria-pressed={view === v.key} onClick={() => setView(v.key)}>
                {v.label}
                {countFor(v.key) > 0 ? ` (${countFor(v.key)})` : ""}
              </button>
            ))}
          </div>
        </div>

        {view === "requests" ? (
          <PrivateGradingRequests /* FSDP-104 */
            requests={requests}
            error={requestsError}
            onChanged={loadRequests}
            onSchedule={(r) => { setNotice(""); setScheduling(r); setShowForm("private"); window.scrollTo({ top: 0, behavior: "smooth" }); }}
          />
        ) : (
          <>
            {!data && !error && <p>Loading...</p>}
            {data && <SessionsTable sessions={sessions} view={view} />}
          </>
        )}
      </div>
    </section>
  );
}
