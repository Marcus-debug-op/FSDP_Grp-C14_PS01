import { useState } from "react";
import { saveAssessmentSheet } from "../../js/services/instructorService.js";
import SignaturePad from "./SignaturePad.jsx";

const READY_LABEL = { ready: "Ready", not_yet: "Not yet", top_belt: "Highest belt", no_profile: "No belt" };

const gradeOf = (c) => `${c.currentBelt || "No belt"} to ${c.nextBelt || "–"}`;
const isSubmitted = (c) => c.assessment?.status === "submitted";
const resultOf = (c) => c.assessment?.result ?? null;

// The grading sheet: every candidate in one table, for big gradings. Pass or
// Fail is clicked straight in the table and saved as a draft at once. Tick rows
// to pass or fail many together. One signature at the bottom submits everyone
// graded. Clicking a name opens that candidate's full 1-on-1 form instead.
export default function GradingSheet({ gradingId, candidates, canAssess, onChange, onOpen }) {
  const [search, setSearch] = useState("");
  const [grade, setGrade] = useState("all");
  const [selected, setSelected] = useState(() => new Set());
  // Feedback being typed, by application id, until it's saved on leaving the box.
  const [typing, setTyping] = useState({});
  const [saving, setSaving] = useState(false);
  const [signature, setSignature] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const grades = [...new Set(candidates.map(gradeOf))].sort();
  const term = search.trim().toLowerCase();
  const shown = candidates.filter((c) =>
    (grade === "all" || gradeOf(c) === grade) && (!term || c.fullName.toLowerCase().includes(term)));
  const editable = shown.filter((c) => !isSubmitted(c));

  const passCount = candidates.filter((c) => resultOf(c) === "pass").length;
  const failCount = candidates.filter((c) => resultOf(c) === "fail").length;
  const submittedCount = candidates.filter(isSubmitted).length;
  // Graded but not submitted yet: what "Sign and submit" sends.
  const toSubmit = candidates.filter((c) => !isSubmitted(c) && resultOf(c));
  const failsWithoutFeedback = toSubmit.filter((c) => c.assessment.result === "fail" && !(c.assessment.feedback || "").trim());

  // Saves drafts for some candidates. Each keeps its own feedback and any
  // signature from the 1-on-1 form; `changes` overrides result or feedback.
  async function saveDrafts(list, changes) {
    if (!canAssess || list.length === 0) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const items = list.map((c) => ({
        applicationId: c.applicationId,
        result: resultOf(c),
        feedback: c.assessment?.feedback ?? "",
        signature: c.assessment?.signature ?? null,
        ...changes(c),
      }));
      onChange(await saveAssessmentSheet(gradingId, { items, submit: false }));
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setSaving(false);
    }
  }

  // Clicking the chosen result again clears it.
  const setResult = (c, value) => saveDrafts([c], () => ({ result: resultOf(c) === value ? null : value }));

  async function saveFeedback(c) {
    if (!(c.applicationId in typing)) return;
    const text = typing[c.applicationId];
    if (text.trim() !== (c.assessment?.feedback ?? "").trim()) {
      await saveDrafts([c], () => ({ feedback: text }));
    }
    setTyping(({ [c.applicationId]: _done, ...rest }) => rest);
  }

  async function bulk(value) {
    const list = editable.filter((c) => selected.has(c.applicationId));
    if (await saveDrafts(list, () => ({ result: value }))) setSelected(new Set());
  }

  async function submitAll() {
    if (!signature) return setError("Sign in the box before submitting.");
    if (failsWithoutFeedback.length > 0) {
      return setError(`Add feedback for every Fail first: ${failsWithoutFeedback.map((c) => c.fullName).join(", ")}.`);
    }
    if (!window.confirm(`Sign and submit ${toSubmit.length} assessment${toSubmit.length === 1 ? "" : "s"}? They can't be changed after this.`)) return;
    setSaving(true);
    setError("");
    try {
      const items = toSubmit.map((c) => ({ applicationId: c.applicationId, result: c.assessment.result, feedback: c.assessment.feedback ?? "" }));
      onChange(await saveAssessmentSheet(gradingId, { items, signature, submit: true }));
      setNotice(`${items.length} assessment${items.length === 1 ? "" : "s"} signed and submitted.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  function toggle(id) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  const allTicked = editable.length > 0 && editable.every((c) => selected.has(c.applicationId));
  const tickAll = () => setSelected(allTicked ? new Set() : new Set(editable.map((c) => c.applicationId)));
  const tickedCount = editable.filter((c) => selected.has(c.applicationId)).length;

  return (
    <div className="sheet">
      <ul className="stats roster-stats sheet-stats">
        <li><strong>{candidates.length}</strong><span>Candidates</span></li>
        <li className="stat-ready"><strong>{passCount}</strong><span>Pass</span></li>
        <li className="stat-not-yet"><strong>{failCount}</strong><span>Fail</span></li>
        <li><strong>{candidates.length - passCount - failCount}</strong><span>Not graded</span></li>
        <li><strong>{submittedCount}</strong><span>Submitted</span></li>
      </ul>

      <div className="filters sheet-tools">
        <label>
          Name
          <input type="search" value={search} placeholder="Search by name" onChange={(e) => setSearch(e.target.value)} />
        </label>
        <label>
          Grading
          <select value={grade} onChange={(e) => setGrade(e.target.value)}>
            <option value="all">All belts</option>
            {grades.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
        </label>
        {canAssess && (
          <div className="sheet-bulk">
            <span aria-live="polite">{tickedCount} ticked</span>
            <button type="button" className="btn btn-outline btn-small" disabled={saving || tickedCount === 0} onClick={() => bulk("pass")}>Pass ticked</button>
            <button type="button" className="btn btn-outline btn-small" disabled={saving || tickedCount === 0} onClick={() => bulk("fail")}>Fail ticked</button>
          </div>
        )}
      </div>

      {error && <p className="form-error" role="alert">{error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}

      <div className="sheet-scroll">
        <table className="sheet-table">
          <thead>
            <tr>
              <th scope="col" className="sheet-tick">
                {canAssess && <input type="checkbox" checked={allTicked} onChange={tickAll} aria-label="Tick every candidate shown" />}
              </th>
              <th scope="col">Name</th>
              <th scope="col">Grading</th>
              <th scope="col">Ready</th>
              <th scope="col">Result</th>
              <th scope="col">Feedback (needed for a Fail)</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr><td colSpan={7} className="sheet-empty">No candidates match these filters.</td></tr>
            )}
            {shown.map((c) => {
              const locked = isSubmitted(c) || !canAssess;
              const result = resultOf(c);
              const feedback = typing[c.applicationId] ?? c.assessment?.feedback ?? "";
              const needsFeedback = result === "fail" && !feedback.trim();
              return (
                <tr key={c.applicationId} className={result ? `is-${result}` : undefined}>
                  <td className="sheet-tick">
                    {!locked && (
                      <input type="checkbox" checked={selected.has(c.applicationId)} onChange={() => toggle(c.applicationId)} aria-label={`Tick ${c.fullName}`} />
                    )}
                  </td>
                  <th scope="row">
                    <button type="button" className="sheet-name" onClick={() => onOpen(c.applicationId)}>{c.fullName}</button>
                  </th>
                  <td>{gradeOf(c)}</td>
                  <td>
                    <span className={`sheet-ready sheet-ready-${c.status}`}>{READY_LABEL[c.status] || c.status}</span>
                  </td>
                  <td>
                    <div className="sheet-result" role="group" aria-label={`Result for ${c.fullName}`}>
                      {["pass", "fail"].map((value) => (
                        <button
                          key={value}
                          type="button"
                          className={`sheet-result-${value}${result === value ? " is-selected" : ""}`}
                          aria-pressed={result === value}
                          disabled={locked || saving}
                          onClick={() => setResult(c, value)}
                        >
                          {value === "pass" ? "Pass" : "Fail"}
                        </button>
                      ))}
                    </div>
                  </td>
                  <td>
                    <input
                      type="text"
                      className={`sheet-feedback${needsFeedback ? " is-missing" : ""}`}
                      value={feedback}
                      maxLength={2000}
                      placeholder={result === "fail" ? "Required for a Fail" : "Optional"}
                      disabled={locked}
                      aria-label={`Feedback for ${c.fullName}`}
                      onChange={(e) => setTyping((t) => ({ ...t, [c.applicationId]: e.target.value }))}
                      onBlur={() => saveFeedback(c)}
                    />
                  </td>
                  <td className="sheet-status">
                    {isSubmitted(c) ? `Submitted${c.assessment.assessedBy ? ` by ${c.assessment.assessedBy}` : ""}`
                      : c.assessment ? "Draft" : "Not started"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="trends-note">
        Showing {shown.length} of {candidates.length}. Every click saves as a draft straight away. Click a name for the full form.
      </p>

      {canAssess && toSubmit.length > 0 && (
        <div className="sheet-submit">
          <h2 className="trends-heading">Sign and submit</h2>
          <p className="trends-note">
            {toSubmit.length === 1
              ? "Signing submits the 1 candidate you've given a Pass or Fail."
              : `Signing submits the ${toSubmit.length} candidates you've given a Pass or Fail, all with this one signature.`}
            {" "}Candidates you haven't graded yet aren't submitted, so you can finish them later.
          </p>
          <SignaturePad onChange={setSignature} disabled={saving} />
          <div className="offer-actions assess-actions">
            <button type="button" className="btn btn-primary" disabled={saving} onClick={submitAll}>
              {saving ? "Saving..." : `Sign and submit ${toSubmit.length}`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
