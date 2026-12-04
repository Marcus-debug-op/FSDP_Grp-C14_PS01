// Admin: create accounts for existing members (FSDP-87).
const API_URL = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
const TOKEN_KEY = "shinjukai_token";

async function request(path, { method = "GET", body } = {}) {
  if (!API_URL) throw new Error("Backend address not set. Add VITE_API_URL to frontend/.env and restart.");
  let res;
  try {
    res = await fetch(`${API_URL}/api/admin/existing-members${path}`, {
      method,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem(TOKEN_KEY) || ""}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Cannot reach the server. Is the backend running?");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || "Something went wrong.");
  return data;
}

// { plans: [{ id, name, durationMonths }], today: "YYYY-MM-DD" }
export const getExistingMemberOptions = () => request("/options");

// Returns { member, message }
export const createExistingMember = (details) => request("", { method: "POST", body: details });

// { members: [{ id, fullName, email, lastSentAt, linkExpired }] }
export const getPendingSetup = () => request("/pending");

// Returns { message }
export const resendSetupLink = (id) => request(`/${id}/resend`, { method: "POST" });
