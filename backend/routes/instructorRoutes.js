// ROUTES: instructor side. Every route needs a signed-in instructor.
import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/authMiddleware.js";
import {
  listClasses, getCalendar, getGradingReadiness, listUpcomingGradings, getGradingApplicants, setApplicantApproval,
  getRoster, saveAttendance, getAttendanceTrends, listOffers, acceptOffer, declineOffer,
  markPrivateLessonAttendance, requestCover, getStudentProgress, getAssessments, getGradingPanel, saveAssessment,
  getStudentAttendance, saveAssessmentSheet, listLeave, previewLeave, takeLeave, cancelLeave, getPastLessons,
} from "../controller/instructorController.js";
import { createQr } from "../controller/checkInController.js";

const router = Router();

router.use(requireAuth, requireRole("instructor"));

router.get("/classes", listClasses);
router.get("/calendar", getCalendar);
router.get("/past-lessons", getPastLessons);   // Calendar: Past lessons tab
router.get("/attendance-trends", getAttendanceTrends);
router.get("/students/:id/progress", getStudentProgress);   // FSDP-21
router.get("/students/:id/attendance", getStudentAttendance); // FSDP-13: by student
router.get("/grading-readiness", getGradingReadiness);
router.get("/gradings", listUpcomingGradings);
router.get("/gradings/:id/applicants", getGradingApplicants);
router.put("/gradings/:id/applicants/:studentId/approval", setApplicantApproval);
router.get("/gradings/:id/panel", getGradingPanel);
router.get("/gradings/:id/assessments", getAssessments);                  // FSDP-18: examiner only
router.put("/gradings/:id/assessments/:applicationId", saveAssessment);   // FSDP-18, FSDP-75
router.put("/gradings/:id/assessments", saveAssessmentSheet);             // grading sheet: many at once
router.get("/sessions/:id/roster", getRoster);
router.put("/sessions/:id/attendance", saveAttendance);
router.post("/sessions/:id/cover-request", requestCover);   // FSDP-69: Can't make it
router.post("/sessions/:id/qr", createQr);   // QR check-in code for this class
router.put("/private-lessons/:id/attendance", markPrivateLessonAttendance);
router.get("/leave", listLeave);                 // instructor leave (migration 019)
router.get("/leave/preview", previewLeave);
router.post("/leave", takeLeave);
router.delete("/leave/:id", cancelLeave);
router.get("/offers", listOffers);           // FSDP-69: lessons the admin asked you to take
router.post("/offers/:id/accept", acceptOffer);
router.post("/offers/:id/decline", declineOffer);

export default router;
