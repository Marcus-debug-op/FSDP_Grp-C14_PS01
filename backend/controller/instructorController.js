// CONTROLLER: the logic for each instructor request. It checks the input,
// asks the model for data and sends the response.
import * as Instructor from "../model/instructorModel.js";
import { isValidDate } from "../utils/schedule.js";
import { notify } from "../model/notificationModel.js";
import { sendOfferDeclinedNotice } from "../model/lessonOfferModel.js";
import { longDate, clock } from "../utils/notices.js";
import { listClosures } from "../model/closureModel.js";
import { checkEligibleNotices } from "./gradingController.js";
import { findSession as findGradingSession, listPanelCandidates } from "../model/adminGradingModel.js";
import { toCandidate, candidateCounts } from "../utils/gradingPanel.js";

const ATTENDANCE_STATUSES = ["present", "absent"];

function publicSession(row) {
  return {
    id: row.id,
    title: row.title,
    centre: row.centre,
    date: row.session_date,
    startTime: row.start_time,
    endTime: row.end_time,
    status: row.status,
    attendanceClosed: row.attendance_closed,
    // Moved to another dojo for this day only (centre is already the new dojo).
    venueChanged: row.venue_changed,
    usualCentre: row.usual_centre,
    changeNote: row.change_note,
  };
}

// A session plus whether attendance can be changed right now.
function publicRosterSession(row) {
  const canMark = row.status !== "cancelled" && !row.is_future && !row.attendance_closed;
  return {
    ...publicSession(row),
    canMark,
    // FSDP-69 "Can't make it": the latest cover request for this class
    // (open / covered / cancelled, or null), and whether there's still time to ask.
    coverStatus: row.cover_status,
    canRequestCover: row.status === "scheduled" && row.can_request_cover && row.cover_status !== "open",
    // Hasn't started, but it's too close to ask for cover online.
    coverTooLate: row.status === "scheduled" && row.not_started && !row.can_request_cover && row.cover_status !== "open",
    coverNoticeHours: Instructor.COVER_NOTICE_HOURS,
    isFuture: row.is_future,
  };
}

function publicRosterStudent(row) {
  return {
    studentId: row.id,
    fullName: row.full_name,
    belt: row.belt,
    status: row.status,
    method: row.method,
  };
}

function parseId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

// Returns the session, or sends a 404. Someone else's session looks the
// same as one that does not exist, so nothing is given away.
async function findOwnSession(req, res) {
  const sessionId = parseId(req.params.id);
  const session = sessionId && (await Instructor.findSession(sessionId, req.user.id));
  if (!session) res.status(404).json({ message: "Class not found." });
  return session;
}

// Today's date in Singapore as YYYY-MM-DD ("en-CA" writes dates that way).
const publicClosure = (c) => ({ id: c.id, date: c.date, reason: c.reason, centreName: c.centreName, allDojos: c.allDojos });

const singaporeToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });

// A 1-on-1 lesson the instructor has accepted. status is scheduled, completed
// or no_show (the admin records the last two after the lesson).
function publicPrivateLesson(row) {
  return {
    id: row.id,
    status: row.status,
    studentName: row.student_name,
    centre: row.centre,
    date: row.lesson_date,
    startTime: row.start_time,
    endTime: row.end_time,
    studentNote: row.student_note,
    canMark: row.can_mark,
  };
}

// PUT /api/instructor/private-lessons/:id/attendance
// Body: { status: "present" | "absent" | null }. null clears a mistaken mark.
const PRIVATE_STATUS_FOR = { present: "completed", absent: "no_show" };
const PRIVATE_MARK_ERRORS = {
  not_found: [404, "Private lesson not found."],
  closed: [409, "This lesson was cancelled."],
  future: [400, "Attendance can only be marked on or after the lesson date."],
  window_closed: [400, "Attendance closed 24 hours after this lesson ended."],
};

export async function markPrivateLessonAttendance(req, res, next) {
  try {
    const lessonId = parseId(req.params.id);
    const choice = req.body?.status;
    if (!lessonId) return res.status(404).json({ message: "Private lesson not found." });
    if (choice !== null && !(choice in PRIVATE_STATUS_FOR)) {
      return res.status(400).json({ message: "Status must be present, absent or empty." });
    }

    const status = choice === null ? "scheduled" : PRIVATE_STATUS_FOR[choice];
    const result = await Instructor.markPrivateLesson(lessonId, req.user.id, status);
    if (result.error) {
      const [code, message] = PRIVATE_MARK_ERRORS[result.error];
      return res.status(code).json({ message });
    }
    res.json({ lesson: publicPrivateLesson(result.lesson) });
  } catch (err) {
    next(err);
  }
}

// GET /api/instructor/classes?date=YYYY-MM-DD  (date is optional, default is today)
export async function listClasses(req, res, next) {
  try {
    const date = req.query.date || null;
    if (date && !isValidDate(date)) {
      return res.status(400).json({ message: "Date must be a valid date." });
    }

    const day = date || singaporeToday();
    const [rows, privateRows, closures] = await Promise.all([
      Instructor.listClassesOn(req.user.id, date),
      Instructor.listPrivateLessonsBetween(req.user.id, day, day),
      listClosures({ from: day, to: day }),
    ]);
    res.json({
      closures: closures.map(publicClosure),
      classes: rows.map((row) => ({ ...publicSession(row), booked: row.booked, marked: row.marked })),
      privateLessons: privateRows.map(publicPrivateLesson),
    });
  } catch (err) {
    next(err);
  }
}

// "2026-12-01" moved by a number of days, still as YYYY-MM-DD.
function shiftDay(ymd, days) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

// GET /api/instructor/calendar?month=YYYY-MM          a whole month
// GET /api/instructor/calendar?week=YYYY-MM-DD        7 days from that date (the Week tab)
export async function getCalendar(req, res, next) {
  try {
    const { month, week } = req.query;
    let from;
    let to;
    if (week !== undefined) {
      if (!isValidDate(week)) return res.status(400).json({ message: "Week must start on a valid date." });
      from = week;
      to = shiftDay(week, 6);
    } else {
      if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
        return res.status(400).json({ message: "Month must look like 2026-11." });
      }
      const [year, monthNumber] = month.split("-").map(Number);
      const lastDay = new Date(year, monthNumber, 0).getDate();
      from = `${month}-01`;
      to = `${month}-${String(lastDay).padStart(2, "0")}`;
    }

    const [classes, gradings, privateRows, closures, leaveRows] = await Promise.all([
      Instructor.listClassesBetween(req.user.id, from, to),
      Instructor.listGradingsBetween(req.user.id, from, to),
      Instructor.listPrivateLessonsBetween(req.user.id, from, to),
      listClosures({ from, to }),
      Instructor.listLeaveBetween(req.user.id, from, to),
    ]);

    res.json({
      closures: closures.map(publicClosure),
      leave: leaveRows.map(publicLeave),
      // FSDP-13: once a class has started, what each student was marked as.
      classes: classes.map((row) => ({
        ...publicSession(row),
        booked: row.booked,
        marked: row.marked,
        hasStarted: row.has_started,
        attendance: markSummary(row),
      })),
      privateLessons: privateRows.map(publicPrivateLesson),
      gradings: gradings.map((row) => ({
        id: row.id,
        centre: row.centre,
        date: row.grading_date,
        startTime: row.start_time,
      })),
    });
  } catch (err) {
    next(err);
  }
}

// A student is worth checking on when, in the last 4 weeks, they came to half
// as many classes or fewer than in the 4 weeks before (and at least 2 fewer, so
// going from 1 class to 0 doesn't count as a drop).
function droppedOff(row) {
  return row.recent * 2 <= row.previous && row.previous - row.recent >= 2;
}

function ratePercent(attended, expected) {
  return expected > 0 ? Math.round((attended / expected) * 100) : null;
}

// GET /api/instructor/attendance-trends  (FSDP-71)
// Weekly attendance at the instructor's classes for the last 8 weeks, oldest
// first, plus the students whose attendance has dropped.
export async function getAttendanceTrends(req, res, next) {
  try {
    const [weekRows, studentRows, progressRows, extras] = await Promise.all([
      Instructor.listWeeklyAttendance(req.user.id),
      Instructor.listStudentAttendanceChange(req.user.id),
      Instructor.listGradingProgress(req.user.id),
      Instructor.getAnalyticsExtras(req.user.id),
    ]);

    const weeks = weekRows.map((row) => ({
      from: row.from_date,
      to: row.to_date,
      classes: row.classes,
      expected: row.expected,
      attended: row.attended,
      rate: ratePercent(row.attended, row.expected),
    }));

    // Last 4 weeks against the 4 before, for the summary line.
    const total = (list) => list.reduce(
      (sum, w) => ({ expected: sum.expected + w.expected, attended: sum.attended + w.attended }),
      { expected: 0, attended: 0 }
    );
    const recent = total(weeks.slice(4));
    const previous = total(weeks.slice(0, 4));

    const checkOn = studentRows
      .filter(droppedOff)
      .sort((a, b) => (b.previous - b.recent) - (a.previous - a.recent) || a.full_name.localeCompare(b.full_name))
      .map((row) => ({
        studentId: row.id,
        fullName: row.full_name,
        homeDojo: row.home_dojo,
        recent: row.recent,
        previous: row.previous,
        lastAttended: row.last_attended,
      }));

    // Your students' belts, lowest belt first; students with no belt recorded last.
    const beltCounts = new Map();
    for (const row of progressRows) {
      const key = row.current_belt || "No belt recorded";
      const entry = beltCounts.get(key) || { belt: key, rank: row.current_rank ?? Number.MAX_SAFE_INTEGER, students: 0 };
      entry.students += 1;
      beltCounts.set(key, entry);
    }
    const belts = [...beltCounts.values()].sort((a, b) => a.rank - b.rank).map(({ belt, students }) => ({ belt, students }));

    const byClass = extras.byClass
      .map((row) => ({
        classId: row.id,
        title: row.title,
        centre: row.centre,
        dayOfWeek: row.day_of_week, // 0 = Sunday
        startTime: row.start_time,
        expected: row.expected,
        attended: row.attended,
        rate: ratePercent(row.attended, row.expected),
      }))
      .sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1) || b.attended - a.attended);

    const byWeekday = Array.from({ length: 7 }, (_, day) => ({
      day, // 0 = Sunday
      attended: extras.byWeekday.find((row) => row.day === day)?.attended ?? 0,
    }));

    res.json({
      weeks,
      summary: {
        recentRate: ratePercent(recent.attended, recent.expected),
        previousRate: ratePercent(previous.attended, previous.expected),
      },
      // Stat cards
      stats: {
        classesTaught: extras.taught.classes,
        dojosTaught: extras.taught.dojos,
        upcomingClasses: extras.upcoming.classes,
        upcomingBooked: extras.upcoming.booked,
        students: progressRows.length,
        ready: progressRows.filter((row) => gradingProgress(row).status === "ready").length,
        droppingOff: checkOn.length,
        attended: extras.checkIns.attended,
        byQr: extras.checkIns.by_qr,
        qrRate: ratePercent(extras.checkIns.by_qr, extras.checkIns.attended),
      },
      byClass,
      byWeekday,
      belts,
      checkOn,
    });
  } catch (err) {
    next(err);
  }
}

// Membership rule from the club's grading SOP: a member for at least 3 months.
// An active membership stands in for "no outstanding membership fees".
const MIN_MONTHS_AS_MEMBER = 3;

// Checks one student against the rules for their next belt.
function gradingProgress(row) {
  const student = { studentId: row.id, fullName: row.full_name, homeDojo: row.home_dojo };
  if (!row.current_belt) {
    return { ...student, status: "no_profile", checks: [] };
  }
  if (!row.next_belt) {
    return { ...student, currentBelt: row.current_belt, status: "top_belt", checks: [] };
  }

  const memberMonths = row.months_as_member ?? 0;
  const checks = [
    {
      key: "classes",
      label: "Classes since last grading",
      value: row.min_classes_at_rank > 0
        ? `${row.classes_since_belt} of ${row.min_classes_at_rank}`
        : `${row.classes_since_belt} classes, no minimum`,
      met: row.classes_since_belt >= row.min_classes_at_rank,
    },
    {
      key: "months",
      label: "Time at current belt",
      value: row.min_months_at_rank > 0
        ? `${row.months_at_belt} of ${row.min_months_at_rank} months`
        : `${row.months_at_belt} months, no minimum`,
      met: row.months_at_belt >= row.min_months_at_rank,
    },
    {
      key: "membership",
      label: "Member for 3 months, fees paid",
      value: row.membership_active ? `Member for ${memberMonths} months` : "No active membership",
      met: row.membership_active && memberMonths >= MIN_MONTHS_AS_MEMBER,
    },
  ];

  return {
    ...student,
    currentBelt: row.current_belt,
    nextBelt: row.next_belt,
    status: checks.every((check) => check.met) ? "ready" : "not_yet",
    checks,
  };
}

// GET /api/instructor/grading-readiness
// Used by the Students page (FSDP-72, FSDP-21): each student with their
// readiness checks, classes since their last belt against what's needed (for
// the progress bar), and whether their attendance is dropping (FSDP-71).
// Ready first, then whoever is closest to ready.
export async function getGradingReadiness(req, res, next) {
  try {
    const [rows, changeRows] = await Promise.all([
      Instructor.listGradingProgress(req.user.id),
      Instructor.listStudentAttendanceChange(req.user.id),
    ]);
    const changeById = new Map(changeRows.map((row) => [row.id, row]));
    const order = { ready: 0, not_yet: 1, top_belt: 2, no_profile: 3 };
    // Share of the class requirement met, capped at 1. No minimum counts as met.
    const classShare = (s) => (s.classes && s.classes.need > 0 ? Math.min(s.classes.have / s.classes.need, 1) : 1);

    const students = rows
      .map((row) => {
        const change = changeById.get(row.id);
        return {
          ...gradingProgress(row),
          classes: row.next_belt ? { have: row.classes_since_belt, need: row.min_classes_at_rank ?? 0 } : null,
          droppedOff: change ? droppedOff(change) : false,
        };
      })
      .sort((a, b) =>
        order[a.status] - order[b.status]
        || classShare(b) - classShare(a)
        || a.fullName.localeCompare(b.fullName));
    res.json({ students });
  } catch (err) {
    next(err);
  }
}

const onPanel = (grading, userId) => (grading.panel_ids || [grading.examiner_id]).includes(userId);

function publicGrading(row) {
  return {
    id: row.id,
    centre: row.centre,
    date: row.grading_date,
    startTime: row.start_time,
    closesOn: row.closes_on,
    registrationOpen: row.registration_open,
    isUpcoming: row.is_upcoming,
    // FSDP-18: true when the admin picked this instructor as the examiner.
    isExaminer: Boolean(row.is_examiner),
    isChief: row.is_chief === undefined ? undefined : Boolean(row.is_chief),
    isPrivate: Boolean(row.is_private),
  };
}

// GET /api/instructor/gradings  (upcoming, plus the last 14 days of ones you examine)
export async function listUpcomingGradings(req, res, next) {
  try {
    const rows = await Instructor.listUpcomingGradings(req.user.id);
    res.json({
      gradings: rows.map((row) => ({
        ...publicGrading(row),
        myApplicants: row.my_applicants,
        myAwaiting: row.my_awaiting,
        // Whole-grading counts, only for the examiner.
        ...(row.is_examiner ? { allApplicants: row.all_applicants, allApproved: row.all_approved } : {}),
      })),
    });
  } catch (err) {
    next(err);
  }
}

// The instructor's own students who applied for a grading, each with the same
// readiness checks as the grading readiness page and their approval.
async function loadApplicants(instructorId, gradingId) {
  const [applications, progressRows] = await Promise.all([
    Instructor.listMyApplicants(instructorId, gradingId),
    Instructor.listGradingProgress(instructorId),
  ]);
  const progressById = new Map(progressRows.map((row) => [row.id, gradingProgress(row)]));

  return applications
    .filter((application) => progressById.has(application.student_id))
    .map((application) => ({
      ...progressById.get(application.student_id),
      applicationId: application.id,
      applicationStatus: application.status,
      targetBelt: application.target_belt,
      appliedOn: application.applied_on,
      approval: application.approved_on
        ? { by: application.approved_by, byYou: application.approved_by_id === instructorId, on: application.approved_on }
        : null,
    }));
}

// GET /api/instructor/gradings/:id/applicants
export async function getGradingApplicants(req, res, next) {
  try {
    const gradingId = parseId(req.params.id);
    const grading = gradingId && (await Instructor.findGrading(gradingId));
    if (!grading) return res.status(404).json({ message: "Grading not found." });

    // FSDP-18: the examiner sees every applicant in the grading, with their
    // stats, so they know who they're grading. They can still only approve
    // their own students; everyone else is approved by their own instructor.
    if (onPanel(grading, req.user.id)) {
      const [rows, myRows] = await Promise.all([
        Instructor.listCandidates(grading.id, { approvedOnly: false }),
        Instructor.listGradingProgress(req.user.id),
      ]);
      const mine = new Set(myRows.map((row) => row.id));
      const applicants = rows.map((row) => ({
        ...gradingProgress(row),
        applicationId: row.application_id,
        applicationStatus: row.application_status,
        targetBelt: row.target_belt,
        appliedOn: row.applied_on,
        isMine: mine.has(row.id),
        approval: row.approved_on
          ? { by: row.approved_by, byYou: row.approved_by_id === req.user.id, on: row.approved_on }
          : null,
      }));
      return res.json({
        grading: { ...publicGrading(grading), isExaminer: true, isChief: grading.examiner_id === req.user.id },
        isExaminer: true,
        applicants,
      });
    }

    const applicants = (await loadApplicants(req.user.id, grading.id)).map((a) => ({ ...a, isMine: true }));
    res.json({ grading: publicGrading(grading), isExaminer: false, applicants });
  } catch (err) {
    next(err);
  }
}

// PUT /api/instructor/gradings/:id/applicants/:studentId/approval
// Body: { approved: true | false }. Approving sends the application on to the
// admin. Only Ready students can be approved, only before the grading day, and
// only while the application is still pending (the admin hasn't reviewed it).
export async function setApplicantApproval(req, res, next) {
  try {
    const gradingId = parseId(req.params.id);
    const studentId = parseId(req.params.studentId);
    const grading = gradingId && (await Instructor.findGrading(gradingId));
    if (!grading) return res.status(404).json({ message: "Grading not found." });
    if (typeof req.body?.approved !== "boolean") {
      return res.status(400).json({ message: "Say whether to approve or undo the approval." });
    }
    if (!grading.is_upcoming) {
      return res.status(400).json({ message: "This grading has already taken place." });
    }

    const applicant = (await loadApplicants(req.user.id, grading.id)).find((a) => a.studentId === studentId);
    if (!applicant) return res.status(404).json({ message: "Application not found." });
    // Once the admin has decided, the approval is locked so the application
    // doesn't disappear from the admin's grading page.
    if (applicant.applicationStatus !== "pending") {
      return res.status(409).json({ message: "The admin has already reviewed this application, so it can't be changed." });
    }

    if (req.body.approved) {
      if (applicant.status !== "ready") {
        return res.status(400).json({ message: "This student doesn't meet every requirement yet." });
      }
      if (applicant.approval && !applicant.approval.byYou) {
        return res.status(409).json({ message: `${applicant.approval.by} has already approved this application.` });
      }
      await Instructor.setApplicationApproval(applicant.applicationId, req.user.id);
    } else {
      if (applicant.approval && !applicant.approval.byYou) {
        return res.status(403).json({ message: "Only the instructor who approved this can undo it." });
      }
      await Instructor.setApplicationApproval(applicant.applicationId, null);
    }

    const updated = (await loadApplicants(req.user.id, grading.id)).find((a) => a.studentId === studentId);
    res.json({ applicant: updated });
  } catch (err) {
    next(err);
  }
}

// GET /api/instructor/sessions/:id/roster
export async function getRoster(req, res, next) {
  try {
    const session = await findOwnSession(req, res);
    if (!session) return;

    const roster = await Instructor.getRoster(session.id);
    res.json({ session: publicRosterSession(session), roster: roster.map(publicRosterStudent) });
  } catch (err) {
    next(err);
  }
}

// PUT /api/instructor/sessions/:id/attendance
// Body: { records: [{ studentId, status }] }
// A status of null clears that student's mark, for an instructor who tapped by mistake.
export async function saveAttendance(req, res, next) {
  try {
    const session = await findOwnSession(req, res);
    if (!session) return;

    if (session.status === "cancelled") {
      return res.status(400).json({ message: "This class was cancelled." });
    }
    if (session.is_future) {
      return res.status(400).json({ message: "Attendance can only be marked on or after the class date." });
    }
    if (session.attendance_closed) {
      return res.status(400).json({ message: "Attendance closed 24 hours after this class ended." });
    }

    const records = req.body?.records;
    if (!Array.isArray(records) || records.length === 0) {
      return res.status(400).json({ message: "Please mark at least one student." });
    }
    if (records.some((r) => !parseId(r?.studentId) || !(r.status === null || ATTENDANCE_STATUSES.includes(r.status)))) {
      return res.status(400).json({ message: "Each student needs a valid attendance status." });
    }
    if (new Set(records.map((r) => r.studentId)).size !== records.length) {
      return res.status(400).json({ message: "A student can only be marked once." });
    }

    const roster = await Instructor.getRoster(session.id);
    const onRoster = new Set(roster.map((row) => row.id));
    if (records.some((r) => !onRoster.has(r.studentId))) {
      return res.status(400).json({ message: "Only students on this roster can be marked." });
    }

    await Instructor.saveAttendance(session.id, req.user.id, records);
    // FSDP-124: "ready to grade" notice for students now marked present. Not awaited, never throws.
    checkEligibleNotices(records.filter((r) => r.status === "present" || r.status === "late").map((r) => r.studentId));

    const updated = await Instructor.getRoster(session.id);
    res.json({ session: publicRosterSession(session), roster: updated.map(publicRosterStudent) });
  } catch (err) {
    next(err);
  }
}

// ---------- Lesson offers (FSDP-69) ----------

function publicOffer(row) {
  return {
    id: row.id,
    kind: row.kind, // "private" or "cover"
    title: row.title,
    studentName: row.student_name,
    coveringFor: row.covering_for,
    centre: row.centre,
    date: row.lesson_date,
    startTime: row.start_time,
    endTime: row.end_time,
    offeredOn: row.offered_on,
  };
}

// GET /api/instructor/offers
// Lessons the admin has asked this instructor to take, waiting for an answer.
export async function listOffers(req, res, next) {
  try {
    const rows = await Instructor.listPendingOffers(req.user.id);
    res.json({ offers: rows.map(publicOffer) });
  } catch (err) {
    next(err);
  }
}

async function answerOffer(req, res, next, accept) {
  try {
    const offerId = parseId(req.params.id);
    if (!offerId) return res.status(404).json({ message: "Request not found." });

    let note = null;
    if (!accept) {
      note = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
      if (note.length < 3) return res.status(400).json({ message: "Please say briefly why you can't take this lesson." });
      if (note.length > 300) return res.status(400).json({ message: "Please keep the reason under 300 characters." });
    }

    await Instructor.respondToOffer(offerId, req.user.id, accept, note);
    if (!accept) sendOfferDeclinedNotice(offerId);
    res.json({ message: accept ? "Lesson accepted." : "Lesson declined. The admin will find someone else." });
  } catch (err) {
    if (err instanceof Instructor.OfferError) return res.status(err.status).json({ message: err.message });
    next(err);
  }
}

// POST /api/instructor/offers/:id/accept
export const acceptOffer = (req, res, next) => answerOffer(req, res, next, true);

// POST /api/instructor/offers/:id/decline   body: { reason }
export const declineOffer = (req, res, next) => answerOffer(req, res, next, false);

// ---------- Can't make it: cover requests (FSDP-69) ----------

// Tells every admin by notice and email, linking to their Cover Requests page.
async function tellAdminsAboutCover(requestId, session, instructorName, reason) {
  const when = `${longDate(session.session_date)}, ${clock(session.start_time)} to ${clock(session.end_time)}`;
  const adminIds = await Instructor.listAdminIds();
  await Promise.all(adminIds.map((adminId) => notify({
    userId: adminId,
    type: "cover_request",
    title: `Cover needed: ${session.title}, ${longDate(session.session_date)}`,
    body: `${instructorName} can't teach ${session.title} at ${session.centre} on ${when}. Reason: ${reason}`,
    dedupeKey: `cover-request:${requestId}:${adminId}`,
    email: {
      subject: `Cover needed: ${session.title}, ${longDate(session.session_date)}`,
      paragraphs: [
        `${instructorName} can't teach this class and has asked for cover.`,
        `Class: ${session.title}`,
        `When: ${when}`,
        `Where: ${session.centre}`,
        `Reason: ${reason}`,
        "Please offer it to another instructor, or cancel it if nobody can take it.",
      ],
      button: { label: "Open Cover Requests", path: "/admin/cover-requests" },
    },
  })));
}

// POST /api/instructor/sessions/:id/cover-request   body: { reason }
// The instructor can't teach this class. The lesson stays on for students; the
// admin offers it to another instructor, who accepts it from their bell.
export async function requestCover(req, res, next) {
  try {
    const session = await findOwnSession(req, res);
    if (!session) return;

    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    if (reason.length < 3) return res.status(400).json({ message: "Please say briefly why you can't make it." });
    if (reason.length > 300) return res.status(400).json({ message: "Please keep the reason under 300 characters." });

    if (session.status !== "scheduled") return res.status(400).json({ message: "This class is no longer scheduled." });
    if (session.cover_status === "open") {
      return res.status(409).json({ message: "You've already asked for cover. The admin is finding someone." });
    }
    if (!session.can_request_cover) {
      return res.status(400).json({
        message: `Cover must be asked for at least ${Instructor.COVER_NOTICE_HOURS} hours before the class starts. Please contact the dojo directly.`,
      });
    }

    const requestId = await Instructor.createCoverRequest(session.id, req.user.id, reason);
    if (!requestId) return res.status(409).json({ message: "Cover has already been asked for this class." });

    const instructorName = await Instructor.findUserName(req.user.id);
    await tellAdminsAboutCover(requestId, session, instructorName, reason);

    const updated = await Instructor.findSession(session.id, req.user.id);
    res.status(201).json({ session: publicRosterSession(updated) });
  } catch (err) {
    next(err);
  }
}

// ---------- Instructor leave (migration 019) ----------

const MAX_LEAVE_DAYS = 92; // about 3 months; longer absences go through the admin
const MAX_LEAVE_REASON = 300;

function publicLeave(row) {
  return {
    id: row.id,
    startDate: row.start_date,
    endDate: row.end_date,
    reason: row.reason,
    hasStarted: row.has_started,
    waitingForCover: row.waiting,
    covered: row.covered,
  };
}

// "Wed 10 Dec" or "Wed 10 Dec to Sat 20 Dec".
const leaveRange = (from, to) => (from === to ? longDate(from) : `${longDate(from)} to ${longDate(to)}`);

// Checks ?from= and ?to= (or the body's). Returns { from, to } or sends a 400.
function readLeaveDates(source, res) {
  const { from, to } = source || {};
  if (!isValidDate(from) || !isValidDate(to)) {
    res.status(400).json({ message: "Pick a start and an end date." });
    return null;
  }
  if (from < singaporeToday()) {
    res.status(400).json({ message: "Leave can't start in the past." });
    return null;
  }
  if (to < from) {
    res.status(400).json({ message: "The end date must be on or after the start date." });
    return null;
  }
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 + 1 > MAX_LEAVE_DAYS) {
    res.status(400).json({ message: "Leave can be up to 3 months at a time. For longer, please speak to the admin." });
    return null;
  }
  return { from, to };
}

function previewClass(row) {
  return {
    ...publicSession(row),
    // cover: "will_ask" (gets a cover request), "already_asked", or "too_late"
    // (less than 12 hours away, so the instructor must call the dojo).
    cover: row.cover_open ? "already_asked" : row.can_request_cover ? "will_ask" : "too_late",
  };
}

// GET /api/instructor/leave  Leave that hasn't ended yet.
export async function listLeave(req, res, next) {
  try {
    res.json({ leave: (await Instructor.listLeave(req.user.id)).map(publicLeave), coverNoticeHours: Instructor.COVER_NOTICE_HOURS });
  } catch (err) {
    next(err);
  }
}

// GET /api/instructor/leave/preview?from=YYYY-MM-DD&to=YYYY-MM-DD
// What taking leave on those dates would affect, before the instructor confirms.
export async function previewLeave(req, res, next) {
  try {
    const dates = readLeaveDates(req.query, res);
    if (!dates) return;
    const [overlap, preview] = await Promise.all([
      Instructor.findOverlappingLeave(req.user.id, dates.from, dates.to),
      Instructor.previewLeave(req.user.id, dates.from, dates.to),
    ]);
    res.json({
      ...dates,
      overlap: overlap ? { startDate: overlap.start_date, endDate: overlap.end_date } : null,
      classes: preview.classes.map(previewClass),
      privateLessons: preview.privateLessons.map(publicPrivateLesson),
    });
  } catch (err) {
    next(err);
  }
}

// One notice to each admin for the whole leave, not one per class.
async function tellAdminsAboutLeave(instructorName, dates, reason, classes, privateLessons) {
  const range = leaveRange(dates.from, dates.to);
  const lessonLine = (l) => `${longDate(l.session_date ?? l.lesson_date)}, ${clock(l.start_time)}: ${l.title ?? `Private lesson with ${l.student_name}`} at ${l.centre}`;
  const needCover = classes.filter((c) => c.requested);
  const tooLate = classes.filter((c) => !c.requested);
  const summary = [
    needCover.length ? `${needCover.length} ${needCover.length === 1 ? "class needs" : "classes need"} cover` : null,
    privateLessons.length ? `${privateLessons.length} private ${privateLessons.length === 1 ? "lesson" : "lessons"} to sort out` : null,
    tooLate.length ? `${tooLate.length} too close to ask for cover online` : null,
  ].filter(Boolean).join(", ") || "no lessons affected";

  // Each email paragraph is its own <p>, so every lesson gets its own line.
  const section = (heading, list) => (list.length ? [heading, ...list.map((l) => `• ${lessonLine(l)}`)] : []);
  const paragraphs = [
    `${instructorName} is on leave ${range}${reason ? ` (${reason})` : ""}.`,
    ...section("Cover requests sent for:", needCover),
    ...section(`Less than ${Instructor.COVER_NOTICE_HOURS} hours away, so not asked online. Please sort these out directly:`, tooLate),
    ...section("Private lessons in this time (offer them to someone else or reschedule):", privateLessons),
  ];

  const adminIds = await Instructor.listAdminIds();
  await Promise.all(adminIds.map((adminId) => notify({
    userId: adminId,
    type: "cover_request",
    title: `${instructorName} on leave ${range}`,
    body: `${instructorName} is on leave ${range}: ${summary}.`,
    dedupeKey: `leave:${dates.leaveId}:${adminId}`,
    email: {
      subject: `${instructorName} on leave ${range}`,
      paragraphs,
      button: { label: "Open Cover Requests", path: "/admin/cover-requests" },
    },
  })));
}

// POST /api/instructor/leave   body: { from, to, reason? }
// Takes the leave and asks for cover for every class in it at once.
export async function takeLeave(req, res, next) {
  try {
    const dates = readLeaveDates(req.body, res);
    if (!dates) return;
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    if (reason.length > MAX_LEAVE_REASON) {
      return res.status(400).json({ message: `Please keep the reason under ${MAX_LEAVE_REASON} characters.` });
    }

    // What was on before, so the notice can say what got asked and what didn't.
    const before = await Instructor.previewLeave(req.user.id, dates.from, dates.to);
    const saved = await Instructor.createLeave(req.user.id, dates.from, dates.to, reason || null);
    if (saved.error === "overlap") {
      return res.status(409).json({ message: "You already have leave on some of these days. Cancel it first, or pick other dates." });
    }

    const requestedSessions = new Set(saved.requests.map((r) => r.session_id));
    const classes = before.classes
      .filter((c) => !c.cover_open)
      .map((c) => ({ ...c, requested: requestedSessions.has(c.id) }));
    const instructorName = await Instructor.findUserName(req.user.id);
    await tellAdminsAboutLeave(instructorName, { ...dates, leaveId: saved.leaveId }, reason, classes, before.privateLessons);

    res.status(201).json({
      coverRequested: saved.requests.length,
      leave: (await Instructor.listLeave(req.user.id)).map(publicLeave),
    });
  } catch (err) {
    next(err);
  }
}

// DELETE /api/instructor/leave/:id
// Cancels leave. Classes nobody has agreed to cover yet come back to the
// instructor; ones already covered stay with whoever took them.
export async function cancelLeave(req, res, next) {
  try {
    const leaveId = parseId(req.params.id);
    const result = leaveId && (await Instructor.cancelLeave(leaveId, req.user.id));
    if (!result) return res.status(404).json({ message: "Leave not found, or it has already ended or been cancelled." });

    if (result.withdrawn > 0) {
      const instructorName = await Instructor.findUserName(req.user.id);
      const adminIds = await Instructor.listAdminIds();
      await Promise.all(adminIds.map((adminId) => notify({
        userId: adminId,
        type: "cover_request",
        title: `${instructorName} cancelled their leave`,
        body: `${instructorName} is back. ${result.withdrawn} cover ${result.withdrawn === 1 ? "request was" : "requests were"} withdrawn, so they're teaching those classes again.`,
        dedupeKey: `leave-cancelled:${leaveId}:${adminId}`,
      })));
    }

    res.json({ withdrawn: result.withdrawn, leave: (await Instructor.listLeave(req.user.id)).map(publicLeave) });
  } catch (err) {
    next(err);
  }
}

// ---------- Student training progress (FSDP-21) ----------

// GET /api/instructor/students/:id/progress
// One of the instructor's students: belt, readiness for the next belt, how
// often they've come lately, and their recent lessons with this instructor.
// Students who haven't trained with or booked this instructor in the last
// 3 months look the same as students who don't exist.
export async function getStudentProgress(req, res, next) {
  try {
    const studentId = parseId(req.params.id);
    if (!studentId) return res.status(404).json({ message: "Student not found." });

    const [progressRows, changeRows] = await Promise.all([
      Instructor.listGradingProgress(req.user.id),
      Instructor.listStudentAttendanceChange(req.user.id),
    ]);
    const row = progressRows.find((r) => r.id === studentId);
    if (!row) return res.status(404).json({ message: "Student not found." });
    const change = changeRows.find((r) => r.id === studentId);

    res.json({
      student: {
        ...gradingProgress(row),
        beltAwardedOn: row.belt_awarded_on,
        monthsAtBelt: row.months_at_belt,
      },
      attendance: {
        recent: change?.recent ?? 0,
        previous: change?.previous ?? 0,
        lastAttended: change?.last_attended ?? null,
        droppedOff: change ? droppedOff(change) : false,
      },
    });
  } catch (err) {
    next(err);
  }
}

// ---------- Attendance history (FSDP-13) ----------

const MARKS = ["present", "late", "absent", "excused", "not_marked"];
const HISTORY_PAGE_SIZE = 20;

// Counts per mark, plus the attendance rate out of the lessons that were marked.
function markSummary(counts) {
  const [present, late, absent, excused, notMarked] = MARKS.map((mark) => counts[mark] ?? 0);
  const marked = present + late + absent + excused;
  return { present, late, absent, excused, notMarked, rate: ratePercent(present + late, marked) };
}

// GET /api/instructor/students/:id/attendance?from=YYYY-MM-DD&to=YYYY-MM-DD&offset=0
// One student's lessons with this instructor between two dates, newest first, a
// page at a time, plus a summary for the whole range. Leave out from for no
// start date, or to for no end date. Only lessons this instructor taught show.
export async function getStudentAttendance(req, res, next) {
  try {
    const studentId = parseId(req.params.id);
    if (!studentId) return res.status(404).json({ message: "Student not found." });

    const from = req.query.from || null;
    const to = req.query.to || null;
    if ((from && !isValidDate(from)) || (to && !isValidDate(to))) {
      return res.status(400).json({ message: "Dates must be valid dates." });
    }
    if (from && to && from > to) {
      return res.status(400).json({ message: "The start date must be on or before the end date." });
    }
    const offset = Number(req.query.offset || 0);
    if (!Number.isInteger(offset) || offset < 0) return res.status(400).json({ message: "Offset must be 0 or more." });

    // One extra row tells us whether there's another page.
    const [rows, counts] = await Promise.all([
      Instructor.listStudentLessons(req.user.id, studentId, from, to, HISTORY_PAGE_SIZE + 1, offset),
      Instructor.countStudentLessons(req.user.id, studentId, from, to),
    ]);

    res.json({
      from,
      to,
      summary: markSummary(counts),
      hasMore: rows.length > HISTORY_PAGE_SIZE,
      lessons: rows.slice(0, HISTORY_PAGE_SIZE).map((row) => ({
        kind: row.kind,
        id: row.id,
        title: row.title,
        centre: row.centre,
        date: row.lesson_date,
        startTime: row.start_time,
        status: row.status,
      })),
    });
  } catch (err) {
    next(err);
  }
}

// ---------- Assessing students at a grading (FSDP-18, FSDP-75) ----------

// FOR TESTING ONLY: add GRADING_TEST_MODE=true to backend/.env to let the
// examiner assess before the grading day. Never set it on the live site.
const gradingTestMode = () => process.env.GRADING_TEST_MODE === "true";
const SIGNATURE_PREFIX = "data:image/png;base64,";
const MAX_SIGNATURE_LENGTH = 300_000; // about 220 KB of PNG, far more than a signature needs
const MAX_FEEDBACK_LENGTH = 2000;

function publicCandidate(row) {
  const progress = gradingProgress(row);
  return {
    applicationId: row.application_id,
    ...progress,
    monthsAtBelt: row.months_at_belt,
    assessment: row.assessment_id
      ? {
          status: row.assessment_status, // draft or submitted
          result: row.result,
          feedback: row.feedback,
          signature: row.signature_data,
          signedAt: row.signed_at,
          monthsAtRank: row.months_at_rank,
          assessedBy: row.assessed_by,
        }
      : null,
  };
}

// The grading, if this instructor is its examiner. Sends 404 or 403 otherwise.
async function findExaminedGrading(req, res) {
  const gradingId = parseId(req.params.id);
  const grading = gradingId && (await Instructor.findGrading(gradingId));
  if (!grading) {
    res.status(404).json({ message: "Grading not found." });
    return null;
  }
  if (!onPanel(grading, req.user.id)) {
    res.status(403).json({ message: "Only the grading's panel, chosen by the admin, can see or assess it." });
    return null;
  }
  return grading;
}

const canAssess = (grading) => grading.status !== "cancelled" && (grading.has_started || gradingTestMode());

// GET /api/instructor/gradings/:id/assessments
export async function getAssessments(req, res, next) {
  try {
    const grading = await findExaminedGrading(req, res);
    if (!grading) return;
    const rows = await Instructor.listCandidates(grading.id);
    res.json({
      grading: { ...publicGrading(grading), isExaminer: true, isChief: grading.examiner_id === req.user.id },
      canAssess: canAssess(grading),
      testMode: gradingTestMode() && !grading.has_started,
      candidates: rows.map(publicCandidate),
    });
  } catch (err) {
    next(err);
  }
}

const MAX_SHEET_ITEMS = 500;
const SAVE_ERRORS = {
  not_candidate: [404, (name) => `${name} isn't an approved candidate in this grading.`],
  submitted: [409, (name) => `${name}'s assessment has already been submitted, so it can't be changed.`],
};

// Checks one candidate's assessment from the request. Returns a cleaned-up copy,
// or { problem } in words for the examiner. A draft can be half-done.
// Submitting needs Pass or Fail, a signature, and feedback when it's a Fail
// (feedback on a Pass is optional, so a big grading goes quickly).
function cleanAssessment(raw, submit) {
  const result = raw.result ?? null;
  const feedback = typeof raw.feedback === "string" && raw.feedback.trim() ? raw.feedback.trim() : null;
  const signature = typeof raw.signature === "string" && raw.signature ? raw.signature : null;

  if (result !== null && result !== "pass" && result !== "fail") return { problem: "Result must be Pass or Fail." };
  if (feedback && feedback.length > MAX_FEEDBACK_LENGTH) {
    return { problem: `Please keep feedback under ${MAX_FEEDBACK_LENGTH} characters.` };
  }
  if (signature && (!signature.startsWith(SIGNATURE_PREFIX) || signature.length > MAX_SIGNATURE_LENGTH)) {
    return { problem: "The signature couldn't be read. Please clear it and sign again." };
  }
  if (submit) {
    if (!result) return { problem: "Choose Pass or Fail before submitting." };
    if (result === "fail" && (!feedback || feedback.length < 3)) return { problem: "Add feedback for a Fail before submitting." };
    if (!signature) return { problem: "Sign the assessment before submitting." };
  }
  return { result, feedback, signature, submit };
}

// The grading, if this instructor is its examiner and assessing is open now.
async function findAssessableGrading(req, res) {
  const grading = await findExaminedGrading(req, res);
  if (!grading) return null;
  if (!canAssess(grading)) {
    res.status(400).json({
      message: grading.status === "cancelled" ? "This grading was cancelled." : "Assessments open on the grading day.",
    });
    return null;
  }
  return grading;
}

// Saves the items, or sends the error. Returns the updated candidate rows.
async function saveAndList(res, grading, examinerId, items) {
  const saved = await Instructor.saveAssessments(grading.id, examinerId, items);
  const rows = await Instructor.listCandidates(grading.id);
  if (saved.error) {
    const name = rows.find((r) => r.application_id === saved.applicationId)?.full_name ?? "This candidate";
    const [code, message] = SAVE_ERRORS[saved.error];
    res.status(code).json({ message: message(name) });
    return null;
  }
  return rows;
}

// PUT /api/instructor/gradings/:id/assessments/:applicationId  (the 1-on-1 form)
// Body: { result: "pass" | "fail" | null, feedback, signature (PNG data URL) | null, submit: boolean }
export async function saveAssessment(req, res, next) {
  try {
    const grading = await findAssessableGrading(req, res);
    if (!grading) return;

    const applicationId = parseId(req.params.applicationId);
    if (!applicationId) return res.status(404).json({ message: "Candidate not found." });
    const body = req.body || {};
    const item = cleanAssessment(body, body.submit === true);
    if (item.problem) return res.status(400).json({ message: item.problem });

    const rows = await saveAndList(res, grading, req.user.id, [{ ...item, applicationId }]);
    if (!rows) return;
    res.json({ candidate: publicCandidate(rows.find((r) => r.application_id === applicationId)) });
  } catch (err) {
    next(err);
  }
}

// PUT /api/instructor/gradings/:id/assessments  (the grading sheet, for big gradings)
// Body: { items: [{ applicationId, result, feedback, signature? }], signature, submit }
// Saves many candidates at once: drafts as the examiner clicks through the
// sheet, then one signature to submit everyone graded. All save or none do.
// An item's own signature (a draft signed on the 1-on-1 form) wins over the shared one.
export async function saveAssessmentSheet(req, res, next) {
  try {
    const grading = await findAssessableGrading(req, res);
    if (!grading) return;

    const body = req.body || {};
    const submit = body.submit === true;
    if (!Array.isArray(body.items) || body.items.length === 0) {
      return res.status(400).json({ message: "Grade at least one candidate first." });
    }
    if (body.items.length > MAX_SHEET_ITEMS) {
      return res.status(400).json({ message: `Save at most ${MAX_SHEET_ITEMS} candidates at a time.` });
    }

    const rows = await Instructor.listCandidates(grading.id);
    const nameOf = (id) => rows.find((r) => r.application_id === id)?.full_name ?? "A candidate";
    const items = [];
    const seen = new Set();
    for (const raw of body.items) {
      const applicationId = parseId(raw?.applicationId);
      if (!applicationId || seen.has(applicationId)) return res.status(400).json({ message: "Each candidate can only be listed once." });
      seen.add(applicationId);
      const item = cleanAssessment({ ...raw, signature: raw.signature || body.signature }, submit);
      if (item.problem) return res.status(400).json({ message: `${nameOf(applicationId)}: ${item.problem}` });
      items.push({ ...item, applicationId });
    }

    const updated = await saveAndList(res, grading, req.user.id, items);
    if (!updated) return;
    res.json({ candidates: updated.map(publicCandidate) });
  } catch (err) {
    next(err);
  }
}

// ---------- Calendar: Past lessons tab ----------

// GET /api/instructor/past-lessons?offset=0
// The instructor's past lessons, newest first, 20 at a time, with who came.
export async function getPastLessons(req, res, next) {
  try {
    const offset = Number(req.query.offset || 0);
    if (!Number.isInteger(offset) || offset < 0) return res.status(400).json({ message: "Offset must be 0 or more." });

    // One extra row tells us whether there's another page.
    const rows = await Instructor.listPastLessons(req.user.id, HISTORY_PAGE_SIZE + 1, offset);
    res.json({
      hasMore: rows.length > HISTORY_PAGE_SIZE,
      lessons: rows.slice(0, HISTORY_PAGE_SIZE).map((row) => ({
        kind: row.kind,
        id: row.id,
        title: row.title,
        centre: row.centre,
        studentName: row.student_name,
        date: row.lesson_date,
        startTime: row.start_time,
        attendanceClosed: row.attendance_closed,
        ...markSummary(row),
      })),
    });
  } catch (err) {
    next(err);
  }
}

export async function getGradingPanel(req, res, next) {
  try {
    const grading = await findExaminedGrading(req, res);
    if (!grading) return;
    const session = await findGradingSession(grading.id);
    const candidates = (await listPanelCandidates(grading.id)).map((row) => toCandidate(row, session));
    res.json({
      session,
      isChief: grading.examiner_id === req.user.id,
      canAssess: canAssess(grading),
      candidates,
      counts: candidateCounts(candidates),
    });
  } catch (err) {
    next(err);
  }
}