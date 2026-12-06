// releasing grading results to students.
// Admins can release any grading; instructors only the ones they are chief examiner of (checked in the controller).
import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/authMiddleware.js";
import { releaseApplication, releaseSession } from "../controller/gradingResultController.js";

const router = Router();

router.use(requireAuth, requireRole("admin", "instructor"));

router.post("/applications/:applicationId/release", releaseApplication);
router.post("/sessions/:id/release", releaseSession);

export default router;
