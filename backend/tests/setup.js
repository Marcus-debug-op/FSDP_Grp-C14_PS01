import dotenv from "dotenv";
import { existsSync, readFileSync } from "node:fs";

process.env.DOTENV_CONFIG_QUIET = "true";

const testEnv = new URL("../.env.test", import.meta.url);
if (existsSync(testEnv)) dotenv.config({ path: testEnv, quiet: true });

const testDb = process.env.TEST_DATABASE_URL;
if (!testDb) {
  throw new Error("TEST_DATABASE_URL is missing. Put your Neon test branch connection string in backend/.env.test.");
}

const liveEnv = new URL("../.env", import.meta.url);
if (existsSync(liveEnv)) {
  const live = dotenv.parse(readFileSync(liveEnv));
  const where = (url) => {
    try {
      const u = new URL(url.trim());
      return `${u.hostname.replace("-pooler", "")}${u.pathname}`;
    } catch {
      return url.trim();
    }
  };
  if (live.DATABASE_URL && where(live.DATABASE_URL) === where(testDb)) {
    throw new Error("TEST_DATABASE_URL is the same as DATABASE_URL in .env. Use a separate Neon test branch.");
  }
}

process.env.DATABASE_URL = testDb;
process.env.JWT_SECRET = "jest-test-secret";
process.env.FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5173";
process.env.STRIPE_SECRET_KEY = "sk_test_jest_not_a_real_key";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_jest_test_secret";
process.env.HOLIDAY_SYNC = "off";
for (const key of ["GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET", "GMAIL_REFRESH_TOKEN", "SMTP_HOST", "SMTP_USER", "SMTP_PASS", "MAIL_FROM"]) {
  process.env[key] = "";
}
