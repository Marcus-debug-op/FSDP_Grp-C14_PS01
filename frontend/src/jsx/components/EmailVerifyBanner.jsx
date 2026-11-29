import { useState } from "react";
import { useAuth } from "../context/AuthContext.jsx";
import { resendVerification } from "../../js/services/authService.js";
import "../../css/auth.css";

// FSDP-89: shown to a signed-in student until they confirm their email.
// Shows nothing for confirmed students, instructors and admins.
export default function EmailVerifyBanner() {
  const { user, refreshUser } = useAuth();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (!user || user.role !== "student" || user.emailVerified !== false) return null;

  async function resend() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await resendVerification();
      if (result.alreadyVerified) await refreshUser();
      else setMessage(result.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function checkAgain() {
    setBusy(true);
    setError("");
    try {
      const fresh = await refreshUser();
      if (fresh && !fresh.emailVerified) setMessage("Not confirmed yet. Click the link in the email we sent you, then try again.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="verify-banner" role="status">
      <p>
        <strong>Please confirm your email.</strong> We sent a link to {user.email}. You'll need
        to confirm it before paying the registration fee.
      </p>
      {message && <p className="verify-banner-note">{message}</p>}
      {error && <p className="verify-banner-note verify-banner-error" role="alert">{error}</p>}
      <div className="verify-banner-actions">
        <button type="button" className="btn btn-primary btn-small" onClick={resend} disabled={busy}>Resend email</button>
        <button type="button" className="btn btn-outline btn-small" onClick={checkAgain} disabled={busy}>I've confirmed it</button>
      </div>
    </div>
  );
}
