import * as Admin from "../model/adminModel.js";
import * as Lessons from "../model/privateLessonModel.js";
import * as Grading from "../model/adminGradingModel.js";
import * as Cover from "../model/adminCoverModel.js";
import * as Closures from "../model/closureModel.js";
import * as Holidays from "../model/holidayModel.js";
import { announceClosure } from "../utils/closureNotices.js";
import { closeHoliday, applyHolidayClosures, syncHolidays } from "../utils/holidaySync.js";
import { sendOfferNotice } from "../model/lessonOfferModel.js";
import {
  privateLessonScheduled, privateLessonClosed, lessonCancelled, gradingPanelChanged, privateGradingScheduled, clock,
} from "../utils/notices.js";
import { addDays, dateFromToday, isValidDate, isValidTime, mondayOf } from "../utils/schedule.js";
import { checkEligibility, toCandidate, candidateCounts } from "../utils/gradingPanel.js";
import {
  markScheduledFor as linkPrivateGradingRequest,
  findOpenRequestId,
} from "../model/privateGradingRequestModel.js"; // FSDP-104

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const badRequest = (message) => new HttpError(400, message);
const notFound = (message) => new HttpError(404, message);

function handle(fn) {
  return async (req, res, next) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof HttpError || err instanceof Lessons.LessonError || err instanceof Closures.ClosureError) {
        return res.status(err.status).json({ message: err.message });
      }
      next(err);
    }
  };
}

function parseId(value, label = "ID") {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0 || id > 2147483647) throw badRequest(`${label} is not valid.`);
  return id;
}

function optionalId(value, label) {
  if (value === undefined || value === null || value === "") return undefined;
  return parseId(value, label);
}

function text(value, label, { min = 1, max = 255, required = true } = {}) {
  if (value !== undefined && value !== null && typeof value !== "string") throw badRequest(`${label} must be text.`);
  const trimmed = (value || "").trim();
  if (!trimmed && !required) return "";
  if (trimmed.length < min) throw badRequest(`Please enter the ${label.toLowerCase()}.`);
  if (trimmed.length > max) throw badRequest(`${label} must be ${max} characters or fewer.`);
  return trimmed;
}

function bool(value, label) {
  if (typeof value !== "boolean") throw badRequest(`${label} must be true or false.`);
  return value;
}

function validDate(value, label = "Date") {
  if (!isValidDate(value)) throw badRequest(`${label} must be a valid date.`);
  return value;
}

function timeRange(startTime, endTime) {
  if (!isValidTime(startTime)) throw badRequest("Start time must be a valid time.");
  if (!isValidTime(endTime)) throw badRequest("End time must be a valid time.");
  if (endTime <= startTime) throw badRequest("End time must be after start time.");
  return { startTime, endTime };
}

async function validateCentre(body, excludeId) {
  const name = text(body.name, "Dojo name", { min: 2, max: 100 });
  const address = text(body.address, "Address", { required: false, max: 255 }) || null;
  if (await Admin.findCentreByName(name, excludeId)) throw new HttpError(409, "A dojo with this name already exists.");
  return { name, address };
}

export const overview = handle(async (req, res) => {
  const weekStart = mondayOf(dateFromToday(0));
  const weekEnd = addDays(weekStart, 6);
  res.json({ weekStart, weekEnd, ...(await Admin.getOverview({ from: weekStart, to: weekEnd })) });
});

export const listCentres = handle(async (req, res) => {
  res.json({ centres: await Admin.listCentres() });
});

export const createCentre = handle(async (req, res) => {
  const data = await validateCentre(req.body);
  res.status(201).json({ centre: await Admin.createCentre(data) });
});

export const updateCentre = handle(async (req, res) => {
  const id = parseId(req.params.id, "Dojo ID");
  if (!(await Admin.findCentreById(id))) throw notFound("Dojo not found.");
  const data = await validateCentre(req.body, id);
  res.json({ centre: await Admin.updateCentre(id, data) });
});

export const setCentreStatus = handle(async (req, res) => {
  const id = parseId(req.params.id, "Dojo ID");
  const centre = await Admin.setCentreActive(id, bool(req.body.isActive, "Active"));
  if (!centre) throw notFound("Dojo not found.");
  res.json({ centre });
});

export const listInstructors = handle(async (req, res) => {
  res.json({ instructors: await Admin.listInstructors() });
});

export const getSchedule = handle(async (req, res) => {
  const requested = req.query.week || dateFromToday(0);
  if (!isValidDate(requested)) throw badRequest("Week must be a valid date.");
  const weekStart = mondayOf(requested);
  const weekEnd = addDays(weekStart, 6);
  const filters = {
    from: weekStart,
    to: weekEnd,
    centreId: optionalId(req.query.centreId, "Dojo ID"),
    instructorId: optionalId(req.query.instructorId, "Instructor ID"),
    includeCancelled: req.query.includeCancelled === "true",
  };
  const [classes, privateLessons] = await Promise.all([
    Admin.listSchedule(filters),
    Admin.listScheduledPrivateLessons(filters),
  ]);
  const items = [...classes.map((item) => ({ ...item, kind: "class" })), ...privateLessons].sort(
    (a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime) || a.centreName.localeCompare(b.centreName)
  );
  const closures = await Closures.listClosures({ from: weekStart, to: weekEnd, centreId: filters.centreId ?? null });
  res.json({ weekStart, weekEnd, items, closures });
});



export const listAttendance = handle(async (req, res) => {
  const from = validDate(req.query.from || dateFromToday(-6), "From date");
  const to = validDate(req.query.to || dateFromToday(0), "To date");
  if (to < from) throw badRequest("The end date must be on or after the start date.");
  if (addDays(from, 92) < to) throw badRequest("Please choose a range of 3 months or less.");
  const student = text(req.query.student, "Student search", { required: false, max: 100 }) || undefined;
  const sessions = await Admin.listAttendanceSessions({
    from,
    to,
    centreId: optionalId(req.query.centreId, "Dojo ID"),
    instructorId: optionalId(req.query.instructorId, "Instructor ID"),
    student,
  });
  res.json({ from, to, sessions });
});

export const getSessionAttendance = handle(async (req, res) => {
  const id = parseId(req.params.id, "Session ID");
  const session = await Admin.findAttendanceSession(id);
  if (!session) throw notFound("Session not found.");
  res.json({ session, students: await Admin.listSessionStudents(id) });
});

function monthStart(value) {
  return `${value.slice(0, 7)}-01`;
}

function monthEnd(value) {
  const [y, m] = value.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  return `${value.slice(0, 7)}-${String(last).padStart(2, "0")}`;
}

function shiftMonths(value, months) {
  const [y, m] = value.split("-").map(Number);
  const date = new Date(y, m - 1 + months, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-01`;
}

export const dashboard = handle(async (req, res) => {
  const view = req.query.view === "monthly" ? "monthly" : "daily";
  const today = dateFromToday(0);

  if (view === "daily") {
    const yesterday = addDays(today, -1);
    const weekFrom = addDays(today, -6);
    const [todayTotals, yesterdayTotals, weekTotals, series, centres, todayClasses, todaySessions] = await Promise.all([
      Admin.getAttendanceTotals({ from: today, to: today }),
      Admin.getAttendanceTotals({ from: yesterday, to: yesterday }),
      Admin.getAttendanceTotals({ from: weekFrom, to: today }),
      Admin.getDailyAttendance({ from: addDays(today, -13), to: today }),
      Admin.getCentreAttendance({ from: weekFrom, to: today }),
      Admin.listSchedule({ from: today, to: today }),
      Admin.listAttendanceSessions({ from: today, to: today }),
    ]);
    const counts = new Map(todaySessions.map((s) => [`session-${s.id}`, s]));
    const classes = todayClasses.map((item) => {
      const session = counts.get(item.id);
      return {
        ...item,
        sessionId: session?.id ?? null,
        booked: session?.booked ?? 0,
        attended: session ? session.present + session.late : 0,
        absent: session?.absent ?? 0,
      };
    });
    return res.json({
      view, today,
      period: { from: today, to: today, label: "Today" },
      totals: { ...todayTotals, classesScheduled: todayClasses.length },
      previous: { label: "yesterday", ...yesterdayTotals },
      rolling: { label: "last 7 days", from: weekFrom, to: today, ...weekTotals },
      series, centres, classes,
    });
  }

  const from = monthStart(today);
  const to = monthEnd(today);
  const lastFrom = shiftMonths(today, -1);
  const lastTo = monthEnd(lastFrom);
  const [monthTotals, lastTotals, series, centres] = await Promise.all([
    Admin.getAttendanceTotals({ from, to: today }),
    Admin.getAttendanceTotals({ from: lastFrom, to: lastTo }),
    Admin.getMonthlyAttendance({ from: shiftMonths(today, -5), to: today }),
    Admin.getCentreAttendance({ from, to: today }),
  ]);
  res.json({
    view, today,
    period: { from, to, label: "This month" },
    totals: monthTotals,
    previous: { label: "last month", ...lastTotals },
    series, centres,
  });
});

export const listBelts = handle(async (req, res) => {
  res.json({ belts: await Admin.listBelts() });
});

export const searchStudents = handle(async (req, res) => {
  const query = text(req.query.q, "Search", { required: false, max: 100 }) || undefined;
  const result = await Admin.searchStudents({
    query,
    centreId: optionalId(req.query.centreId, "Dojo ID"),
    beltId: optionalId(req.query.beltId, "Belt ID"),
    limit: 50,
  });
  res.json({ ...result, limit: 50 });
});

export const getStudent = handle(async (req, res) => {
  const id = parseId(req.params.id, "Student ID");
  const student = await Admin.findStudentProfile(id);
  if (!student) throw notFound("Student not found.");
  const [attendanceSummary, recentAttendance, memberships, gradings] = await Promise.all([
    Admin.getStudentAttendanceSummary(id),
    Admin.listStudentAttendance(id, 10),
    Admin.listStudentMemberships(id),
    Admin.listStudentGradings(id),
  ]);
  res.json({ student, attendanceSummary, recentAttendance, memberships, gradings });
});

const LESSON_VIEWS = ["requests", "upcoming", "past"];
const LESSON_OUTCOMES = ["completed", "no_show"];

function singaporeToday() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });
}

function lessonSlot(body) {
  const date = validDate(body.date, "Lesson date");
  if (date < singaporeToday()) throw badRequest("The lesson date cannot be in the past.");
  const { startTime, endTime } = timeRange(body.startTime, body.endTime);
  const [sh, sm] = startTime.split(":").map(Number);
  const [eh, em] = endTime.split(":").map(Number);
  const minutes = eh * 60 + em - (sh * 60 + sm);
  if (minutes < 30) throw badRequest("A private lesson must be at least 30 minutes.");
  if (minutes > 180) throw badRequest("A private lesson can be at most 3 hours.");
  return { date, startTime, endTime };
}

export const listPrivateLessons = handle(async (req, res) => {
  const view = req.query.view || "requests";
  if (!LESSON_VIEWS.includes(view)) throw badRequest("View must be requests, upcoming or past.");
  const [lessons, counts] = await Promise.all([Lessons.listLessons(view), Lessons.countLessons()]);
  res.json({ view, lessons, counts });
});

export const getInstructorAvailability = handle(async (req, res) => {
  const date = validDate(req.query.date, "Lesson date");
  const { startTime, endTime } = timeRange(req.query.startTime, req.query.endTime);
  const centreId = parseId(req.query.centreId, "Dojo");
  const excludeLessonId = optionalId(req.query.lessonId, "Lesson ID") || null;
  const [instructors, closure] = await Promise.all([
    Lessons.listInstructorAvailability({ date, startTime, endTime, centreId, excludeLessonId }),
    Closures.findClosureFor(date, centreId),
  ]);
  res.json({ instructors, closure });
});

export const createPrivateLesson = handle(async (req, res) => {
  const body = req.body || {};
  await assertOpen(body.date, body.centreId);
  const lesson = await Lessons.scheduleLesson({
    studentId: parseId(body.studentId, "Student"),
    centreId: parseId(body.centreId, "Dojo"),
    instructorId: parseId(body.instructorId, "Instructor"),
    ...lessonSlot(body),
    adminNote: text(body.adminNote, "Note", { required: false, max: 500 }) || null,
    adminId: req.user.id,
  });
  privateLessonScheduled(lesson); // FSDP-54: tell the student (website + email)
  if (lesson.offer) sendOfferNotice(lesson.offer.id);
  res.status(201).json({ lesson });
});

export const schedulePrivateLesson = handle(async (req, res) => {
  const body = req.body || {};
  await assertOpen(body.date, body.centreId);
  const lesson = await Lessons.scheduleLesson({
    lessonId: parseId(req.params.id, "Lesson ID"),
    centreId: parseId(body.centreId, "Dojo"),
    instructorId: parseId(body.instructorId, "Instructor"),
    ...lessonSlot(body),
    adminNote: text(body.adminNote, "Note", { required: false, max: 500 }) || null,
    adminId: req.user.id,
  });
  privateLessonScheduled(lesson); // FSDP-54: tell the student (website + email)
  if (lesson.offer) sendOfferNotice(lesson.offer.id);
  res.json({ lesson });
});

export const changePrivateLessonInstructor = handle(async (req, res) => {
  const lesson = await Lessons.changeInstructor({
    lessonId: parseId(req.params.id, "Lesson ID"),
    instructorId: parseId((req.body || {}).instructorId, "Instructor"),
    adminId: req.user.id,
  });
  if (lesson.offer) sendOfferNotice(lesson.offer.id);
  res.json({ lesson });
});

export const cancelPrivateLesson = handle(async (req, res) => {
  const body = req.body || {};
  const result = await Lessons.cancelLesson({
    lessonId: parseId(req.params.id, "Lesson ID"),
    adminNote: text(body.adminNote, "Reason", { required: false, max: 500 }) || null,
  });
  privateLessonClosed(result.lesson, result.refunded); // FSDP-54: tell the student (website + email)
  res.json(result);
});

export const recordPrivateLessonOutcome = handle(async (req, res) => {
  const outcome = (req.body || {}).outcome;
  if (!LESSON_OUTCOMES.includes(outcome)) throw badRequest("Outcome must be completed or no_show.");
  const lesson = await Lessons.recordOutcome({ lessonId: parseId(req.params.id, "Lesson ID"), outcome });
  res.json({ lesson });
});

export const listCoverRequests = handle(async (req, res) => {
  const view = req.query.view || "open";
  if (!Cover.COVER_VIEWS.includes(view)) throw badRequest("View must be open or recent.");
  res.json({ view, ...(await Cover.listCoverRequests(view)) });
});

function coverFit(row, session) {
  const teachesHere = Boolean(row?.teaches_here);
  const taughtClass = (row?.taught_class ?? 0) > 0 || Boolean(row?.usual_instructor);
  const covers = row?.covers_this_month ?? 0;
  const reasons = [];
  if (teachesHere) reasons.push(`Teaches at ${session.centre.name}`);
  if (taughtClass) reasons.push(`Has taught ${session.title} before`);
  reasons.push(covers === 0 ? "No covers this month" : `${plural(covers, "cover", "covers")} this month`);
  return { teachesHere, taughtClass, coversThisMonth: covers, score: (teachesHere ? 2 : 0) + (taughtClass ? 1 : 0), reasons };
}

function rankForCover(instructors) {
  const pickable = (i) => i.isFree && !i.declined;
  const sorted = [...instructors].sort((a, b) =>
    Number(pickable(b)) - Number(pickable(a))
    || b.fit.score - a.fit.score
    || a.fit.coversThisMonth - b.fit.coversThisMonth
    || a.name.localeCompare(b.name)
  );
  const top = sorted.find(pickable);
  return sorted.map((i) => ({ ...i, suggested: i === top }));
}

export const getCoverAvailability = handle(async (req, res) => {
  const request = await Cover.findCoverRequest(parseId(req.params.id, "Cover request"));
  if (!request) throw notFound("Cover request not found.");
  const { session } = request;
  const declinedIds = new Set(request.declined.map((d) => d.id));
  const instructors = await Lessons.listInstructorAvailability({
    date: session.date,
    startTime: session.startTime,
    endTime: session.endTime,
    centreId: session.centre.id,
    excludeSessionId: session.id,
  });
  const fit = await Cover.listCoverFit(session.id);
  const candidates = instructors
    .filter((i) => i.id !== request.originalInstructor.id && i.id !== request.teachingInstructor.id)
    .map((i) => ({ ...i, declined: declinedIds.has(i.id), fit: coverFit(fit.get(i.id), session) }));
  const ranked = rankForCover(candidates);
  res.json({ instructors: ranked, suggestedId: ranked.find((i) => i.suggested)?.id ?? null });
});

export const offerCover = handle(async (req, res) => {
  const result = await Cover.offerCover({
    requestId: parseId(req.params.id, "Cover request"),
    instructorId: parseId((req.body || {}).instructorId, "Instructor"),
    adminId: req.user.id,
  });
  sendOfferNotice(result.offerId);
  res.json({ request: result.request });
});

export const closeCoverRequest = handle(async (req, res) => {
  const request = await Cover.closeCoverRequest({ requestId: parseId(req.params.id, "Cover request"), user: req.user });
  res.json({ request });
});

export const cancelCoverLesson = handle(async (req, res) => {
  const reason = text((req.body || {}).reason, "Reason", { max: 300 });
  const result = await Cover.cancelCoverLesson({
    requestId: parseId(req.params.id, "Cover request"),
    user: req.user,
    reason,
  });
  if (result.session) {
    for (const a of result.affected) lessonCancelled(a.studentId, result.session, a.refunded);
  }
  res.json({
    request: result.request,
    studentsTold: result.affected.length,
    creditsReturned: result.affected.reduce((sum, a) => sum + a.refunded, 0),
  });
});

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function toApplication(row, session) {
  return {
    id: row.id,
    status: row.status,
    appliedOn: row.applied_on,
    student: { id: row.student_id, name: row.student_name, email: row.student_email },
    currentBelt: row.current_belt_name,
    targetBelt: row.target_belt_name,
    instructorApproval: { by: row.approved_by, on: row.approved_on },
    ...checkEligibility(row, session),
  };
}

export const listGradingSessions = handle(async (req, res) => {
  const sessions = await Grading.listSessions();
  res.json({
    upcoming: sessions.filter((s) => s.isUpcoming),
    past: sessions.filter((s) => !s.isUpcoming).reverse(),
  });
});

const MAX_PANEL_MEMBERS = 3;

function panelInput(body) {
  const examinerId = optionalId(body.examinerId, "Chief examiner") || null;
  const raw = Array.isArray(body.panelIds) ? body.panelIds : [];
  const panelIds = [...new Set(raw.map((id) => parseId(id, "Panel member")))].filter((id) => id !== examinerId);
  if (panelIds.length > MAX_PANEL_MEMBERS) throw badRequest(`A panel can have up to ${MAX_PANEL_MEMBERS} instructors besides the chief examiner.`);
  if (panelIds.length > 0 && !examinerId) throw badRequest("Please choose a chief examiner before adding panel members.");
  return { examinerId, panelIds };
}

function gradingEnd(startTime) {
  const [h, m] = startTime.split(":").map(Number);
  const total = Math.min(h * 60 + m + Lessons.GRADING_HOURS * 60, 23 * 60 + 59);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

async function panelAvailability({ date, startTime, centreId, gradingId = null }) {
  const instructors = await Lessons.listInstructorAvailability({ date, startTime, endTime: gradingEnd(startTime), centreId });
  return instructors.map((i) => {
    const conflicts = i.conflicts.filter((c) => !(c.kind === "grading" && c.refId === gradingId));
    return { ...i, isFree: conflicts.length === 0, conflicts };
  });
}

async function assertPanelFree({ date, startTime, centreId, gradingId = null }, ids) {
  if (ids.length === 0) return;
  const availability = await panelAvailability({ date, startTime, centreId, gradingId });
  const found = new Map(availability.map((i) => [i.id, i]));
  for (const id of ids) {
    const instructor = found.get(id);
    if (!instructor) throw badRequest("Every panel member must be an instructor.");
    if (!instructor.isFree) {
      const c = instructor.conflicts[0];
      const travel = c.travelOnly ? ", too close to travel between dojos" : "";
      throw new HttpError(
        409,
        `${instructor.name} isn't free for this grading. They have ${c.kind === "grading" ? "another grading" : c.label} at ${c.centreName}, ${clock(c.startTime)} to ${clock(c.endTime)}${travel}.`
      );
    }
  }
}

function announcePanel(session, { oldExaminerId = null, oldMemberIds = [] } = {}) {
  const before = new Set([oldExaminerId, ...oldMemberIds].filter(Boolean));
  const memberIds = session.panel.map((p) => p.id);
  const now = new Set([session.examiner?.id, ...memberIds].filter(Boolean));
  if (session.examiner && session.examiner.id !== oldExaminerId) gradingPanelChanged(session.examiner.id, session, "chief");
  for (const id of memberIds) if (!before.has(id)) gradingPanelChanged(id, session, "member");
  for (const id of before) if (!now.has(id)) gradingPanelChanged(id, session, "removed");
}

export const getPanelAvailability = handle(async (req, res) => {
  const date = validDate(req.query.date, "Grading date");
  if (!isValidTime(req.query.startTime)) throw badRequest("Start time must be a valid time.");
  const centreId = parseId(req.query.centreId, "Dojo");
  const gradingId = optionalId(req.query.gradingId, "Grading") || null;
  res.json({
    hours: Lessons.GRADING_HOURS,
    instructors: await panelAvailability({ date, startTime: req.query.startTime, centreId, gradingId }),
  });
});

export const setGradingPanel = handle(async (req, res) => {
  const session = await Grading.findSession(parseId(req.params.id, "Grading ID"));
  if (!session) throw notFound("Grading session not found.");
  if (!session.isUpcoming) throw new HttpError(409, "This grading has already taken place, so its panel can't change.");
  const { examinerId, panelIds } = panelInput(req.body || {});
  if (!examinerId) throw badRequest("Please choose a chief examiner.");
  const slot = { date: session.gradingDate, startTime: session.startTime, centreId: session.centre.id, gradingId: session.id };
  await assertPanelFree(slot, [examinerId, ...panelIds]);
  const before = await Grading.setPanel(session.id, { examinerId, panelIds });
  const updated = await Grading.findSession(session.id);
  announcePanel(updated, before);
  res.json({ session: updated });
});

export const getGradingPanel = handle(async (req, res) => {
  const session = await Grading.findSession(parseId(req.params.id, "Grading ID"));
  if (!session) throw notFound("Grading session not found.");
  const candidates = (await Grading.listPanelCandidates(session.id)).map((row) => toCandidate(row, session, { withEmail: true }));
  res.json({ session, candidates, counts: candidateCounts(candidates) });
});

function standingOf(row) {
  const classes = { have: row.classes_since_belt ?? 0, need: row.min_classes_at_rank ?? 0 };
  const months = { have: row.months_at_belt ?? 0, need: row.min_months_at_rank ?? 0 };
  const reasons = [];
  if (!row.current_belt_id) reasons.push("No belt recorded for this student yet");
  else if (!row.next_belt_id) reasons.push(`Already at ${row.current_belt_name}, the highest belt on record`);
  else {
    if (classes.have < classes.need) reasons.push(`${plural(classes.need - classes.have, "more class", "more classes")} needed (${classes.have} of ${classes.need})`);
    if (months.have < months.need) reasons.push(`${plural(months.need - months.have, "more month", "more months")} at ${row.current_belt_name} needed (${months.have} of ${months.need})`);
  }
  if (!row.member_today) reasons.push("No active membership");
  return {
    student: { id: row.student_id, name: row.student_name, homeDojo: row.home_dojo, homeCentreId: row.home_centre_id },
    currentBelt: row.current_belt_name,
    nextBelt: row.next_belt_id ? { id: row.next_belt_id, name: row.next_belt_name } : null,
    classes,
    months,
    memberUntil: row.member_until,
    ready: reasons.length === 0,
    reasons,
  };
}

export const getPrivateGradingStanding = handle(async (req, res) => {
  const studentId = parseId(req.query.studentId, "Student");
  const row = await Grading.findStudentStanding(studentId);
  if (!row) throw notFound("Student not found.");
  const upcoming = await Grading.findUpcomingGradingFor(studentId);
  res.json({
    standing: standingOf(row),
    upcoming: upcoming && { id: upcoming.id, date: upcoming.grading_date, centre: upcoming.centre, isPrivate: upcoming.is_private },
  });
});

export const createPrivateGrading = handle(async (req, res) => {
  const body = req.body || {};
  const today = singaporeToday();
  const studentId = parseId(body.studentId, "Student");
  const centreId = parseId(body.centreId, "Dojo");
  const gradingDate = validDate(body.gradingDate, "Grading date");
  if (gradingDate < today) throw badRequest("The grading date cannot be in the past.");
  if (!isValidTime(body.startTime)) throw badRequest("Start time must be a valid time.");
  const startTime = body.startTime;
  const { examinerId, panelIds } = panelInput(body);
  if (!examinerId) throw badRequest("Please choose a chief examiner.");
  const privateNote = text(body.note, "Note to the student", { max: 500, required: false });
  // FSDP-104: set when the admin scheduled this from a student's request, so that exact
  // request is the one marked scheduled. Absent when scheduling a private grading directly.
  const requestId = optionalId(body.requestId, "Request");
  await assertOpen(gradingDate, centreId);

  const [row, centre, upcoming, waitingRequestId] = await Promise.all([
    Grading.findStudentStanding(studentId),
    Grading.findActiveCentre(centreId),
    Grading.findUpcomingGradingFor(studentId),
    requestId ? null : findOpenRequestId(studentId), // FSDP-104: only matters on the direct path
  ]);
  if (!row) throw notFound("Student not found.");
  if (!centre) throw badRequest("Please choose an open dojo.");
  const standing = standingOf(row);
  if (!standing.nextBelt) throw new HttpError(409, standing.reasons[0] || "This student has no next belt to grade for.");
  if (upcoming) {
    throw new HttpError(
      409,
      upcoming.is_private
        ? `${standing.student.name} already has a private grading on ${formatDay(upcoming.grading_date)}.`
        : `${standing.student.name} has already applied for the grading on ${formatDay(upcoming.grading_date)} at ${upcoming.centre}.`
    );
  }
  // FSDP-104: they already asked for one. Scheduling it from their request links the two, so the
  // request doesn't sit waiting for a grading they've been given, and they're told it was theirs.
  if (waitingRequestId) {
    throw new HttpError(
      409,
      `${standing.student.name} has a private grading request waiting. Please schedule it from the Private Requests tab.`
    );
  }
  if (await Grading.findClashingSession({ centreId, gradingDate, startTime })) {
    throw new HttpError(409, `There is already a grading at ${centre.name} at that date and time.`);
  }
  await assertPanelFree({ date: gradingDate, startTime, centreId }, [examinerId, ...panelIds]);

  const session = await Grading.createSession({
    centreId,
    gradingDate,
    startTime,
    registrationClosesOn: gradingDate,
    examinerId,
    minBeltId: standing.nextBelt.id,
    maxBeltId: standing.nextBelt.id,
    panelIds,
    privateStudentId: studentId,
    privateNote: privateNote || null,
  });
  // FSDP-104: the request this was scheduled from is now scheduled, and points at the new grading.
  // If it no longer matched (another admin declined it meanwhile), the grading still stands and the
  // student is still told about it, so only note it rather than failing the request.
  if (requestId) {
    const linked = await linkPrivateGradingRequest(requestId, studentId, session.id, req.user.id);
    if (!linked) console.warn(`Private grading ${session.id} didn't link to request ${requestId}: it wasn't waiting.`);
  }
  privateGradingScheduled(studentId, session, standing.nextBelt.name);
  announcePanel(session);
  res.status(201).json({ session, standing });
});

export const createGradingSession = handle(async (req, res) => {
  const body = req.body || {};
  const today = singaporeToday();

  const centreId = parseId(body.centreId, "Dojo");
  const gradingDate = validDate(body.gradingDate, "Grading date");
  if (gradingDate < today) throw badRequest("The grading date cannot be in the past.");
  if (!isValidTime(body.startTime)) throw badRequest("Start time must be a valid time.");
  const startTime = body.startTime;
  const registrationClosesOn = validDate(body.registrationClosesOn, "Applications close date");
  if (registrationClosesOn > gradingDate) throw badRequest("Applications must close on or before the grading date.");
  if (registrationClosesOn < today) throw badRequest("Applications cannot close in the past.");
  if (!body.minBeltId || !body.maxBeltId) throw badRequest("Please choose the belts being graded.");
  const minBeltId = parseId(body.minBeltId, "Lowest belt graded");
  const maxBeltId = parseId(body.maxBeltId, "Highest belt graded");
  const { examinerId, panelIds } = panelInput(body);
  await assertOpen(gradingDate, centreId);

  const [centre, minBelt, maxBelt, examiner] = await Promise.all([
    Grading.findActiveCentre(centreId),
    Grading.findBelt(minBeltId),
    Grading.findBelt(maxBeltId),
    examinerId ? Grading.findInstructor(examinerId) : null,
  ]);
  if (!centre) throw badRequest("Please choose an open dojo.");
  if (!minBelt || !maxBelt) throw badRequest("Please choose the belts being graded.");
  if (minBelt.ladder !== maxBelt.ladder) throw badRequest("Choose belts from the same ladder: both adult or both children's.");
  if (minBelt.rank_order > maxBelt.rank_order) throw badRequest("The lowest belt graded must come before the highest.");
  if (examinerId && !examiner) throw badRequest("The examiner must be an instructor.");

  if (await Grading.findClashingSession({ centreId, gradingDate, startTime })) {
    throw new HttpError(409, `There is already a grading at ${centre.name} at that date and time.`);
  }
  await assertPanelFree({ date: gradingDate, startTime, centreId }, [examinerId, ...panelIds].filter(Boolean));

  const session = await Grading.createSession({ centreId, gradingDate, startTime, registrationClosesOn, examinerId, minBeltId, maxBeltId, panelIds });
  announcePanel(session);
  res.status(201).json({ session });
});

export const getGradingApplications = handle(async (req, res) => {
  const session = await Grading.findSession(parseId(req.params.id, "Grading ID"));
  if (!session) throw notFound("Grading session not found.");
  const rows = await Grading.listApprovedApplications(session.id);
  const applications = rows.map((row) => toApplication(row, session));
  res.json({
    session,
    applications,
    counts: {
      total: applications.length,
      eligible: applications.filter((a) => a.eligible).length,
    },
  });
});

async function assertOpen(date, centreId) {
  if (!isValidDate(date)) return;
  const id = Number(centreId);
  if (!Number.isInteger(id) || id <= 0) return;
  const closure = await Closures.findClosureFor(date, id);
  if (closure) throw new HttpError(409, Closures.closedMessage(closure, null, formatDay(date)));
}

function formatDay(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-SG", {
    weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
  });
}

function closureInput(source) {
  const date = validDate(source.date, "Date");
  const centreId = optionalId(source.centreId, "Dojo") || null;
  return { date, centreId };
}

export const listClosures = handle(async (req, res) => {
  const view = req.query.view === "past" ? "past" : "upcoming";
  res.json({ view, closures: await Closures.listForAdmin(view) });
});

export const previewClosure = handle(async (req, res) => {
  res.json({ preview: await Closures.previewClosure(closureInput(req.query)) });
});

async function holidayState() {
  const [settings, holidays] = await Promise.all([Holidays.getSettings(), Holidays.listUpcoming()]);
  return {
    settings: {
      autoClose: settings.auto_close,
      lastSyncedAt: settings.last_synced_at,
      source: settings.last_source,
      error: settings.last_error,
    },
    holidays,
  };
}

export const listPublicHolidays = handle(async (req, res) => {
  await syncHolidays();
  res.json(await holidayState());
});

export const refreshPublicHolidays = handle(async (req, res) => {
  const { closed } = await syncHolidays({ force: true });
  res.json({ ...(await holidayState()), closed });
});

export const setHolidaySettings = handle(async (req, res) => {
  const autoClose = bool((req.body || {}).autoClose, "Automatic closing");
  await Holidays.setAutoClose(autoClose);
  const { closed } = autoClose ? await applyHolidayClosures() : { closed: [] };
  res.json({ ...(await holidayState()), closed });
});

export const setHolidayClosing = handle(async (req, res) => {
  const date = validDate(req.params.date, "Holiday date");
  const closeDojos = bool((req.body || {}).closeDojos, "Close dojos");
  const holiday = await Holidays.findHoliday(date);
  if (!holiday) throw notFound("That public holiday couldn't be found.");
  await Holidays.setCloseDojos(date, closeDojos);
  const closed = [];
  if (closeDojos) {
    const existing = await Closures.findClosureFor(date, null);
    if (!existing) closed.push(await closeHoliday(holiday, req.user));
  } else {
    const existing = await Closures.findClosureFor(date, null);
    if (existing && existing.allDojos && !existing.isPast) await Closures.deleteClosure(existing.id);
  }
  res.json({ ...(await holidayState()), closed });
});

export const createClosure = handle(async (req, res) => {
  const body = req.body || {};
  const { date, centreId } = closureInput(body);
  const kind = Closures.KINDS.includes(body.kind) ? body.kind : "closure";
  const reason = text(body.reason, "Reason", { max: 120 });
  const result = await Closures.createClosure({ date, centreId, kind, reason, user: req.user });
  res.status(201).json(announceClosure(result));
});

export const deleteClosure = handle(async (req, res) => {
  const closure = await Closures.deleteClosure(parseId(req.params.id, "Closure ID"));
  if (closure.allDojos && closure.kind === "public_holiday" && (await Holidays.findHoliday(closure.date))) {
    await Holidays.setCloseDojos(closure.date, false);
  }
  res.json({ closure });
});
