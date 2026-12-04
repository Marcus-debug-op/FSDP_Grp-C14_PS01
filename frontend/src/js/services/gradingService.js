// Talks to the grading API.
// Address comes from frontend/.env (VITE_API_URL).
const API_URL = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
const TOKEN_KEY = "shinjukai_token"; // same key AuthContext.jsx saves the login under

async function request(path, { method = "GET", body } = {}) {
  if (!API_URL) {
    throw new Error("Backend address not set. Add VITE_API_URL to frontend/.env and restart.");
  }

  const headers = { Authorization: `Bearer ${localStorage.getItem(TOKEN_KEY) || ""}` };
  if (body !== undefined) headers["Content-Type"] = "application/json";

  let res;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Cannot reach the server. Is the backend running?");
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || "Something went wrong.");
  return data;
}

// Everything the grading page needs, in one call. Serves both the progress bar
// (FSDP-61) and the eligibility breakdown (FSDP-63), because they are computed
// from the same counts:
//   { profileReady, currentBelt, nextBelt, atHighestBelt, progress,
//     eligible, unmet, nextGrading, application, canApply, syllabus }
//
// `canApply` is the server's own decision and is re-checked when an
// application is actually submitted -- never treat it as the only gate.
//
// `fee` is { amountCents } for the belt being graded for, or null when no exam
// fee has been set up for it -- in which case canApply is false too.
export const getEligibility = () => request("/api/grading/eligibility");

// the student has decided to apply. The server checks eligibility,
// the deadline and the fee again, then answers with a Stripe Checkout address,
// and this sends the browser there (same as paymentService.startCheckout).
//
// Nothing is created by this call. The application only exists once Stripe has
// confirmed the exam fee, so closing the Stripe page leaves nothing behind.
export async function applyForGrading(gradingSessionId) {
  const { url } = await request("/api/grading/applications", {
    method: "POST",
    body: { gradingSessionId },
  });
  window.location.assign(url);
}

// the student's grading applications and where each stands, for the
// status tracker. Returns:
//   { steps:        [{ key, label }, ...]   the fixed four-step journey,
//     applications: [{ id, gradingSessionId, belt:{name,colour},
//                      gradingDate, startTime, centreName, appliedOn,
//                      acceptedOn, assessedOn, releasedOn,
//                      step, statusKey, statusLabel }, ...] }  newest first
//
// `step` is 1..steps.length -- how far this application has reached. The result
// itself is never included here; once released the last step is "Results released"
// and the result is read with getMyResults (FSDP-106).
export const getMyApplications = () => request("/api/grading/applications/me");

// the student's assessed gradings, newest first:
//   { results: [{ applicationId, belt:{name,colour}, gradingDate, centreName, assessedOn,
//                 released, releasedOn, result, feedback, examinerName }] }
// result / feedback / examinerName are null until an admin or the chief examiner releases them.
export const getMyResults = () => request("/api/grading/results/me");

// FSDP-106 release (admin, or the grading's chief examiner). Each released student gets a notice + email.
// One result: { released: { applicationId, studentId, result, beltUpdated } }
export const releaseResult = (applicationId) =>
  request(`/api/grading-results/applications/${applicationId}/release`, { method: "POST" });
// Every submitted, unreleased result in one grading: { releasedCount, released: [...] }
export const releaseGradingResults = (gradingId) =>
  request(`/api/grading-results/sessions/${gradingId}/release`, { method: "POST" });

// FSDP-104 private grading requests. Student:
//   { request, canRequest, blockedReason, eligible, belt, centres, homeCentreId, maxDates, firstDate, lastDate }
export const getMyPrivateGradingRequest = () => request("/api/grading-requests/me");
// body: { centreId, dates: ["YYYY-MM-DD", ...up to 3], note }
export const requestPrivateGrading = (body) =>
  request("/api/grading-requests", { method: "POST", body }).then((d) => d.request);
export const withdrawPrivateGradingRequest = (id) =>
  request(`/api/grading-requests/${id}/withdraw`, { method: "POST" });
// Admin: waiting requests with each student's standing, and declining one with a reason.
export const getPrivateGradingRequests = () => request("/api/grading-requests").then((d) => d.requests);
export const declinePrivateGradingRequest = (id, reason) =>
  request(`/api/grading-requests/${id}/decline`, { method: "POST", body: { reason } });
