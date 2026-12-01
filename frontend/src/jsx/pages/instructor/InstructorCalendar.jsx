import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { getCalendar } from "../../../js/services/instructorService.js";
import { addDays, formatTime, todayString } from "../../../js/utils/formatters.js";
import InstructorNavbar from "../../components/InstructorNavbar.jsx";
import PrivateLessonCard from "../../components/PrivateLessonCard.jsx";
import MovedNote from "../../components/MovedNote.jsx";
import ClosureNotice from "../../components/ClosureNotice.jsx";
import LeavePanel from "../../components/LeavePanel.jsx";
import "../../../css/auth.css";
import "../../../css/instructor.css";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const CHIPS_PER_DAY = 2;

function toDate(value) {
  const [y, m, d = 1] = value.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function shiftMonth(month, offset) {
  const date = toDate(month);
  date.setMonth(date.getMonth() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

// Every date shown for a month, from the Monday before the 1st to the end of the last week.
function monthDates(month) {
  const first = toDate(month);
  const leadingDays = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const total = Math.ceil((leadingDays + daysInMonth) / 7) * 7;
  return Array.from({ length: total }, (_, i) => addDays(`${month}-01`, i - leadingDays));
}

const monthTitle = (month) => toDate(month).toLocaleDateString("en-SG", { month: "long", year: "numeric" });
const dayTitle = (date) => toDate(date).toLocaleDateString("en-SG", { weekday: "long", day: "numeric", month: "long" });
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// The time now in Singapore as "HH:MM", to tell whether a lesson today has started.
const singaporeClock = () => new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Singapore", hour: "2-digit", minute: "2-digit" });

// FSDP-13: a lesson that has started but still has students nobody marked.
// A private lesson stays 'scheduled' until someone marks it.
function needsMarking(lesson, today, now, isPrivate) {
  if (isPrivate) {
    const started = lesson.date < today || (lesson.date === today && lesson.startTime <= now);
    return started && lesson.status === "scheduled";
  }
  return lesson.hasStarted && lesson.attendance.notMarked > 0;
}

// "Present 8 · Late 1 · Absent 2", leaving out marks nobody got.
function markLine(attendance) {
  return [["Present", attendance.present], ["Late", attendance.late], ["Absent", attendance.absent], ["Excused", attendance.excused]]
    .filter(([, count]) => count > 0)
    .map(([label, count]) => `${label} ${count}`)
    .join(" · ");
}

// Instructor calendar: a month of assigned classes and gradings. Picking a
// day lists its classes below, and each class links to its roster.
export default function InstructorCalendar() {
  const today = todayString();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [selected, setSelected] = useState(today);
  const [calendar, setCalendar] = useState(null);
  const [error, setError] = useState("");
  // Bumped after leave is taken or cancelled, so the month reloads.
  const [reloads, setReloads] = useState(0);
  const listRef = useRef(null);
  // Leave mode: the day's lessons make way for the leave panel, and clicking
  // days picks the leave dates instead (first click the start, then the end).
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaveDates, setLeaveDates] = useState({ from: "", to: "" });

  function pickLeaveDay(date) {
    if (date < today) return;
    setLeaveDates(({ from, to }) => {
      if (!from || to) return { from: date, to: "" };
      return date < from ? { from: date, to: from } : { from, to: date };
    });
  }

  // A day inside the leave being picked (just the first day until the last is clicked).
  const inLeavePick = (date) => !!leaveDates.from && date >= leaveDates.from && date <= (leaveDates.to || leaveDates.from);

  function closeLeave() {
    setLeaveOpen(false);
    setLeaveDates({ from: "", to: "" });
  }

  // Picking a day scrolls down to its classes, which sit below the calendar.
  function pickDay(date) {
    if (leaveOpen) return pickLeaveDay(date);
    setSelected(date);
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    listRef.current?.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
  }

  useEffect(() => {
    let current = true;
    setCalendar(null);
    setError("");
    getCalendar(month)
      .then((data) => { if (current) setCalendar(data); })
      .catch((err) => { if (current) setError(err.message); });
    return () => { current = false; };
  }, [month, reloads]);

  function goToMonth(next) {
    setMonth(next);
    setSelected(next === today.slice(0, 7) ? today : `${next}-01`);
  }

  const classesOn = (date) => calendar?.classes.filter((item) => item.date === date) || [];
  const gradingsOn = (date) => calendar?.gradings.filter((item) => item.date === date) || [];
  const privatesOn = (date) => calendar?.privateLessons.filter((item) => item.date === date) || [];
  const closuresOn = (date) => calendar?.closures?.filter((item) => item.date === date) || [];
  const onLeave = (date) => calendar?.leave?.find((item) => item.startDate <= date && date <= item.endDate);
  const now = singaporeClock();
  const unmarkedOn = (date) => classesOn(date).some((item) => needsMarking(item, today, now, false))
    || privatesOn(date).some((item) => needsMarking(item, today, now, true));
  const selectedClasses = classesOn(selected);
  const selectedGradings = gradingsOn(selected);
  const selectedPrivates = privatesOn(selected);
  const nothingSelected = selectedClasses.length === 0 && selectedGradings.length === 0 && selectedPrivates.length === 0;

  return (
    <div className="instructor-portal">
      <InstructorNavbar />

      <section className="section instructor-kanji-section">
        <span className="instructor-kanji instructor-kanji-low" aria-hidden="true">合</span>
        <div className="container">
          <p className="eyebrow">Your schedule</p>
          <h1 className="roster-title">Calendar</h1>
          <p className="lead">The classes, private lessons and gradings assigned to you.</p>

          <div className="calendar-head">
            <h2 className="calendar-month" aria-live="polite">{monthTitle(month)}</h2>
            <div className="calendar-nav">
              <button type="button" className="btn btn-outline btn-small" onClick={() => goToMonth(shiftMonth(month, -1))}>Previous</button>
              <button type="button" className="btn btn-outline btn-small" onClick={() => goToMonth(today.slice(0, 7))}>Today</button>
              <button type="button" className="btn btn-outline btn-small" onClick={() => goToMonth(shiftMonth(month, 1))}>Next</button>
            </div>
          </div>

          {error && <p className="form-error" role="alert">{error}</p>}

          <div className="calendar-grid">
            {WEEKDAYS.map((day) => <span className="calendar-weekday" key={day}>{day}</span>)}

            {monthDates(month).map((date) => {
              if (!date.startsWith(month)) return <span className="calendar-day is-outside" key={date} />;

              const classes = classesOn(date);
              const gradings = gradingsOn(date);
              const privates = privatesOn(date);
              const closed = closuresOn(date);
              const leave = onLeave(date);
              const unmarked = unmarkedOn(date);
              const count = classes.length + gradings.length + privates.length;
              // Private lessons first (there are few), then classes, up to CHIPS_PER_DAY chips.
              const lessonChips = [
                ...privates.map((item) => ({ key: `p${item.id}`, text: `${formatTime(item.startTime)} 1-on-1`, isPrivate: true })),
                ...classes.map((item) => ({ key: item.id, text: `${formatTime(item.startTime)} ${item.title}` })),
              ];
              const hidden = lessonChips.length - CHIPS_PER_DAY;
              const label = `${dayTitle(date)}, ${plural(classes.length, "class", "classes")}`
                + `${privates.length ? `, ${plural(privates.length, "private lesson")}` : ""}`
                + `${gradings.length ? `, ${plural(gradings.length, "grading")}` : ""}`
                + `${closed.length ? `, ${closed.map((c) => `${c.allDojos ? "all dojos" : c.centreName} closed`).join(", ")}` : ""}`
                + `${unmarked ? ", students not marked" : ""}`
                + `${leave ? ", you're on leave" : ""}`;

              return (
                <button
                  type="button"
                  key={date}
                  className={`calendar-day${date === today ? " is-today" : ""}`
                    + `${leaveOpen ? (inLeavePick(date) ? " is-leave-pick" : "") : date === selected ? " is-selected" : ""}`
                    + `${leaveOpen && date < today ? " is-past" : ""}`}
                  aria-pressed={leaveOpen ? inLeavePick(date) : date === selected}
                  aria-label={label}
                  onClick={() => pickDay(date)}
                >
                  <span
                    className={`calendar-date${unmarked ? " has-unmarked" : ""}`}
                    title={unmarked ? "Students not marked" : undefined}
                  >
                    {Number(date.slice(8))}
                  </span>
                  {leave && <span className="calendar-chip calendar-chip-leave">On leave</span>}
                  {closed.length > 0 && (
                    <span className="calendar-chip calendar-chip-closed">{closed[0].allDojos ? "All closed" : "Dojo closed"}</span>
                  )}
                  {gradings.map((item) => <span className="calendar-chip calendar-chip-grading" key={item.id}>Grading</span>)}
                  {lessonChips.slice(0, CHIPS_PER_DAY).map((chip) => (
                    <span className={chip.isPrivate ? "calendar-chip calendar-chip-private" : "calendar-chip"} key={chip.key}>{chip.text}</span>
                  ))}
                  {hidden > 0 && <span className="calendar-more">+{hidden} more</span>}
                  {count > 0 && <span className="calendar-count">{count}</span>}
                </button>
              );
            })}
          </div>

          <div className="calendar-foot">
            <p className="calendar-hint">
              {leaveOpen ? "Click the first and last day of your leave on the calendar." : "Pick a day to see its classes below."}
            </p>
            {!leaveOpen && <LeavePanel open={false} onOpen={() => setLeaveOpen(true)} dates={leaveDates} />}
          </div>

          {leaveOpen ? (
            <div ref={listRef}>
              <LeavePanel
                open
                onClose={closeLeave}
                dates={leaveDates}
                onDatesChange={setLeaveDates}
                onChange={() => setReloads((n) => n + 1)}
              />
            </div>
          ) : (
          <div className="calendar-list" ref={listRef}>
            <h2 className="calendar-list-title">{dayTitle(selected)}</h2>

            <ClosureNotice closures={closuresOn(selected)} title="Closed on this day" note="Classes at these dojos are cancelled." />
            {onLeave(selected) && (
              <p className="notice leave-day-note">
                You're on leave this day{onLeave(selected).reason ? ` (${onLeave(selected).reason})` : ""}. Classes still listed are waiting for cover.
              </p>
            )}

            {calendar && nothingSelected && (
              <p className="notice">Nothing is assigned to you on this day.</p>
            )}

            {!nothingSelected && (
              <div className="grid instructor-classes">
                {selectedGradings.map((item) => (
                  <article className="card" key={`grading-${item.id}`}>
                    <span className="tag">{formatTime(item.startTime)}</span>
                    <h3 className="instructor-card-title">Grading session</h3>
                    <dl className="details">
                      <div><dt>Dojo</dt><dd>{item.centre}</dd></div>
                    </dl>
                    <Link to={`/instructor/gradings/${item.id}`} className="btn btn-outline btn-small">
                      View Applicants
                    </Link>
                  </article>
                ))}

                {selectedPrivates.map((item) => <PrivateLessonCard lesson={item} key={`private-${item.id}`} />)}

                {selectedClasses.map((item) => (
                  <article className="card" key={item.id}>
                    <span className="tag">{formatTime(item.startTime)} - {formatTime(item.endTime)}</span>
                    <h3 className="instructor-card-title">{item.title}</h3>
                    <dl className="details">
                      <div><dt>Dojo</dt><dd>{item.centre}</dd></div>
                      <div><dt>Booked</dt><dd>{item.booked}</dd></div>
                      {/* FSDP-13: once the class has started, who came instead of a bare count */}
                      {item.hasStarted ? (
                        <>
                          <div><dt>Attended</dt><dd>{item.marked > 0 ? markLine(item.attendance) : "None marked yet"}</dd></div>
                          {item.attendance.rate !== null && <div><dt>Rate</dt><dd>{item.attendance.rate}%</dd></div>}
                        </>
                      ) : (
                        <div><dt>Marked</dt><dd>{item.marked}</dd></div>
                      )}
                    </dl>
                    {needsMarking(item, today, now, false) && (
                      <p className="calendar-needs-marking">
                        {plural(item.attendance.notMarked, "student")} not marked
                        {item.attendanceClosed ? ". Attendance has closed." : ""}
                      </p>
                    )}
                    <MovedNote session={item} />
                    {item.date <= today ? (
                      <Link to={`/instructor/classes/${item.id}`} className="btn btn-outline btn-small">
                        {item.attendanceClosed ? "View Attendance" : "Take Attendance"}
                      </Link>
                    ) : (
                      <>
                        {/* Future classes: see who's booked, or ask for cover (FSDP-69) */}
                        <Link to={`/instructor/classes/${item.id}`} className="btn btn-outline btn-small">
                          View Class
                        </Link>
                        <p className="calendar-upcoming">Attendance opens on the day of the class.</p>
                      </>
                    )}
                  </article>
                ))}
              </div>
            )}
          </div>
          )}
        </div>
      </section>
    </div>
  );
}
