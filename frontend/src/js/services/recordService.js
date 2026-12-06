// Belt and membership record (FSDP-116). Same small request() pattern as beltService.js.
const API_URL = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
const TOKEN_KEY = "shinjukai_token";

// Every call here needs a signed-in user: the record is only ever the caller's own,
// or an admin asking for one student's.
async function send(path) {
  if (!API_URL) throw new Error("Backend address not set. Add VITE_API_URL to frontend/.env and restart.");
  try {
    return await fetch(`${API_URL}${path}`, {
      headers: { Authorization: `Bearer ${localStorage.getItem(TOKEN_KEY) || ""}` },
    });
  } catch {
    throw new Error("Cannot reach the server. Is the backend running?");
  }
}

async function json(path) {
  const res = await send(path);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || "Something went wrong.");
  return data;
}

// studentId = null for the signed-in student's own record; a number for an admin.
const base = (studentId) => (studentId ? `/api/record/students/${studentId}` : "/api/record/me");

// Returns { record }. See recordController.buildRecord for the fields.
export const getRecord = (studentId = null) => json(base(studentId));

// The record photo as an object URL, or null if there isn't one. Caller revokes it.
export async function getRecordPhotoUrl(studentId = null) {
  const res = await send(`${base(studentId)}/photo`);
  if (!res.ok) return null;
  return URL.createObjectURL(await res.blob());
}

