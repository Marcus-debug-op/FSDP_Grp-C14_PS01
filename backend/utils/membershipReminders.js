// FSDP-86: reminders before a membership ends.
// The check runs while the backend is running: once just after it starts,
// then every hour. Each reminder is saved with its own dedupe key, so a
// student gets it only once even though the check runs many times a day.
// Set MEMBERSHIP_REMINDERS=off in backend/.env to turn it off.
import * as Renewal from "../model/renewalModel.js";
import { membershipReminder } from "./notices.js";

const CHECK_EVERY_HOURS = 1;

// Sends every reminder that is due today. Returns how many students were checked.
export async function sendDueReminders() {
  const [due, plan] = await Promise.all([Renewal.listDueReminders(), Renewal.findRenewalPlan()]);
  for (const reminder of due) await membershipReminder(reminder, plan);
  return due.length;
}

let running = null;

function check() {
  if (!running) {
    running = sendDueReminders()
      .catch((err) => console.error("Membership reminder check failed:", err.message))
      .finally(() => { running = null; });
  }
  return running;
}

export function startMembershipReminders() {
  setTimeout(check, 8000);
  const timer = setInterval(check, CHECK_EVERY_HOURS * 3600 * 1000);
  timer.unref?.();
}
