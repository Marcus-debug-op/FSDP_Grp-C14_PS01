import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";
import { verifyEmail } from "../../js/services/authService.js";
import usePageTitle from "../../js/hooks/usePageTitle.js";
import "../../css/auth.css";

// FSDP-89: opened from the "Confirm your email" email (/verify-email?token=...).
// Works whether or not the student is signed in on this device.
export default function VerifyEmail() {
  usePageTitle("Confirm your email");
  const { user, refreshUser } = useAuth();
  const [searchParams] = useSearchParams();
  // Read once, then removed from the address bar (like the reset-password page).
  const [token] = useState(() => searchParams.get("token") || "");
  const [status, setStatus] = useState("checking"); // checking | done | invalid
  const [message, setMessage] = useState("");
  const started = useRef(false); // a link only works once, so never send it twice

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    window.history.replaceState(null, "", "/verify-email");
    if (!token) {
      setStatus("invalid");
      setMessage("This confirmation link is incomplete. Sign in and press \"Resend email\" to get a new one.");
      return;
    }
    verifyEmail(token)
      .then((result) => {
        setStatus("done");
        setMessage(result.message);
        // If they're signed in here, update the banner and checkout straight away.
        if (localStorage.getItem("shinjukai_token")) refreshUser().catch(() => {});
      })
      .catch((err) => {
        setStatus("invalid");
        setMessage(err.message);
      });
  }, [token, refreshUser]);

  return (
    <section className="section">
      <div className="container narrow">
        <p className="eyebrow">Account</p>
        <h1>Confirm your email</h1>

        {status === "checking" && <p role="status">Confirming your email...</p>}

        {status === "done" && (
          <div className="auth-form">
            <p className="form-success" role="status">{message}</p>
            {user
              ? <Link className="btn btn-primary" to="/registration/checkout">Continue to registration payment</Link>
              : <Link className="btn btn-primary" to="/signin">Sign in to continue</Link>}
          </div>
        )}

        {status === "invalid" && (
          <div className="auth-form">
            <p className="form-error" role="alert">{message}</p>
            <Link className="btn btn-primary" to={user ? "/dashboard" : "/signin"}>
              {user ? "Go to my dashboard" : "Sign in"}
            </Link>
          </div>
        )}
      </div>
    </section>
  );
}
