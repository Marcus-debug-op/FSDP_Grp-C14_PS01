// CONTROLLER: confirm the email address after sign-up (FSDP-89).
// 1) After sign-up, the student is emailed a "Confirm my email" link (24 hours).
// 2) POST /api/auth/verify-email          { token }  -> marks the email as confirmed
// 3) POST /api/auth/verify-email/resend   (signed in) -> sends a fresh link
// Until the email is confirmed, the registration fee can't be paid
// (checked in paymentController.createCheckout).
import * as User from "../model/userModel.js";
import * as Tokens from "../model/accountTokenModel.js";
import { sendEmailConfirmation } from "../utils/accountEmails.js";

const LINK_MINUTES = 24 * 60;
const BAD_LINK_MESSAGE = "This confirmation link has expired or has already been used. Sign in and press \"Resend email\" to get a new one.";

// Creates a link and emails it. Never throws, so sign-up is never undone by it.
export async function sendVerificationLink(user) {
  try {
    const token = await Tokens.createToken(user.id, "email_verify", LINK_MINUTES);
    await sendEmailConfirmation({ to: user.email, fullName: user.full_name, token });
  } catch (err) {
    console.error("Couldn't create email confirmation link for user", user.id, err.message);
  }
}

export async function verifyEmail(req, res, next) {
  try {
    const token = req.body?.token;
    if (!Tokens.isTokenFormat(token)) return res.status(400).json({ message: BAD_LINK_MESSAGE });
    const userId = await Tokens.confirmEmail(token);
    if (!userId) return res.status(400).json({ message: BAD_LINK_MESSAGE });
    res.set("Cache-Control", "no-store");
    res.json({ message: "Your email is confirmed. Thank you!" });
  } catch (err) { next(err); }
}

export async function resendVerification(req, res, next) {
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.status(401).json({ message: "Please sign in." });
    if (user.email_verified_at !== null) {
      return res.json({ alreadyVerified: true, message: "Your email is already confirmed." });
    }
    if (await Tokens.sentRecently(user.id, "email_verify", 60)) {
      return res.status(429).json({ message: "We've just sent you an email. Please wait a minute before asking for another." });
    }
    await sendVerificationLink(user);
    res.json({ message: `We've sent a new confirmation link to ${user.email}. Check your spam folder if you can't see it.` });
  } catch (err) { next(err); }
}

// Used by paymentController before opening the registration checkout.
export async function isEmailVerified(userId) {
  const user = await User.findById(userId);
  return Boolean(user) && user.email_verified_at !== null;
}
