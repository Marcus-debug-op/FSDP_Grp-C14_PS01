// CONTROLLER: admin creates accounts for existing ASK members (FSDP-87).
// GET  /api/admin/existing-members/options     plans for the form
// POST /api/admin/existing-members             create the account and email a setup link
// GET  /api/admin/existing-members/pending     members who haven't set a password yet
// POST /api/admin/existing-members/:id/resend  send a fresh setup link
// The member then sets their password from the email (FSDP-88, accountSetupController.js).
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import * as User from "../model/userModel.js";
import * as Members from "../model/existingMemberModel.js";
import * as Tokens from "../model/accountTokenModel.js";
import { sendAccountSetupEmail } from "../utils/accountEmails.js";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GENDERS = ["male", "female", "other", "prefer_not_to_say"];
export const SETUP_LINK_MINUTES = 7 * 24 * 60; // 7 days

const todaySg = () => new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);

// "YYYY-MM-DD" that is a real calendar date.
function isDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function positiveId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

async function sendSetupLink(user) {
  const token = await Tokens.createToken(user.id, "account_setup", SETUP_LINK_MINUTES);
  // Not awaited and never throws: the account is already saved, and the
  // admin can press "Resend link" if the email doesn't arrive.
  sendAccountSetupEmail({ to: user.email, fullName: user.full_name, token });
}

export async function options(req, res, next) {
  try {
    res.json({ plans: await Members.listPlans(), today: todaySg() });
  } catch (err) { next(err); }
}

export async function create(req, res, next) {
  try {
    const b = req.body || {};
    const fullName = typeof b.fullName === "string" ? b.fullName.trim() : "";
    const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
    const gender = b.gender || "prefer_not_to_say";
    const today = todaySg();

    if (fullName.length < 2 || fullName.length > 100) return res.status(400).json({ message: "Enter the member's full name (2–100 characters)." });
    if (!EMAIL_PATTERN.test(email) || email.length > 255) return res.status(400).json({ message: "Enter a valid email address." });
    if (!isDate(b.dateOfBirth) || b.dateOfBirth < "1900-01-01" || b.dateOfBirth > today) return res.status(400).json({ message: "Enter a valid date of birth (not in the future)." });
    if (!GENDERS.includes(gender)) return res.status(400).json({ message: "Choose a gender option." });
    if (b.beltAwardedOn && (!isDate(b.beltAwardedOn) || b.beltAwardedOn > today)) return res.status(400).json({ message: "The belt date can't be in the future." });
    if (!isDate(b.endDate) || b.endDate < today) return res.status(400).json({ message: "The membership end date must be today or later." });

    const centreId = positiveId(b.centreId);
    const beltId = positiveId(b.beltId);
    const planId = positiveId(b.planId);
    if (!centreId || !(await Members.findActiveCentre(centreId))) return res.status(400).json({ message: "Choose the member's home dojo." });
    const belt = beltId && (await Members.findBelt(beltId));
    if (!belt) return res.status(400).json({ message: "Choose the member's current belt." });
    if (!planId || !(await Members.findPlan(planId))) return res.status(400).json({ message: "Choose a membership plan." });

    if (await User.findByEmail(email)) {
      return res.status(409).json({ message: "An account with this email already exists." });
    }

    // A random password nobody knows, so the account can't be signed in to
    // until the member sets their own from the email.
    const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString("base64url"), 10);
    const user = await Members.createExistingMember({
      fullName, email, passwordHash, gender, centreId, planId,
      dateOfBirth: b.dateOfBirth,
      beltId: belt.id, beltName: belt.name, beltIsFirst: belt.is_first,
      beltAwardedOn: b.beltAwardedOn || null,
      endDate: b.endDate,
    });
    await sendSetupLink(user);
    res.status(201).json({
      member: { id: user.id, fullName: user.full_name, email: user.email },
      message: `Account created. We've emailed ${user.email} a link to set their password (valid for 7 days).`,
    });
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ message: "An account with this email already exists." });
    next(err);
  }
}

export async function pending(req, res, next) {
  try {
    res.set("Cache-Control", "no-store");
    res.json({ members: await Members.listPendingSetup() });
  } catch (err) { next(err); }
}

export async function resend(req, res, next) {
  try {
    const id = positiveId(req.params.id);
    const member = id && (await Members.findPendingSetup(id));
    if (!member) return res.status(404).json({ message: "This member has already set up their account, or wasn't found." });
    if (await Tokens.sentRecently(id, "account_setup", 60)) {
      return res.status(429).json({ message: "A link was just sent. Please wait a minute before sending another." });
    }
    await sendSetupLink({ id, email: member.email, full_name: member.fullName });
    res.json({ message: `A new setup link has been sent to ${member.email}. The old link no longer works.` });
  } catch (err) { next(err); }
}
