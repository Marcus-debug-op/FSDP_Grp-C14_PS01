// FSDP-104: private grading requests.
// Student: GET /api/grading-requests/me, POST /api/grading-requests, POST /api/grading-requests/:id/withdraw
// Admin:   GET /api/grading-requests (waiting ones), POST /api/grading-requests/:id/decline
// Scheduling is FSDP-101's private grading form; it marks the request scheduled (adminController).
import * as Requests from "../model/privateGradingRequestModel.js";
import { assess } from "./gradingController.js";
import { hasAppliedForBelt } from "../model/gradingModel.js";
import { findUpcomingGradingFor } from "../model/adminGradingModel.js";
import { closedMessage, findClosureFor } from "../model/closureModel.js";
import { isValidDate } from "../utils/schedule.js";
import { longDate, privateGradingRequested, privateGradingDeclined } from "../utils/notices.js";

const MAX_NOTE = 500;

const parseId = (value) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n <= 2147483647 ? n : null;
};

// Singapore date, N days from today, as YYYY-MM-DD (for the date pickers' min and max).
function sgDate(offsetDays) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });
  const [y, m, d] = today.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + offsetDays)).toISOString().slice(0, 10);
}

// Why this student can't send a new request right now, in words, or null if they can.
// The button and POST both use this, so the page and the server always agree.
async function blockedReason(studentId, standing, latest) {
  if (latest?.status === "requested") return "You already have a private grading request waiting.";
  if (!standing.profileReady) return "Your belt isn't recorded yet. Please ask the front desk.";
  if (standing.atHighestBelt || !standing.nextBelt) return "You're already at the highest belt on record.";
  if (!standing.eligible) return `You can ask for a private grading once you meet every requirement for ${standing.nextBelt.name}.`;

  const [upcoming, applied, member] = await Promise.all([
    findUpcomingGradingFor(studentId),
    hasAppliedForBelt(studentId, standing.nextBelt.id),
    Requests.isMemberToday(studentId),
  ]);
  if (upcoming) {
    return upcoming.is_private
      ? `You already have a private grading on ${longDate(upcoming.grading_date)}.`
      : `You've already applied for the grading on ${longDate(upcoming.grading_date)}.`;
  }
  if (applied) return `You've already applied to grade for ${standing.nextBelt.name}.`;
  if (!member) return "You need an active membership to ask for a private grading.";
  if (!standing.fee) return `The exam fee for ${standing.nextBelt.name} hasn't been set up yet. Please ask the front desk.`;
  return null;
}

// GET /api/grading-requests/me
export async function getMyRequest(req, res, next) {
  try {
    const studentId = req.user.id;
    const [standing, latest, centres, homeCentreId] = await Promise.all([
      assess(studentId),
      Requests.findLatestForStudent(studentId),
      Requests.listOpenCentres(),
      Requests.findHomeCentreId(studentId),
    ]);
    const blocked = await blockedReason(studentId, standing, latest);
    res.json({
      request: latest,
      canRequest: !blocked,
      blockedReason: blocked,
      eligible: Boolean(standing.eligible),
      belt: standing.nextBelt ? { id: standing.nextBelt.id, name: standing.nextBelt.name } : null,
      centres,
      homeCentreId,
      maxDates: Requests.MAX_DATES,
      firstDate: sgDate(Requests.MIN_NOTICE_DAYS),
      lastDate: sgDate(Requests.DAYS_AHEAD),
    });
  } catch (err) {
    next(err);
  }
}

// POST /api/grading-requests   body: { centreId, dates: ["YYYY-MM-DD", ...up to 3], note? }
export async function createMyRequest(req, res, next) {
  const body = req.body || {};
  const centreId = parseId(body.centreId);
  const raw = Array.isArray(body.dates) ? body.dates.filter((d) => d !== "" && d != null) : [];
  const dates = [...new Set(raw)].sort();
  const note = typeof body.note === "string" ? body.note.trim() : "";

  if (!centreId) return res.status(400).json({ message: "Please choose a dojo." });
  if (dates.length === 0) return res.status(400).json({ message: "Please choose at least one date." });
  if (dates.length > Requests.MAX_DATES) return res.status(400).json({ message: `Please choose up to ${Requests.MAX_DATES} dates.` });
  if (!dates.every(isValidDate)) return res.status(400).json({ message: "One of the dates isn't valid." });
  if (dates.length !== raw.length) return res.status(400).json({ message: "Please choose different dates." });
  if (note.length > MAX_NOTE) return res.status(400).json({ message: `Please keep your note under ${MAX_NOTE} characters.` });

  try {
    const studentId = req.user.id;
    // Same checks as the button, run again here: hiding a button isn't a gate.
    const [standing, latest] = await Promise.all([assess(studentId), Requests.findLatestForStudent(studentId)]);
    const blocked = await blockedReason(studentId, standing, latest);
    if (blocked) return res.status(409).json({ message: blocked });

    for (const date of dates) {
      const closure = await findClosureFor(date, centreId);
      if (closure) return res.status(409).json({ message: closedMessage(closure, null, longDate(date)) });
    }

    const request = await Requests.createRequest(studentId, {
      centreId, beltId: standing.nextBelt.id, dates, note: note || null,
    });
    privateGradingRequested(studentId, request); // notice + email, never throws
    res.status(201).json({ request });
  } catch (err) {
    if (err instanceof Requests.RequestError) return res.status(err.status).json({ message: err.message });
    next(err);
  }
}

// POST /api/grading-requests/:id/withdraw
export async function withdrawMyRequest(req, res, next) {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ message: "That request couldn't be found." });
  try {
    await Requests.withdrawRequest(req.user.id, id);
    res.json({ withdrawn: true });
  } catch (err) {
    if (err instanceof Requests.RequestError) return res.status(err.status).json({ message: err.message });
    next(err);
  }
}

// ---------- Admin ----------

// GET /api/grading-requests  waiting requests, each with the student's standing today.
export async function listRequests(req, res, next) {
  try {
    const requests = await Requests.listOpen();
    const withStanding = await Promise.all(
      requests.map(async (r) => {
        const s = await assess(r.student.id);
        return {
          ...r,
          currentBelt: s.currentBelt?.name ?? null,
          nextBelt: s.nextBelt ? { id: s.nextBelt.id, name: s.nextBelt.name } : null,
          eligible: Boolean(s.eligible),
          unmet: s.unmet || [],
        };
      })
    );
    res.json({ requests: withStanding });
  } catch (err) {
    next(err);
  }
}

// POST /api/grading-requests/:id/decline   body: { reason }
export async function declineRequest(req, res, next) {
  const id = parseId(req.params.id);
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (!id) return res.status(404).json({ message: "Request not found." });
  if (reason.length < 3) return res.status(400).json({ message: "Please give the student a reason." });
  if (reason.length > MAX_NOTE) return res.status(400).json({ message: `Please keep the reason under ${MAX_NOTE} characters.` });
  try {
    const declined = await Requests.declineRequest(id, req.user.id, reason);
    if (!declined) {
      const found = await Requests.findById(id);
      if (!found) return res.status(404).json({ message: "Request not found." });
      return res.status(409).json({ message: `This request is already ${found.status}.` });
    }
    privateGradingDeclined(declined.studentId, declined);
    res.json({ request: declined });
  } catch (err) {
    next(err);
  }
}
