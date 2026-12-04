// FSDP-104: private grading requests. Students send and withdraw their own; admins see and decline them.
import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/authMiddleware.js";
import {
  getMyRequest, createMyRequest, withdrawMyRequest, listRequests, declineRequest,
} from "../controller/privateGradingRequestController.js";

const router = Router();

router.use(requireAuth);

router.get("/me", requireRole("student"), getMyRequest);
router.post("/", requireRole("student"), createMyRequest);
router.post("/:id/withdraw", requireRole("student"), withdrawMyRequest);

router.get("/", requireRole("admin"), listRequests);
router.post("/:id/decline", requireRole("admin"), declineRequest);

export default router;
