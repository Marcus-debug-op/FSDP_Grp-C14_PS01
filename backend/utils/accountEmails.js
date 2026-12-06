// Emails about the account itself (password reset; later email confirmation
// and account setup). These go straight to the email address and do NOT
// create an inbox notice, because the person may not be able to sign in yet.
import { sendEmail } from "./mailer.js";
// Every link here is emailed, so it is opened from an inbox on some other device:
// the deployed site, not the CORS origin.
import { publicSiteUrl } from "./urls.js";

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Same look as the other emails (notificationModel.js).
function buildEmail({ fullName, paragraphs, button }) {
  const firstName = String(fullName || "").split(" ")[0] || "there";
  const text = [`Hi ${firstName},`, ...paragraphs, `${button.label}: ${button.url}`, "Aikido Shinju-Kai"].join("\n\n");
  const html = `
<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#26231f;max-width:560px">
  <p>Hi ${escapeHtml(firstName)},</p>
  ${paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join("\n  ")}
  <p><a href="${escapeHtml(button.url)}" style="display:inline-block;padding:10px 18px;background:#a83f31;color:#fff;text-decoration:none">${escapeHtml(button.label)}</a></p>
  <p style="color:#5b5650">Aikido Shinju-Kai</p>
</div>`;
  return { text, html };
}

// FSDP-89. Never throws: sign-up has already worked, and the student can
// press "Resend email" if this one doesn't arrive.
export async function sendEmailConfirmation({ to, fullName, token }) {
  try {
    const url = `${publicSiteUrl()}/verify-email?token=${encodeURIComponent(token)}`;
    const { text, html } = buildEmail({
      fullName,
      paragraphs: [
        "Please confirm this is your email address, so your payment, booking and grading emails reach you.",
        "Click the button below. The link works once and expires in 24 hours. You'll need to confirm before paying the registration fee.",
        "If you didn't create an Aikido Shinju-Kai account, you can ignore this email.",
      ],
      button: { label: "Confirm my email", url },
    });
    await sendEmail({ to, subject: "Confirm your email for Aikido Shinju-Kai", text, html });
  } catch (err) {
    console.error("Email confirmation failed to send:", err.message);
  }
}

// FSDP-87/88: an admin created an account for an existing member. Never throws:
// the account is saved, and the admin can resend the link.
export async function sendAccountSetupEmail({ to, fullName, token }) {
  try {
    const url = `${publicSiteUrl()}/setup-account?token=${encodeURIComponent(token)}`;
    const { text, html } = buildEmail({
      fullName,
      paragraphs: [
        "Aikido Shinju-Kai now has a member website, and we've created your account using your existing membership details.",
        "Click the button below to choose your password. You can then book classes, check in, and see your belt and membership online. The link works once and expires in 7 days.",
        "You don't need to sign up or pay again. If you weren't expecting this email, please contact your dojo.",
      ],
      button: { label: "Set up my account", url },
    });
    await sendEmail({ to, subject: "Your Aikido Shinju-Kai account is ready", text, html });
  } catch (err) {
    console.error("Account setup email failed to send:", err.message);
  }
}

// FSDP-90. Never throws: the forgot-password page shows the same message
// whether or not this works, so a mail problem is only logged.
export async function sendPasswordResetEmail({ to, fullName, token }) {
  try {
    const url = `${publicSiteUrl()}/reset-password?token=${encodeURIComponent(token)}`;
    const { text, html } = buildEmail({
      fullName,
      paragraphs: [
        "We received a request to reset the password for your Aikido Shinju-Kai account.",
        "Click the button below to choose a new password. The link works once and expires in 1 hour.",
        "If you didn't ask for this, you can ignore this email. Your password won't change.",
      ],
      button: { label: "Reset my password", url },
    });
    await sendEmail({ to, subject: "Reset your Aikido Shinju-Kai password", text, html });
  } catch (err) {
    console.error("Password reset email failed:", err.message);
  }
}
