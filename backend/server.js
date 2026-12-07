// Express server entry point. Run with:  npm run dev
import dotenv from "dotenv";
import app from "./app.js";
import { startHolidaySync } from "./utils/holidaySync.js";

dotenv.config();

// Refuse to start without a signing secret (never hardcode it in the code).
if (!process.env.JWT_SECRET) {
  console.error("JWT_SECRET is missing. Add it to backend/.env and restart.");
  process.exit(1);
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`API running on http://localhost:${PORT}`);
  if (process.env.HOLIDAY_SYNC !== "off") startHolidaySync();
});
