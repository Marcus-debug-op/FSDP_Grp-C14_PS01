import { useEffect, useState } from "react";
import { getPanelAvailability } from "../../../js/services/adminService.js";
import { formatTime } from "../../../js/utils/formatters.js";

const MAX_MEMBERS = 3;

function busyText(instructor) {
  const c = instructor.conflicts[0];
  if (!c) return "";
  const what = c.kind === "grading" ? "another grading" : c.label;
  const travel = c.travelOnly ? ", too close to travel" : "";
  return `${what} at ${c.centreName}, ${formatTime(c.startTime)} to ${formatTime(c.endTime)}${travel}`;
}

export default function PanelPicker({ date, startTime, centreId, gradingId, examinerId, panelIds, onChange, chiefRequired }) {
  const [state, setState] = useState({ key: "", instructors: null, hours: 3, error: "" });
  const ready = Boolean(date && startTime && centreId);
  const key = ready ? `${date}|${startTime}|${centreId}|${gradingId || ""}` : "";

  useEffect(() => {
    if (!key) return undefined;
    let active = true;
    const timer = setTimeout(() => {
      getPanelAvailability({ date, startTime, centreId, gradingId })
        .then((d) => active && setState({ key, instructors: d.instructors, hours: d.hours, error: "" }))
        .catch((err) => active && setState({ key, instructors: [], hours: 3, error: err.message }));
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [key, date, startTime, centreId, gradingId]);

  const loaded = state.key === key ? state.instructors : null;

  useEffect(() => {
    if (!loaded) return;
    const free = new Set(loaded.filter((i) => i.isFree).map((i) => i.id));
    const keepChief = examinerId && !free.has(Number(examinerId)) ? "" : examinerId;
    const keepMembers = panelIds.filter((id) => free.has(id) && id !== Number(keepChief));
    if (keepChief !== examinerId || keepMembers.length !== panelIds.length) {
      onChange({ examinerId: keepChief, panelIds: keepMembers });
    }
  }, [loaded]);

  if (!ready) {
    return (
      <fieldset className="panel-picker">
        <legend>Grading panel</legend>
        <p className="form-hint">Choose the dojo, date and start time first, so only instructors who are free can be picked.</p>
      </fieldset>
    );
  }

  const free = (loaded || []).filter((i) => i.isFree);
  const busy = (loaded || []).filter((i) => !i.isFree);
  const chiefId = Number(examinerId) || null;
  const members = free.filter((i) => i.id !== chiefId);
  const full = panelIds.length >= MAX_MEMBERS;

  function toggle(id) {
    const next = panelIds.includes(id) ? panelIds.filter((p) => p !== id) : [...panelIds, id];
    onChange({ examinerId, panelIds: next });
  }

  return (
    <fieldset className="panel-picker">
      <legend>Grading panel</legend>
      {state.error && <p className="form-error" role="alert">{state.error}</p>}
      <label>
        Chief examiner{chiefRequired ? "" : " (optional)"}
        <select
          value={examinerId}
          onChange={(e) => onChange({ examinerId: e.target.value, panelIds: panelIds.filter((p) => p !== Number(e.target.value)) })}
          required={chiefRequired}
          disabled={!loaded}
        >
          <option value="">{!loaded ? "Checking who is free..." : chiefRequired ? "Choose the chief examiner" : "Not decided yet"}</option>
          {free.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          {busy.map((i) => <option key={i.id} value={i.id} disabled>{`${i.name} - busy, ${busyText(i)}`}</option>)}
        </select>
        <span className="form-hint">The chief examiner leads the grading and releases the results.</span>
      </label>

      <div className="panel-members" role="group" aria-labelledby="panel-members-label">
        <p id="panel-members-label" className="panel-members-label">
          Other panel members <span className="adm-muted">({panelIds.length} of up to {MAX_MEMBERS})</span>
        </p>
        {!loaded && <p className="form-hint">Checking who is free...</p>}
        {loaded && !chiefId && <p className="form-hint">Pick a chief examiner first.</p>}
        {loaded && chiefId && members.length === 0 && <p className="form-hint">Nobody else is free at this time.</p>}
        {loaded && chiefId && members.length > 0 && (
          <ul className="panel-chips">
            {members.map((i) => {
              const on = panelIds.includes(i.id);
              return (
                <li key={i.id}>
                  <label className={on ? "panel-chip is-on" : "panel-chip"}>
                    <input type="checkbox" checked={on} disabled={!on && full} onChange={() => toggle(i.id)} />
                    <span>{i.name}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        {loaded && busy.length > 0 && (
          <details className="panel-busy">
            <summary>{busy.length} {busy.length === 1 ? "instructor is" : "instructors are"} busy at this time</summary>
            <ul>
              {busy.map((i) => <li key={i.id}><strong>{i.name}</strong>: {busyText(i)}</li>)}
            </ul>
          </details>
        )}
        <span className="form-hint">
          A grading counts as {state.hours} hours. Anyone teaching then, or at another dojo less than 1 hour 30 minutes before or after, can't be picked.
        </span>
      </div>
    </fieldset>
  );
}
