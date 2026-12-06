import { useEffect, useRef, useState } from "react";
import { formatTime } from "../../../js/utils/formatters.js";

function optionText(i) {
  if (i.declined) return `${i.name} - already declined`;
  if (i.isFree && i.suggested) return `${i.name} (suggested)`;
  if (i.isFree) return i.name;
  const c = i.conflicts[0];
  const where = c.travelOnly ? ` at ${c.centreName}, too close to travel` : "";
  return `${i.name} - busy, ${c.label} ${formatTime(c.startTime)} to ${formatTime(c.endTime)}${where}`;
}

export default function OfferRow({ colSpan, prompt, hint, loadInstructors, onOffer, onClose, submitLabel = "Send Offer" }) {
  const [instructors, setInstructors] = useState(null);
  const [instructorId, setInstructorId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const loadRef = useRef(loadInstructors);

  useEffect(() => {
    let active = true;
    loadRef.current()
      .then((list) => {
        if (!active) return;
        setInstructors(list);
        const best = list.find((i) => i.suggested);
        if (best) setInstructorId(String(best.id));
      })
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, []);

  const free = instructors ? instructors.filter((i) => i.isFree && !i.declined) : [];
  const suggested = instructors?.find((i) => i.suggested);
  const chosen = instructors?.find((i) => String(i.id) === instructorId);

  async function submit(event) {
    event.preventDefault();
    if (!instructorId) return setError("Please choose an instructor who is free at that time.");
    setSaving(true);
    setError("");
    try {
      await onOffer(Number(instructorId));
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <tr className="att-detail-row">
      <td colSpan={colSpan}>
        <form className="lesson-cancel offer-row" onSubmit={submit}>
          <p>{prompt}</p>
          {error && <p className="form-error" role="alert">{error}</p>}
          {suggested && (
            <div className="cover-suggest" role="note">
              <span className="cover-suggest-tag">Suggested</span>
              <span className="cover-suggest-name">{suggested.name}</span>
              <span className="cover-suggest-why">{suggested.fit.reasons.join(" · ")}</span>
              {instructorId !== String(suggested.id) && (
                <button type="button" className="link-button" onClick={() => setInstructorId(String(suggested.id))}>
                  Pick {suggested.name.split(" ").slice(-1)[0]}
                </button>
              )}
            </div>
          )}
          <label>
            Instructor
            <select value={instructorId} onChange={(e) => setInstructorId(e.target.value)} disabled={!instructors}>
              <option value="">{!instructors ? "Checking who is free..." : `Choose an instructor (${free.length} free)`}</option>
              {(instructors || []).map((i) => (
                <option key={i.id} value={i.id} disabled={!i.isFree || i.declined}>{optionText(i)}</option>
              ))}
            </select>
            {chosen?.fit && chosen !== suggested && <span className="form-hint">{chosen.fit.reasons.join(" · ")}</span>}
            {hint && <span className="form-hint">{hint}</span>}
          </label>
          <div className="card-actions">
            <button type="submit" className="btn btn-primary btn-small" disabled={saving || !instructors}>
              {saving ? "Sending..." : submitLabel}
            </button>
            <button type="button" className="link-button" onClick={onClose}>Close</button>
          </div>
        </form>
      </td>
    </tr>
  );
}
