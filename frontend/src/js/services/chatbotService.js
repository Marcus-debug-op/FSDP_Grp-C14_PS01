// Student help chatbot (FSDP-127).
const API_URL = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
const TOKEN_KEY = "shinjukai_token";

// history: earlier messages [{ role: "user" | "model", text }]. Returns { reply }.
export async function askChatbot(message, history) {
  if (!API_URL) throw new Error("Backend address not set. Add VITE_API_URL to frontend/.env and restart.");
  let res;
  try {
    res = await fetch(`${API_URL}/api/student/chatbot`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem(TOKEN_KEY) || ""}` },
      body: JSON.stringify({ message, history }),
    });
  } catch {
    throw new Error("Can't reach the server. Check your connection and try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || "Chat is unavailable right now.");
  return data;
}
