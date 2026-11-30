// days to the next grading, and "Apply now" once every requirement is met.
// Reads GET /api/grading/eligibility (same data as the Grading page), so the two never disagree.
import { Link } from "react-router-dom";
import { formatDate } from "../../../js/utils/beltFormat.js";

const DEAD_APPLICATION = ["withdrawn", "rejected"]; // same rule as gradingController

// True when the student already has an application for this grading (also used by the dashboard headline).
export const hasLiveApplication = (grading) =>
  Boolean(grading?.application && !DEAD_APPLICATION.includes(grading.application.status));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const fmtMoney = (cents) => (cents / 100).toLocaleString("en-SG", { style: "currency", currency: "SGD" });

// "Sat, 20 Dec 2026" from "2026-12-20"; built from parts so the browser's timezone can't shift the day.
function longDate(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-SG", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

export default function GradingCountdown({ grading, memberActive = true }) {
  if (!grading?.profileReady || grading.atHighestBelt || !grading.nextBelt) return null;

  const { nextGrading: session, application, nextBelt } = grading;
  const applied = hasLiveApplication(grading);
  // A grading this student can apply for, or already has.
  const live = Boolean(session && (session.registrationOpen || applied));

  return (
    <div className="gcd">
      {live ? <Countdown session={session} application={applied ? application : null} /> : <NoGrading session={session} nextBelt={nextBelt} />}
      <Checklist progress={grading.progress} />
      <Action grading={grading} applied={applied} live={live} memberActive={memberActive} />
    </div>
  );
}

function Countdown({ session, application }) {
  const days = session.daysToGrading;
  const label = days === 0 ? "Grading day" : `${days === 1 ? "day" : "days"} until ${application ? "your" : "the next"} grading`;
  const deadline = application
    ? `Applied ${formatDate(application.appliedOn)}`
    : session.daysToDeadline === 0
      ? "Applications close today"
      : `Apply by ${formatDate(session.registrationClosesOn)} · ${plural(session.daysToDeadline, "day")} left`;

  return (
    <div className="gcd-head">
      <p className="gcd-count">
        <strong>{days === 0 ? "Today" : days}</strong>
        <span>{label}</span>
      </p>
      <div className="gcd-when">
        <p className="gcd-date">{[longDate(session.gradingDate), session.centreName].filter(Boolean).join(" · ")}</p>
        <p className={application ? "gcd-deadline is-applied" : "gcd-deadline"}>{deadline}</p>
      </div>
    </div>
  );
}

function NoGrading({ session, nextBelt }) {
  return (
    <p className="gcd-none">
      {session
        ? `Registration for the ${formatDate(session.gradingDate)} grading closed on ${formatDate(session.registrationClosesOn)}. The next date will show here once it's scheduled.`
        : `No grading is scheduled for ${nextBelt.name} yet. The date will show here once it is.`}
    </p>
  );
}

// The two requirements that gate eligibility, in the same met/unmet wording as
// the Grading page. Training hours aren't a row: belt_ranks sets no target for
// them, so they never decide whether a student can grade.
function Checklist({ progress }) {
  if (!progress) return null;
  const { classes, timeAtBelt } = progress;

  const rows = [
    {
      label: "Classes",
      value: classes.required ? `${classes.attended}/${classes.required}` : String(classes.attended),
      met: classes.met,
      note: !classes.required
        ? "No minimum"
        : classes.met ? "Met" : `${plural(classes.remaining, "class", "classes")} to go`,
    },
    {
      label: "Time at belt",
      value: timeAtBelt.requiredMonths
        ? `${timeAtBelt.months}/${timeAtBelt.requiredMonths}`
        : plural(timeAtBelt.months, "month"),
      met: timeAtBelt.met,
      note: !timeAtBelt.requiredMonths
        ? "No minimum for this grade"
        : timeAtBelt.met ? "Met" : `${plural(timeAtBelt.remainingMonths, "month")} to go`,
    },
  ];

  return (
    <ul className="gcd-check">
      {rows.map((row) => (
        <li key={row.label} className={row.met ? "gcd-check-row is-met" : "gcd-check-row"}>
          <span className="gcd-check-icon" aria-hidden="true">{row.met ? <CheckIcon /> : <ClockIcon />}</span>
          <span className="gcd-check-label">{row.label}</span>
          <strong className="gcd-check-value">{row.value}</strong>
          {/* The note states met/unmet in words, so the icon stays decorative. */}
          <span className="gcd-check-note">{row.note}</span>
        </li>
      ))}
    </ul>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor"
      strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor"
      strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5v4.8l3 1.8" />
    </svg>
  );
}

// The button only shows when the server's canApply is true; the Grading page still re-checks before payment.
function Action({ grading, applied, live, memberActive }) {
  const { canApply, eligible, fee } = grading;

  if (applied) return <Link to="/grading" className="btn btn-outline btn-small gcd-btn">View application</Link>;

  if (canApply && memberActive) {
    return (
      <div className="gcd-action">
        <Link to="/grading" className="btn btn-primary btn-small gcd-btn">Apply now</Link>
        <span className="gcd-note">Exam fee {fmtMoney(fee.amountCents)}, paid on the next page.</span>
      </div>
    );
  }

  let note = null;
  if (canApply) note = "Your membership needs to be active before you can apply.";
  else if (eligible && live && !fee) note = "Applications for this grading aren't open yet. Please ask the front desk.";
  else if (eligible && !live) note = "You meet every requirement. You can apply once the next grading is scheduled.";
  return note ? <p className="gcd-note">{note}</p> : null;
}
