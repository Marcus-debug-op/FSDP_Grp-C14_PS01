import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { getGradingPanel, setGradingPanel } from "../../../js/services/adminService.js";
import { formatShortDate, formatTime } from "../../../js/utils/formatters.js";
import useAutoRefresh from "../../../js/hooks/useAutoRefresh.js";
import PageHeader from "../../components/admin/PageHeader.jsx";
import PanelPicker from "../../components/admin/PanelPicker.jsx";
import GradingPanelOverview from "../../components/GradingPanelOverview.jsx";
import "../../../css/auth.css";
import "../../../css/admin.css";

function sessionLead(session) {
  const parts = [session.centre.name, formatTime(session.startTime)];
  if (session.minBelt && session.maxBelt) {
    parts.push(
      session.minBelt.id === session.maxBelt.id
        ? `Grading for ${session.minBelt.name}`
        : `Grading for ${session.minBelt.name} to ${session.maxBelt.name}`
    );
  }
  parts.push(session.registrationOpen ? `Applications close ${formatShortDate(session.registrationClosesOn)}` : "Applications closed");
  return parts.join(" · ");
}

function EditPanel({ session, onSaved, onCancel }) {
  const [panel, setPanel] = useState({
    examinerId: session.examiner ? String(session.examiner.id) : "",
    panelIds: session.panel.map((p) => p.id),
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const updated = await setGradingPanel(session.id, {
        examinerId: panel.examinerId ? Number(panel.examinerId) : null,
        panelIds: panel.panelIds,
      });
      onSaved(updated);
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <section className="dojo-form-panel" aria-labelledby="edit-panel-title">
      <h2 id="edit-panel-title">Grading Panel</h2>
      <form className="auth-form lesson-form" onSubmit={save}>
        {error && <p className="form-error" role="alert">{error}</p>}
        <PanelPicker
          date={session.gradingDate}
          startTime={session.startTime}
          centreId={session.centre.id}
          gradingId={session.id}
          examinerId={panel.examinerId}
          panelIds={panel.panelIds}
          onChange={setPanel}
          chiefRequired
        />
        <span className="form-hint">Anyone added or removed is emailed.</span>
        <div className="button-row form-buttons">
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? "Saving..." : "Save Panel"}</button>
          <button type="button" className="link-button" onClick={onCancel}>Cancel</button>
        </div>
      </form>
    </section>
  );
}

export default function AdminGradingApplications() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState("");

  const load = useCallback(() => getGradingPanel(id).then(setData), [id]);

  useEffect(() => {
    setData(null);
    setError("");
    load().catch((err) => setError(err.message));
  }, [load]);

  useAutoRefresh(() => {
    if (!editing) load().catch(() => {});
  });

  if (error && !data) {
    return (
      <section className="section">
        <div className="container">
          <Link to="/admin/grading" className="adm-link adm-back">Back to gradings</Link>
          <p className="form-error" role="alert">{error}</p>
        </div>
      </section>
    );
  }

  if (!data) {
    return (
      <section className="section"><div className="container"><p>Loading...</p></div></section>
    );
  }

  const { session } = data;

  return (
    <section className="section">
      <div className="container">
        <Link to="/admin/grading" className="adm-link adm-back">Back to gradings</Link>
        <PageHeader
          eyebrow={session.privateStudent ? "Grading · Private" : "Grading · Panel overview"}
          title={`${formatShortDate(session.gradingDate)} Grading`}
          lead={sessionLead(session)}
          actions={
            session.isUpcoming && !editing && (
              <button type="button" className="btn btn-outline" onClick={() => { setNotice(""); setEditing(true); }}>
                {session.examiner ? "Edit Panel" : "Choose Panel"}
              </button>
            )
          }
        />

        {notice && <p className="notice admin-notice" role="status">{notice}</p>}
        {session.privateNote && <p className="notice">Note to the student: {session.privateNote}</p>}

        {editing && (
          <EditPanel
            session={session}
            onCancel={() => setEditing(false)}
            onSaved={(updated) => {
              setEditing(false);
              setData({ ...data, session: updated });
              setNotice("Panel saved. Anyone added or removed has been emailed.");
            }}
          />
        )}

        <GradingPanelOverview data={data} role="admin" />
      </div>
    </section>
  );
}
