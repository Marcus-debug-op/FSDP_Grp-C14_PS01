// ROUTES: admin creates accounts for existing members (FSDP-87). Admins only.
// Mounted at /api/admin/existing-members in server.js.
import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/authMiddleware.js";
import * as members from "../controller/existingMemberController.js";

const router = Router();

router.use(requireAuth, requireRole("admin"));

router.get("/options", members.options);
router.get("/pending", members.pending);
router.post("/", members.create);
router.post("/:id/resend", members.resend);

export default router;
