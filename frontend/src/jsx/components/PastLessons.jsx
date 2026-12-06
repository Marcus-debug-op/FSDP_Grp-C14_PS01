import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getPastLessons } from "../../js/services/instructorService.js";
import { formatTime } from "../../js/utils/formatters.js";

// "2026-11-06" -> "Fri 6 Nov"
function shortDay(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-SG", { weekday: "short", day: "numeric", month: "short" });
}

// Green from 75%, red under 50%, plain in between (as on a student's history).
const rateClass = (rate) => (rate >= 75 ? " is-good" : rate < 50 ? " is-low" : "");

// The marks a group class got, as coloured chips, leaving out marks nobody got.
function Marks({ lesson }) {
  const marks = [
    ["present", "Present", lesson.present],
    ["late", "Late", lesson.late],
    ["absent", "Absent", lesson.absent],
    ["excused", "Excused", lesson.excused],
    ["not_marked", "Not marked", lesson.notMarked],
  ].filter(([, , count]) => count > 0);
  if (marks.length === 0) return <span className="check-on-dojo">Nobody booked this class.</span>;
  return (
    <ul className="history-marks past-marks">
      {marks.map(([status, label, count]) => (
        <li key={status} className={`lesson-status lesson-status-${status}`}>{label} {count}</li>
      ))}
    </ul>
  );
}

function LessonRow({ lesson }) {
  const when = `${shortDay(lesson.date)}, ${formatTime(lesson.startTime)} · ${lesson.centre}`;

  if (lesson.kind === "private") {
    const [status, label] = lesson.present ? ["present", "Present"] : lesson.absent ? ["absent", "Absent"] : ["not_marked", "Not marked"];
    return (
      <li className="lesson-history-row past-row">
        <div>
          <strong>Private lesson with {lesson.studentName}</strong>
          <span className="check-on-dojo">{when}</span>
        </div>
        <span className={`lesson-status lesson-status-${status}`}>{label}</span>
      </li>
    );
  }

  const unmarked = lesson.notMarked > 0;
  return (
    <li className={`lesson-history-row past-row${unmarked ? " is-unmarked" : ""}`}>
      <div>
        <strong>{lesson.title}</strong>
        <span className="check-on-dojo">{when}</span>
        <Marks lesson={lesson} />
        {unmarked && (
          <span className="calendar-needs-marking past-warning">
            {lesson.attendanceClosed ? "Some students were never marked" : "Some students still need marking"}
          </span>
        )}
      </div>
      <div className="past-row-end">
        {lesson.rate !== null && <span className={`history-rate${rateClass(lesson.rate)}`}>{lesson.rate}%</span>}
        <Link to={`/instructor/classes/${lesson.id}`} className="btn btn-outline btn-small">
          {lesson.attendanceClosed ? "View attendance" : "Take attendance"}
        </Link>
      </div>
    </li>
  );
}

// The Calendar's Past lessons tab: every lesson the instructor has taught,
// newest first, with who came, 20 at a time.
export default function PastLessons() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    getPastLessons().then(setData).catch((err) => setError(err.message));
  }, []);

  function showMore() {
    setLoadingMore(true);
    getPastLessons(data.lessons.length)
      .then((more) => setData((d) => ({ hasMore: more.hasMore, lessons: [...d.lessons, ...more.lessons] })))
      .catch((err) => setError(err.message))
      .finally(() => setLoadingMore(false));
  }

  if (error && !data) return <p className="form-error past-lessons" role="alert">{error}</p>;
  if (!data) return <p className="trends-loading past-lessons">Loading past lessons...</p>;

  const unmarked = data.lessons.filter((l) => l.notMarked > 0).length;
  return (
    <div className="past-lessons">
      {data.lessons.length === 0 ? (
        <p className="notice">You haven't taught any lessons yet.</p>
      ) : (
        <>
          {unmarked > 0 && (
            <p className="notice past-unmarked" role="status">
              {unmarked} {unmarked === 1 ? "lesson below has" : "lessons below have"} students nobody marked.
            </p>
          )}
          <ul className="check-on-list lesson-history">
            {data.lessons.map((lesson) => <LessonRow key={`${lesson.kind}-${lesson.id}`} lesson={lesson} />)}
          </ul>
          {error && <p className="form-error" role="alert">{error}</p>}
          {data.hasMore && (
            <button type="button" className="btn btn-outline btn-small history-more" onClick={showMore} disabled={loadingMore}>
              {loadingMore ? "Loading..." : "Show more"}
            </button>
          )}
        </>
      )}
    </div>
  );
}
