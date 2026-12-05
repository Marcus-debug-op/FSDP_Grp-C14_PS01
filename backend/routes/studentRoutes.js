// ROUTES: student self-service portal. Every route needs a signed-in student.
import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/authMiddleware.js";
import { listLessons, bookLesson, cancelLesson, joinWaitlist, leaveWaitlist } from "../controller/lessonController.js";
import { getDashboard, getProfile, getCreditHistory } from "../controller/studentController.js";
import { getApplicationStatus } from "../controller/studentApplicationStatusController.js";
import { getSettings, updateSettings } from "../controller/settingsController.js";
import { photoStatus, resubmitPhoto } from "../controller/photoResubmissionController.js";
import {
  getTimetable, getHistory, listPrivateLessons, requestPrivateLesson, withdrawPrivateLesson, listNotices, readNotices,
} from "../controller/myLessonsController.js";
import express from "express";
import rateLimit from "express-rate-limit";
import { reapply } from "../controller/membershipReapplicationController.js";
import { checkIn, checkInWithCode } from "../controller/checkInController.js";
import { ask as askChatbot } from "../controller/chatbotController.js";

const router = Router();

router.use(requireAuth, requireRole("student"));

router.get("/dashboard", getDashboard);
router.get("/profile", getProfile);
router.get("/application/status", getApplicationStatus);
router.post("/check-in", checkIn);   // QR check-in (body: { token })

// Typed 6-digit code instead of scanning (FSDP-113). After 5 wrong codes in a
// minute the student has to wait, so codes can't be guessed. Correct codes
// don't count towards the limit.
const codeLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 5,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `student-${req.user.id}`,
  message: { message: "Too many wrong codes. Please wait a minute, then try again." },
});
router.post("/check-in/code", codeLimiter, checkInWithCode);   // body: { code }

// Help chatbot (FSDP-127): 20 questions per 10 minutes per student, so the
// free Gemini quota isn't used up by one person.
const chatLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 20,
  keyGenerator: (req) => `chat-${req.user.id}`,
  message: { message: "You've asked a lot of questions in a short time. Please wait a few minutes and try again." },
});
router.post("/chatbot", chatLimiter, askChatbot);   // body: { message, history }
router.post("/application/reapply", reapply);
router.get("/application/photo-status", photoStatus);
router.post("/application/photo", express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: "2mb" }), resubmitPhoto);

// Personal settings. Contact details are editable; belt, membership and the
// nearest dojo are only ever read, so there is no route that writes them.
// The nearest dojo needs no route of its own: it is derived from the postal
// code saved by PATCH below.                                      FSDP-42
router.get("/settings", getSettings);
router.patch("/settings", updateSettings);

router.get("/lessons", listLessons);                    // FSDP-50
router.post("/lessons/:sessionId/book", bookLesson);    // FSDP-53
router.post("/lessons/:sessionId/cancel", cancelLesson); // FSDP-55
router.post("/lessons/:sessionId/waitlist/join", joinWaitlist);   // FSDP-105
router.post("/lessons/:sessionId/waitlist/leave", leaveWaitlist); // FSDP-105

router.get("/timetable", getTimetable);                 // FSDP-41
router.get("/history", getHistory);                     // FSDP-59
router.get("/credits", getCreditHistory);               // FSDP-117

router.get("/private-lessons", listPrivateLessons);     // FSDP-54
router.post("/private-lessons", requestPrivateLesson);
router.post("/private-lessons/:id/withdraw", withdrawPrivateLesson);

// Notices for bookings, payments, lesson changes and 1-on-1s (FSDP-47, 53, 54, 56)
router.get("/notices", listNotices);
router.post("/notices/read", readNotices);

export default router;
