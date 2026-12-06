// Talks to the instructor API. Uses the same saved token as AuthContext.
const API_URL = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
const TOKEN_KEY = "shinjukai_token";

async function request(path, { method = "GET", body } = {}) {
  if (!API_URL) throw new Error("Backend address not set. Add VITE_API_URL to frontend/.env and restart.");

  let res;
  try {
    res = await fetch(`${API_URL}/api/instructor${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${localStorage.getItem(TOKEN_KEY) || ""}`,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Cannot reach the server. Is the backend running?");
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || "Something went wrong.");
  return data;
}

// Today's group classes and accepted private lessons: { classes, privateLessons }.
// Pass a YYYY-MM-DD date for another day (for example tomorrow).
export const getToday = (date) => request(date ? `/classes?date=${date}` : "/classes");
// month: "YYYY-MM" for a month, or { week: "YYYY-MM-DD" } for 7 days from that date.
export const getCalendar = (month) =>
  request(`/calendar?${new URLSearchParams(typeof month === "string" ? { month } : month)}`);
// Past lessons tab: past classes and private lessons, newest first, 20 at a time.
export const getPastLessons = (offset = 0) => request(`/past-lessons?offset=${offset}`);
// status: "present" | "absent" | null (clears the mark)
export const markPrivateLesson = (lessonId, status) =>
  request(`/private-lessons/${lessonId}/attendance`, { method: "PUT", body: { status } }).then((d) => d.lesson);
export const getOffers =() => request("/offers").then((d) => d.offers);
export const acceptOffer = (offerId) => request(`/offers/${offerId}/accept`, { method: "POST" });
export const declineOffer = (offerId, reason) => request(`/offers/${offerId}/decline`, { method: "POST", body: { reason } });
export const getAttendanceTrends =() => request("/attendance-trends");
// Instructor leave: what it would affect, take it, list it, cancel it.
export const getLeave = () => request("/leave");
export const previewLeave = (from, to) => request(`/leave/preview?${new URLSearchParams({ from, to })}`);
export const takeLeave = (body) => request("/leave", { method: "POST", body });
export const cancelLeave = (leaveId) => request(`/leave/${leaveId}`, { method: "DELETE" });
export const getStudentProgress =(studentId) => request(`/students/${studentId}/progress`);
// FSDP-13: one student's attendance history between two dates, a page at a time.
// from / to are "YYYY-MM-DD", or "" for no limit on that side.
export const getStudentAttendance = (studentId, { from = "", to = "" }, offset = 0) =>
  request(`/students/${studentId}/attendance?${new URLSearchParams({ from, to, offset })}`);
export const getGradingReadiness =() => request("/grading-readiness").then((d) => d.students);
export const getUpcomingGradings = () => request("/gradings").then((d) => d.gradings);
// FSDP-18 / FSDP-75: the examiner's candidates, and saving one assessment.
// body: { result: "pass" | "fail" | null, feedback, signature, submit }
export const getAssessments = (gradingId) => request(`/gradings/${gradingId}/assessments`);
export const getGradingPanel = (gradingId) => request(`/gradings/${gradingId}/panel`);
export const saveAssessment = (gradingId, applicationId, body) =>
  request(`/gradings/${gradingId}/assessments/${applicationId}`, { method: "PUT", body }).then((d) => d.candidate);
// Grading sheet: many candidates at once. body: { items: [{ applicationId, result, feedback, signature? }],
// signature, submit }. Returns every candidate, updated.
export const saveAssessmentSheet = (gradingId, body) =>
  request(`/gradings/${gradingId}/assessments`, { method: "PUT", body }).then((d) => d.candidates);
export const getGradingApplicants =(gradingId) => request(`/gradings/${gradingId}/applicants`);
export const setApplicantApproval = (gradingId, studentId, approved) =>
  request(`/gradings/${gradingId}/applicants/${studentId}/approval`, { method: "PUT", body: { approved } });
// FSDP-69 "Can't make it": returns the updated roster session.
export const requestCover = (sessionId, reason) =>
  request(`/sessions/${sessionId}/cover-request`, { method: "POST", body: { reason } }).then((d) => d.session);
export const getRoster =(sessionId) => request(`/sessions/${sessionId}/roster`);
export const saveAttendance = (sessionId, records) =>
  request(`/sessions/${sessionId}/attendance`, { method: "PUT", body: { records } });
