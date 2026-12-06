// ROUTES: belt and membership record (FSDP-116). Read-only, so no POST/PUT/DELETE.
import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/authMiddleware.js";
import {
  getMyRecord, getMyPhoto, getStudentRecord, getStudentPhoto,
} from "../controller/recordController.js";

const router = Router();

// Students get their own record only: there's no student id in these paths to change.
router.get("/me", requireAuth, requireRole("student"), getMyRecord);
router.get("/me/photo", requireAuth, requireRole("student"), getMyPhoto);
// Admins can get any student's record (a student calling these gets 403).
router.get("/students/:id", requireAuth, requireRole("admin"), getStudentRecord);
router.get("/students/:id/photo", requireAuth, requireRole("admin"), getStudentPhoto);

export default router;
