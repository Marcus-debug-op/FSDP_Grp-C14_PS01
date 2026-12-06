import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";
import { checkSetupToken } from "../../js/services/authService.js";
import usePageTitle from "../../js/hooks/usePageTitle.js";
import "../../css/auth.css";

// FSDP-88: an existing member opens the "Set up my account" email
// (/setup-account?token=...), chooses a password and is signed in straight
// away: no application or registration payment.
export default function SetupAccount() {
  usePageTitle("Set up your account");
  const { setupAccount } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // Read once, then removed from the address bar (like the reset-password page).
  const [token] = useState(() => searchParams.get("token") || "");
  const [status, setStatus] = useState("checking"); // checking | ready | invalid
  const [message, setMessage] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    window.history.replaceState(null, "", "/setup-account");
    let cancelled = false;
    if (!token) {
      setStatus("invalid");
      setMessage("This setup link is incomplete. Please contact your dojo to send you a new one.");
      return undefined;
    }
    checkSetupToken(token)
      .then((result) => {
        if (cancelled) return;
        setStatus(result.valid ? "ready" : "invalid");
        setMessage(result.valid ? "" : result.message);
      })
      .catch((err) => {
        if (cancelled) return;
        setStatus("invalid");
        setMessage(err.message);
      });
    return () => { cancelled = true; };
  }, [token]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    if (password.length < 8 || password.length > 72) {
      setError("Password must be 8–72 characters.");
      return;
    }
    if (password !== confirm) {
      setError("The two passwords don't match.");
      return;
    }
    setSubmitting(true);
    try {
      await setupAccount({ token, password });
      navigate("/dashboard", { replace: true });
    } catch (err) {
      setError(err.message);
      setSubmitting(false);
    }
  }

  return (
    <section className="section">
      <div className="container narrow">
        <p className="eyebrow">Welcome</p>
        <h1>Set up your account</h1>

        {status === "checking" && <p role="status">Checking your link...</p>}

        {status === "invalid" && (
          <div className="auth-form">
            <p className="form-error" role="alert">{message}</p>
            <Link className="btn btn-primary" to="/contact">Contact us</Link>
          </div>
        )}

        {status === "ready" && (
          <>
            <p className="lead">Your membership is already on our records. Choose a password to see your belt, membership and classes.</p>
            <form className="auth-form" onSubmit={handleSubmit}>
              {error && <p className="form-error" role="alert">{error}</p>}
              <label>
                Password
                <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
                       autoComplete="new-password" minLength={8} maxLength={72} required />
                <span className="form-hint">8–72 characters.</span>
              </label>
              <label>
                Confirm password
                <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)}
                       autoComplete="new-password" minLength={8} maxLength={72} required />
              </label>
              <button type="submit" className="btn btn-primary" disabled={submitting}>
                {submitting ? "Setting up..." : "Set password and sign in"}
              </button>
            </form>
          </>
        )}
      </div>
    </section>
  );
}
