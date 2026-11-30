import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { getStudentProgress, getStudentAttendance } from "../../../js/services/instructorService.js";
import { formatTime } from "../../../js/utils/formatters.js";
import InstructorNavbar from "../../components/InstructorNavbar.jsx";
import BackButton from "../../components/BackButton.jsx";
import ReadinessRow from "../../components/ReadinessRow.jsx";
import "../../../css/auth.css";
import "../../../css/instructor.css";

const LESSON_STATUS = {
  present: "Present",
  late: "Late",
  absent: "Absent",
  excused: "Excused",
  not_marked: "Not marked",
};

// "2026-11-06" -> "Fri 6 Nov"
function shortDay(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-SG", { weekday: "short", day: "numeric", month: "short" });
}

function longDay(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-SG", { day: "numeric", month: "long", year: "numeric" });
}

// Sentence comparing the last 4 weeks with the 4 before.
function trendText({ recent, previous, droppedOff }) {
  const classes = (n) => `${n} class${n === 1 ? "" : "es"}`;
  if (droppedOff) return `Came to ${classes(recent)} in the last 4 weeks, down from ${classes(previous)}. Worth a check-in.`;
  if (recent > previous) return `Came to ${classes(recent)} in the last 4 weeks, up from ${classes(previous)}.`;
  return `Came to ${classes(recent)} in the last 4 weeks, and ${classes(previous)} the 4 weeks before.`;
}

// Today in Singapore as YYYY-MM-DD, moved back a number of days.
function singaporeDay(daysAgo = 0) {
  return new Date(Date.now() - daysAgo * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });
}

// Quick ranges, plus Custom for picking any dates. An empty date means no limit.
const PERIODS = [
  { value: "week", label: "Week", range: () => ({ from: singaporeDay(6), to: "" }) },
  { value: "month", label: "Month", range: () => ({ from: singaporeDay(29), to: "" }) },
  { value: "all", label: "All time", range: () => ({ from: "", to: "" }) },
  { value: "custom", label: "Custom" },
];

// The marks the student got, as coloured counts like the lesson rows below
// (Present green, Absent red, Not marked grey), leaving out marks nobody got.
function SummaryMarks({ summary }) {
  const marks = ["present", "late", "absent", "excused", "notMarked"].filter((key) => summary[key] > 0);
  return (
    <ul className="history-marks">
      {marks.map((key) => {
        const status = key === "notMarked" ? "not_marked" : key;
        return (
          <li key={key} className={`lesson-status lesson-status-${status}`}>
            {LESSON_STATUS[status]} {summary[key]}
          </li>
        );
      })}
    </ul>
  );
}

// Green from 75%, red under 50%, plain in between.
const rateClass = (rate) => (rate >= 75 ? " is-good" : rate < 50 ? " is-low" : "");

// FSDP-13: every lesson this student had with the instructor, newest first,
// for a quick range or any dates the instructor picks, 20 at a time.
function AttendanceHistory({ studentId }) {
  const [period, setPeriod] = useState("month");
  const [range, setRange] = useState(PERIODS[1].range);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const rangeBackwards = range.from && range.to && range.from > range.to;

  // The old list stays on screen (dimmed) while the new range loads. Clearing it
  // made the page shorter for a moment, which jumped the page up.
  useEffect(() => {
    if (rangeBackwards) return undefined;
    let current = true;
    setLoading(true);
    setError("");
    getStudentAttendance(studentId, range)
      .then((result) => current && setData(result))
      .catch((err) => current && setError(err.message))
      .finally(() => current && setLoading(false));
    return () => { current = false; };
  }, [studentId, range, rangeBackwards]);

  // Keeps the period buttons in the same spot on screen when a new range loads.
  // Without this, going from a short list (Week) to a long one (Month) left the
  // page scrolled to the bottom of the new list, because the browser holds the
  // footer still instead.
  const buttonsRef = useRef(null);
  const buttonsTop = useRef(null);

  useLayoutEffect(() => {
    if (buttonsTop.current === null || !buttonsRef.current) return;
    window.scrollBy(0, buttonsRef.current.getBoundingClientRect().top - buttonsTop.current);
    buttonsTop.current = null;
  }, [data]);

  // A quick range sets both dates. Custom keeps the current dates so they can be
  // adjusted, filling in today as the end date if there wasn't one.
  function pickPeriod(p) {
    buttonsTop.current = buttonsRef.current?.getBoundingClientRect().top ?? null;
    setPeriod(p.value);
    if (p.range) setRange(p.range());
    else setRange((r) => ({ from: r.from, to: r.to || singaporeDay() }));
  }

  function showMore() {
    setLoadingMore(true);
    getStudentAttendance(studentId, range, data.lessons.length)
      .then((more) => setData((d) => ({ ...d, hasMore: more.hasMore, lessons: [...d.lessons, ...more.lessons] })))
      .catch((err) => setError(err.message))
      .finally(() => setLoadingMore(false));
  }

  const summary = data?.summary;
  const total = summary ? summary.present + summary.late + summary.absent + summary.excused + summary.notMarked : 0;

  return (
    <>
      <h2 className="trends-heading">Attendance history</h2>
      <p className="trends-note">Lessons with you only.</p>

      <div className="history-period" role="group" aria-label="Period" ref={buttonsRef}>
        {PERIODS.map((p) => (
          <button
            key={p.value}
            type="button"
            className="btn btn-outline btn-small"
            aria-pressed={period === p.value}
            onClick={() => pickPeriod(p)}
          >
            {p.label}
          </button>
        ))}
      </div>

      {period === "custom" && (
        <div className="filters history-dates">
          <label>
            From
            <input
              type="date"
              value={range.from}
              max={range.to || singaporeDay()}
              onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))}
            />
          </label>
          <label>
            To
            <input
              type="date"
              value={range.to}
              min={range.from || undefined}
              max={singaporeDay()}
              onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))}
            />
          </label>
        </div>
      )}
      {rangeBackwards && <p className="form-error" role="alert">The From date must be on or before the To date.</p>}

      {error && <p className="form-error" role="alert">{error}</p>}
      {!data && !error && <p className="trends-loading">Loading lessons...</p>}

      <div className={`history-results${loading && data ? " is-loading" : ""}`} aria-busy={loading}>
        {data && total === 0 && <p className="notice readiness-empty">No lessons with you in this period.</p>}

        {data && total > 0 && (
          <>
            <div className="history-summary" aria-live="polite">
              {summary.rate !== null && <p className={`history-rate${rateClass(summary.rate)}`}>{summary.rate}% attendance</p>}
              <SummaryMarks summary={summary} />
            </div>

            <ul className="check-on-list lesson-history">
              {data.lessons.map((lesson) => (
                <li key={`${lesson.kind}-${lesson.id}`} className="lesson-history-row">
                  <div>
                    <strong>{lesson.title}</strong>
                    <span className="check-on-dojo">
                      {shortDay(lesson.date)}, {formatTime(lesson.startTime)} · {lesson.centre}
                    </span>
                  </div>
                  <span className={`lesson-status lesson-status-${lesson.status}`}>
                    {LESSON_STATUS[lesson.status] || lesson.status}
                  </span>
                </li>
              ))}
            </ul>

            {data.hasMore && (
              <button type="button" className="btn btn-outline btn-small history-more" onClick={showMore} disabled={loadingMore}>
                {loadingMore ? "Loading..." : "Show more"}
              </button>
            )}
          </>
        )}
      </div>
    </>
  );
}

// FSDP-21: one student's training progress. Opened from a student's name on
// the Grading and Analytics pages.
export default function StudentProgress() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setData(null);
    getStudentProgress(id).then(setData).catch((err) => setError(err.message));
  }, [id]);

  const student = data?.student;

  return (
    <div className="instructor-portal">
      <InstructorNavbar />

      <section className="section instructor-kanji-section">
        <span className="instructor-kanji instructor-kanji-low" aria-hidden="true">合</span>
        <div className="container progress-page">
          <BackButton />

          {error && <p className="form-error" role="alert">{error}</p>}
          {!data && !error && <p className="trends-loading">Loading student...</p>}

          {student && (
            <>
              <p className="eyebrow">Training progress</p>
              <h1 className="roster-title">{student.fullName}</h1>
              <p className="lead">{student.homeDojo ? `Home dojo: ${student.homeDojo}` : "No home dojo recorded"}</p>

              <ul className="stats roster-stats">
                <li><strong>{student.currentBelt || "None"}</strong><span>Current belt</span></li>
                <li>
                  <strong>{student.monthsAtBelt ?? "–"}</strong>
                  <span>Months at belt</span>
                </li>
                <li><strong>{student.nextBelt || "–"}</strong><span>Next belt</span></li>
              </ul>
              {student.beltAwardedOn && (
                <p className="trends-note">{student.currentBelt} awarded on {longDay(student.beltAwardedOn)}.</p>
              )}

              <h2 className="trends-heading">Ready for {student.nextBelt || "the next belt"}?</h2>
              <ul className="readiness-list">
                <ReadinessRow student={student} linkName={false} />
              </ul>

              <h2 className="trends-heading">How often they're coming</h2>
              <p className={`trends-summary${data.attendance.droppedOff ? " is-warning" : ""}`}>
                {trendText(data.attendance)}
              </p>
              <p className="trends-note">
                {data.attendance.lastAttended
                  ? `Last came to a class on ${longDay(data.attendance.lastAttended)} (any dojo).`
                  : "Hasn't come to a class yet."}
              </p>

              <AttendanceHistory studentId={id} />
            </>
          )}
        </div>
      </section>
    </div>
  );
}
