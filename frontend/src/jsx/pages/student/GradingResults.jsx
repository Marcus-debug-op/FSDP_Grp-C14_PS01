import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import ProgressLayout from "../../components/student/ProgressLayout.jsx";
import { getMyResults } from "../../../js/services/gradingService.js";
import { colourHex, formatDate } from "../../../js/utils/beltFormat.js";
import "../../../css/grading.css";
import "../../../css/grading-results.css";

// the student's grading results and examiner feedback.
// A result shows as "Awaiting release" until an admin or the chief examiner releases it.

const OUTCOME = {
  pass: { title: "Passed", cls: "is-pass", icon: <CheckIcon /> },
  fail: { title: "Not passed this time", cls: "is-fail", icon: <RetryIcon /> },
  deferred: { title: "Deferred", cls: "is-deferred", icon: <PauseIcon /> },
};

export default function GradingResults() {
  const [results, setResults] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    getMyResults().then((data) => setResults(data.results)).catch((err) => setError(err.message));
  }, []);

  return (
    <ProgressLayout title="Grading results" subtitle="Your result and the examiner's feedback for each grading, once released.">
      <Body results={results} error={error} />
    </ProgressLayout>
  );
}

function Body({ results, error }) {
  if (error) return <p className="prog-alert" role="alert">{error}</p>;
  if (!results) return <p className="prog-loading" aria-live="polite">Loading your results…</p>;

  if (results.length === 0) {
    return (
      <article className="prog-card">
        <h2 className="prog-card-title">No results yet</h2>
        <p className="prog-muted">
          After you're assessed at a grading, your result appears here once it's released. You'll get an email too.
        </p>
        <Link to="/grading" className="prog-btn">Go to Grading</Link>
      </article>
    );
  }

  // Awaiting-release cards on top, then the newest released result in full, then older ones folded.
  const pending = results.filter((r) => !r.released);
  const [latest, ...earlier] = results.filter((r) => r.released);
  return (
    <>
      {pending.map((r) => <ResultCard key={r.applicationId} result={r} />)}
      {latest && <ResultCard result={latest} featured />}
      {earlier.length > 0 && (
        <section className="gres-earlier" aria-labelledby="gres-earlier-title">
          <h2 id="gres-earlier-title" className="prog-label gres-earlier-title">Earlier gradings</h2>
          {earlier.map((r) => <ResultCard key={r.applicationId} result={r} />)}
        </section>
      )}
    </>
  );
}

function ResultCard({ result, featured = false }) {
  const meta = [`${result.belt.name} grading`, formatDate(result.gradingDate), result.centreName]
    .filter(Boolean).join(" · ");

  // Not released: the server sent no result or feedback, so there is nothing to leak here.
  if (!result.released) {
    return (
      <article className="prog-card grad-status gres-card is-pending">
        <Header icon={<ClockIcon />} iconCls="" title="Awaiting release" meta={meta} belt={result.belt} />
        <p className="gres-note">
          Your examiner has submitted your assessment{result.assessedOn ? ` (${formatDate(result.assessedOn)})` : ""}.
          You'll get an email and a notice as soon as the result is released.
        </p>
      </article>
    );
  }

  const outcome = OUTCOME[result.result] || { title: "Result released", cls: "", icon: <CheckIcon /> };
  const feedback = (
    <>
      <blockquote>{result.feedback || "No written feedback was given."}</blockquote>
      {result.examinerName && <p className="gres-examiner">— {result.examinerName}, examiner</p>}
    </>
  );

  return (
    <article className={`prog-card grad-status gres-card ${outcome.cls}`}>
      <Header icon={outcome.icon} iconCls={outcome.cls} title={outcome.title} meta={meta} belt={result.belt} />

      {result.result === "pass" && (
        <p className="gres-promo">
          Promoted to <strong>{result.belt.name}</strong> from {formatDate(result.gradingDate)}, and added to your belt history.
          {featured && <> <Link to="/belt-progress">See My Belt →</Link></>}
        </p>
      )}

      {/* Latest result shows feedback in full; older ones fold it away to keep the page short. */}
      {featured ? (
        <figure className="gres-feedback">
          <figcaption className="prog-label">Examiner's feedback</figcaption>
          {feedback}
        </figure>
      ) : (
        <details className="gres-feedback gres-more">
          <summary className="prog-label">Examiner's feedback</summary>
          {feedback}
        </details>
      )}

      <p className="gres-foot">
        <span>Released {formatDate(result.releasedOn)}</span>
        {featured && result.result !== "pass" && <Link to="/grading">See what you need for your next grading →</Link>}
      </p>
    </article>
  );
}

// Same layout as the Grading page's status row: icon, headline, belt chip.
function Header({ icon, iconCls, title, meta, belt }) {
  return (
    <div className="grad-status-main">
      <span className={`grad-status-icon ${iconCls}`} aria-hidden="true">{icon}</span>
      <div className="grad-status-text">
        <h2 className="grad-status-title">{title}</h2>
        <p className="prog-muted">{meta}</p>
      </div>
      <div className="grad-belts">
        <span className="grad-belt is-next" style={{ "--belt": colourHex(belt.colour) }}>
          <span className="grad-belt-dot" aria-hidden="true" />
          {belt.name}
        </span>
      </div>
    </div>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor"
      strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}
function ClockIcon() {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor"
      strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5v4.8l3 1.8" />
    </svg>
  );
}
function RetryIcon() {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor"
      strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 12a8 8 0 1 0 2.4-5.7" />
      <path d="M4 4v4.5h4.5" />
    </svg>
  );
}
function PauseIcon() {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor"
      strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
      <path d="M9 7v10M15 7v10" />
    </svg>
  );
}
