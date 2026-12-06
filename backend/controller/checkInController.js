// CONTROLLER: QR check-in.
// The instructor's screen asks for a short-lived code (refreshed every 10 s);
// the student's phone sends that code back to mark them present.
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import * as CheckIn from "../model/checkInModel.js";
import { checkEligibleNotice } from "./gradingController.js";

const TOKEN_SECONDS = 60;

// FOR TESTING ONLY: add CHECKIN_TEST_MODE=true to backend/.env to allow check-in
// at any time of day (skips the "30 min before until class ends" rule).
// Never set this on the live site. Everything else (booking, membership,
// expiry) is still checked.
const testMode = () => process.env.CHECKIN_TEST_MODE === "true";
// Separate signing key from login tokens, so a QR code can never be used to sign in.
const secret = () => `${process.env.JWT_SECRET}:class-checkin`;

// FSDP-113: a 6-digit code shown under the QR, for students whose camera
// can't scan. It is worked out from the class and the current 10-second
// window (like an authenticator app), so nothing is stored. The screen shows a
// new code every 10 s; the current code and the two before it all work, so a
// student has 20-30 s to type a code after it disappears from the screen.
const CODE_WINDOW_MS = 10_000;
const CODE_WINDOWS_ACCEPTED = 3;
const currentWindow = () => Math.floor(Date.now() / CODE_WINDOW_MS);
export function codeFor(sessionId, windowIndex) {
  const digest = crypto.createHmac("sha256", `${process.env.JWT_SECRET}:class-checkin-code`)
    .update(`${sessionId}:${windowIndex}`).digest();
  return String(digest.readUInt32BE(0) % 1_000_000).padStart(6, "0");
}
const sameCode = (a, b) => crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function parseId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function publicSession(s) {
  return { id: s.id, title: s.title, centre: s.centre, date: s.session_date, startTime: s.start_time, endTime: s.end_time };
}

// POST /api/instructor/sessions/:id/qr   (instructor, own session only)
export async function createQr(req, res, next) {
  try {
    const sessionId = parseId(req.params.id);
    const session = sessionId && (await CheckIn.findSessionForCheckIn(sessionId));
    if (!session || session.instructor_id !== req.user.id) return res.status(404).json({ message: "Class not found." });
    if (session.status === "cancelled") return res.status(400).json({ message: "This class was cancelled." });
    if (!session.checkin_open && !testMode()) {
      return res.status(400).json({ message: "Check-in opens 30 minutes before class starts and closes when it ends." });
    }
    const token = jwt.sign({ sid: session.id, typ: "class-checkin" }, secret(), { expiresIn: TOKEN_SECONDS });
    res.set("Cache-Control", "no-store");
    res.json({ token, code: codeFor(session.id, currentWindow()), expiresInSeconds: TOKEN_SECONDS, session: publicSession(session) });
  } catch (err) { next(err); }
}

// POST /api/student/check-in   body: { token }   (signed-in student)
export async function checkIn(req, res, next) {
  try {
    const token = typeof req.body?.token === "string" ? req.body.token : "";
    let payload;
    try {
      payload = jwt.verify(token, secret());
    } catch {
      return res.status(400).json({ message: "This QR code has expired. Scan the code on your instructor's screen again." });
    }
    if (payload.typ !== "class-checkin" || !parseId(payload.sid)) {
      return res.status(400).json({ message: "This is not a valid check-in code." });
    }

    const session = await CheckIn.findSessionForCheckIn(payload.sid);
    if (!session) return res.status(404).json({ message: "Class not found." });
    if (session.status === "cancelled") return res.status(400).json({ message: "This class was cancelled." });
    if (!session.checkin_open && !testMode()) return res.status(400).json({ message: "Check-in for this class is closed." });

    await finishCheckIn(res, session, req.user.id, "qr");
  } catch (err) { next(err); }
}

// Shared by QR and code check-in: records attendance and sends the reply.
async function finishCheckIn(res, session, studentId, method) {
  const result = await CheckIn.recordQrCheckIn(session.id, studentId, method);
  if (!result.ok && result.reason === "not_member") {
    return res.status(403).json({ message: "Only active members can check in." });
  }
  if (!result.ok && result.reason === "not_booked") {
    return res.status(403).json({ message: "You haven't booked this class. Book it first, or ask your instructor to mark you present." });
  }
  // FSDP-124: "ready to grade" notice, for both check-in methods.
  // Not awaited and never throws, so it can't delay or fail the check-in.
  if (result.ok) checkEligibleNotice(studentId);
  res.set("Cache-Control", "no-store");
  res.status(result.ok ? 201 : 200).json({ alreadyCheckedIn: !result.ok, session: publicSession(session) });
}

// POST /api/student/check-in/code   body: { code }   (signed-in student, FSDP-113)
// Same rules as the QR: check-in window open, class booked, active membership.
export async function checkInWithCode(req, res, next) {
  try {
    const code = typeof req.body?.code === "string" ? req.body.code.replace(/\s/g, "") : "";
    if (!/^\d{6}$/.test(code)) {
      return res.status(400).json({ message: "Enter the 6-digit code shown on your instructor's screen." });
    }
    const now = currentWindow();
    const openIds = await CheckIn.findOpenSessions(testMode());
    const sessionId = openIds.find((id) =>
      Array.from({ length: CODE_WINDOWS_ACCEPTED }, (_, back) => codeFor(id, now - back)).some((c) => sameCode(c, code)));
    if (!sessionId) {
      return res.status(400).json({ message: "That code is wrong or has expired. Check the code on your instructor's screen and try again." });
    }
    const session = await CheckIn.findSessionForCheckIn(sessionId);
    if (!session) return res.status(404).json({ message: "Class not found." });
    await finishCheckIn(res, session, req.user.id, "code");
  } catch (err) { next(err); }
}
