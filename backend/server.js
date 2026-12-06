// Express server entry point. Run with:  npm run dev
import dotenv from "dotenv";
import express from "express";
import cors from "cors";
import authRoutes from "./routes/authRoutes.js";
import studentRoutes from "./routes/studentRoutes.js";
import paymentRoutes from "./routes/paymentRoutes.js";
import { stripeWebhook } from "./controller/paymentController.js";
import adminRoutes from "./routes/adminRoutes.js";
import existingMemberRoutes from "./routes/existingMemberRoutes.js";
import beltRoutes from "./routes/beltRoutes.js";
import instructorRoutes from "./routes/instructorRoutes.js";
import publicClassRoutes from "./routes/publicClassRoutes.js";
import registrationRoutes from "./routes/registrationRoutes.js";
import gradingRoutes from "./routes/gradingRoutes.js";
import gradingResultRoutes from "./routes/gradingResultRoutes.js"; // FSDP-106
import privateGradingRequestRoutes from "./routes/privateGradingRequestRoutes.js"; // FSDP-104
import recordRoutes from "./routes/recordRoutes.js"; // FSDP-116
import { frontendUrl } from "./utils/urls.js";
import sessionRoutes from "./routes/sessionRoutes.js";
import { startHolidaySync } from "./utils/holidaySync.js";


dotenv.config();

// Refuse to start without a signing secret (never hardcode it in the code).
if (!process.env.JWT_SECRET) {
  console.error("JWT_SECRET is missing. Add it to backend/.env and restart.");
  process.exit(1);
}

const app = express();

// When deployed behind a host's proxy (Render, Railway...), trust its first hop so
// the login rate limit sees each visitor's real IP instead of the proxy's.
app.set("trust proxy", 1);

// Only the frontend is allowed to call this API from a browser.
// Optional EXTRA_CORS_ORIGINS (comma-separated) lets a second address in while
// testing, e.g. your laptop's Wi-Fi address for phone testing. Leave it unset normally.
const allowedOrigins = [
  frontendUrl(),
  ...(process.env.EXTRA_CORS_ORIGINS || "").split(",").map((o) => o.trim()).filter(Boolean),
];
app.use(cors({ origin: allowedOrigins }));
// Stripe webhook needs the raw body to check its signature, so it must come before express.json().
app.post("/api/payments/webhook", express.raw({ type: "application/json" }), stripeWebhook);
// Two optional 2 MB files may arrive as base64 (approximately 5.4 MB total).
app.use(express.json({ limit: "7mb" }));

app.get("/api/health", (req, res) => res.json({ status: "ok" }));
app.use("/api/auth", authRoutes);
app.use("/api/student", studentRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/registration", registrationRoutes);
// Admin adds existing members (FSDP-87). Before /api/admin so it is matched first.
app.use("/api/admin/existing-members", existingMemberRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/belts", beltRoutes);
app.use("/api/instructor", instructorRoutes);
app.use("/api/classes", publicClassRoutes);
app.use("/api/grading", gradingRoutes);
app.use("/api/grading-results", gradingResultRoutes); // FSDP-106: admin / chief examiner releases results
app.use("/api/grading-requests", privateGradingRequestRoutes); // FSDP-104: private grading requests
app.use("/api/record", recordRoutes); // FSDP-116: belt and membership record
app.use("/api/sessions", sessionRoutes);

// Unknown address
app.use((req, res) => res.status(404).json({ message: "Not found" }));

// Any unexpected error ends up here. Details stay in the terminal, not in the browser.
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ message: "Something went wrong. Please try again." });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`API running on http://localhost:${PORT}`);
  if (process.env.HOLIDAY_SYNC !== "off") startHolidaySync();
});
