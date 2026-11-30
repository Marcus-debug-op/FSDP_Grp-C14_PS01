import { Router } from "express";
import { getClosures, getPublicClasses } from "../controller/publicClassController.js";

const router = Router();
router.get("/", getPublicClasses);
router.get("/closures", getClosures);
export default router;
