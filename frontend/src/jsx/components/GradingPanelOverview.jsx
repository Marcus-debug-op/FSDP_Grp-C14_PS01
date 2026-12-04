import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { colourHex } from "../../js/utils/beltFormat.js";
import { formatShortDate } from "../../js/utils/formatters.js";
import "../../css/grading-panel.css";

const STATUSES = [
  { key: "all", label: "All" },
  { key: "pending", label: "Waiting approval" },
  { key: "approved", label: "Approved" },
  { key: "assessed", label: "Assessed" },
];

const STATUS_LABEL = {
  pending: "Waiting for instructor approval",
  approved: "Approved, not assessed yet",
  assessed: "Assessed",
  rejected: "Rejected",
};

const SHORT_STATUS = { pending: "Waiting approval", approved: "To assess", assessed: "Assessed", rejected: "Rejected" };

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function initials(name) {
  return name.split(/\s+/).filter(Boolean).slice(-2).map((p) => p[0]).join("").toUpperCase();
}

function progressText(have, need, unit, units) {
  return need === 0 ? plural(have, unit, units) : `${have} of ${need}`;
}

function cardFact(p, one, many) {
  return p.need === 0 ? plural(p.have, one, many) : `${p.have} of ${p.need} ${many}`;
}

function ResultChip({ assessment }) {
  if (!assessment) return null;
  if (assessment.status !== "submitted") return <span className="gp-chip gp-chip-draft">Draft</span>;
  const label = { pass: "Pass", fail: "Fail", deferred: "Deferred" }[assessment.result] || assessment.result;
  return <span className={`gp-chip gp-chip-${assessment.result}`}>{label}</span>;
}

function CandidateCard({ candidate, selected, onSelect }) {
  const c = candidate;
  return (
    <li data-candidate={c.id}>
      <button
        type="button"
        className={selected ? "gp-card is-selected" : "gp-card"}
        aria-pressed={selected}
        onClick={() => onSelect(c.id)}
      >
        <span className="gp-avatar" style={{ "--belt": colourHex(c.targetBelt.colour) }} aria-hidden="true">
          {initials(c.student.name)}
        </span>
        <span className="gp-card-main">
          <span className="gp-card-name">{c.student.name}</span>
          <span className="gp-card-belt">{c.currentBelt || "No belt"} to {c.targetBelt.name}</span>
          <span className="gp-card-facts">
            {cardFact(c.classes, "class", "classes")} · {cardFact(c.months, "month", "months")} at belt
          </span>
          <span className="gp-card-tags">
            <span className={`gp-status gp-status-${c.status}`}>{SHORT_STATUS[c.status]}</span>
            <ResultChip assessment={c.assessment} />
            {!c.eligible && <span className="gp-flag">Not eligible</span>}
          </span>
        </span>
      </button>
    </li>
  );
}

function Detail({ candidate, role, gradingId, canAssess, onClose, headingRef }) {
  const c = candidate;
  return (
    <div className="gp-detail-inner">
      <div className="gp-detail-head">
        <span className="gp-avatar gp-avatar-lg" style={{ "--belt": colourHex(c.targetBelt.colour) }} aria-hidden="true">
          {initials(c.student.name)}
        </span>
        <div>
          <h2 ref={headingRef} tabIndex={-1}>{c.student.name}</h2>
          <p className="gp-detail-sub">
            {c.student.homeDojo || "No home dojo"}
            {c.student.email ? ` · ${c.student.email}` : ""}
          </p>
        </div>
        <button type="button" className="gp-close" onClick={onClose} aria-label="Close details">
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>

      <p className={`gp-status gp-status-${c.status} gp-status-lg`}>{STATUS_LABEL[c.status]}</p>

      <section className="gp-block" aria-label="Eligibility">
        {c.eligible ? (
          <p className="gp-eligible">Meets every requirement for {c.targetBelt.name}.</p>
        ) : (
          <>
            <p className="gp-not-eligible">Doesn't meet every requirement:</p>
            <ul className="gp-reasons">{c.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          </>
        )}
      </section>

      <dl className="gp-facts">
        <div><dt>Grading for</dt><dd>{c.targetBelt.name}</dd></div>
        <div><dt>Current belt</dt><dd>{c.currentBelt || "None recorded"}</dd></div>
        <div><dt>Classes since belt</dt><dd>{progressText(c.classes.have, c.classes.need, "class", "classes")}</dd></div>
        <div><dt>Months at belt</dt><dd>{progressText(c.months.have, c.months.need, "month")}</dd></div>
        <div><dt>Membership on the day</dt><dd>{c.membershipActive ? "Active" : "Not active"}</dd></div>
        {c.ladder === "children" && (
          <div><dt>Age on the day</dt><dd>{c.ageOnGradingDate ?? "Not recorded"}</dd></div>
        )}
        <div><dt>Applied</dt><dd>{formatShortDate(c.appliedOn)}</dd></div>
        <div>
          <dt>Instructor approval</dt>
          <dd>{c.instructorApproval ? `${c.instructorApproval.by}, ${formatShortDate(c.instructorApproval.on)}` : "Not yet"}</dd>
        </div>
      </dl>

      <section className="gp-block" aria-labelledby="gp-assess-title">
        <h3 id="gp-assess-title">Assessment</h3>
        {!c.assessment && <p className="gp-muted">Not started.</p>}
        {c.assessment && (
          <>
            <p className="gp-assess-line">
              <ResultChip assessment={c.assessment} />
              <span>
                {c.assessment.status === "submitted" ? "Signed" : "Started"} by {c.assessment.assessedBy}
                {c.assessment.signedAt ? `, ${c.assessment.signedAt.slice(11)} on ${formatShortDate(c.assessment.signedAt.slice(0, 10))}` : ""}
              </span>
            </p>
            {c.assessment.feedback && <blockquote className="gp-feedback">{c.assessment.feedback}</blockquote>}
            {c.assessment.status === "submitted" && (
              <p className="gp-muted">{c.assessment.released ? "Result released to the student." : "Result not released yet."}</p>
            )}
          </>
        )}
      </section>

      <div className="gp-detail-actions">
        {role === "admin" && (
          <Link to={`/admin/students/${c.student.id}`} className="btn btn-outline btn-small">Open student record</Link>
        )}
        {role === "instructor" && canAssess && c.status !== "pending" && (
          <Link to={`/instructor/gradings/${gradingId}/assess`} className="btn btn-primary btn-small">
            {c.assessment?.status === "submitted" ? "View on grading sheet" : "Assess"}
          </Link>
        )}
      </div>
    </div>
  );
}

export default function GradingPanelOverview({ data, role, canAssess = false }) {
  const { session, candidates, counts } = data;
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [belt, setBelt] = useState("");
  const [selectedId, setSelectedId] = useState(null);
  const headingRef = useRef(null);
  const lastCardRef = useRef(null);

  const belts = useMemo(() => {
    const map = new Map();
    for (const c of candidates) map.set(c.targetBelt.id, c.targetBelt.name);
    return [...map.entries()];
  }, [candidates]);

  const shown = candidates.filter((c) => {
    if (status !== "all" && c.status !== status) return false;
    if (belt && String(c.targetBelt.id) !== belt) return false;
    const q = query.trim().toLowerCase();
    return !q || c.student.name.toLowerCase().includes(q);
  });

  const selected = candidates.find((c) => c.id === selectedId) || null;

  useEffect(() => {
    if (!selectedId) return undefined;
    headingRef.current?.focus();
    const onKey = (e) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [selectedId]);

  function select(id) {
    lastCardRef.current = id;
    setSelectedId(id === selectedId ? null : id);
  }

  function close() {
    const id = lastCardRef.current;
    setSelectedId(null);
    requestAnimationFrame(() => document.querySelector(`[data-candidate="${id}"] button`)?.focus());
  }

  const panelNames = [session.examiner, ...(session.panel || [])].filter(Boolean);

  return (
    <div className="gp">
      <div className="gp-panel-strip">
        <span className="gp-strip-label">Panel</span>
        {panelNames.length === 0 && <span className="gp-muted">Not decided yet</span>}
        {panelNames.map((p, i) => (
          <span key={p.id} className={i === 0 ? "gp-person is-chief" : "gp-person"}>
            {p.name}
            {i === 0 && <span className="gp-person-role">Chief</span>}
          </span>
        ))}
        {session.privateStudent && <span className="grd-private">Private grading for {session.privateStudent.name}</span>}
      </div>

      <ul className="gp-stats" aria-label="Grading progress">
        <li><strong>{counts.total}</strong><span>Candidates</span></li>
        <li><strong>{counts.pending}</strong><span>Waiting approval</span></li>
        <li><strong>{counts.approved}</strong><span>Approved</span></li>
        <li className="is-key"><strong>{counts.assessed}<small> of {counts.approved}</small></strong><span>Assessed</span></li>
        <li><strong>{counts.left}</strong><span>Left to assess</span></li>
      </ul>

      <div className="gp-toolbar">
        <label className="gp-search">
          <span className="visually-hidden">Search candidates</span>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name" />
        </label>
        <div className="gp-seg" role="group" aria-label="Show candidates">
          {STATUSES.map((s) => (
            <button key={s.key} type="button" aria-pressed={status === s.key} onClick={() => setStatus(s.key)}>
              {s.label}
            </button>
          ))}
        </div>
        {belts.length > 1 && (
          <label className="gp-belt">
            <span className="visually-hidden">Grading for</span>
            <select value={belt} onChange={(e) => setBelt(e.target.value)}>
              <option value="">Every belt</option>
              {belts.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
        )}
      </div>

      {candidates.length === 0 ? (
        <p className="gp-empty">Nobody has applied for this grading yet.</p>
      ) : (
        <div className={selected ? "gp-body has-detail" : "gp-body"}>
          <div className="gp-list-wrap">
            <p className="gp-count" aria-live="polite">
              Showing {shown.length} of {plural(candidates.length, "candidate")}
            </p>
            {shown.length === 0 ? (
              <p className="gp-empty">No candidates match.</p>
            ) : (
              <ul className="gp-list">
                {shown.map((c) => (
                  <CandidateCard key={c.id} candidate={c} selected={c.id === selectedId} onSelect={select} />
                ))}
              </ul>
            )}
          </div>
          {selected && <div className="gp-backdrop" onClick={close} aria-hidden="true"></div>}
          {selected && (
            <aside className="gp-detail" aria-label={`${selected.student.name} details`}>
              <Detail
                candidate={selected}
                role={role}
                gradingId={session.id}
                canAssess={canAssess}
                onClose={close}
                headingRef={headingRef}
              />
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
