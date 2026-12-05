// Talks to the payment API. Uses the same saved token as AuthContext.
const API_URL = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
const TOKEN_KEY = "shinjukai_token";

async function request(path, options = {}) {
  if (!API_URL) {
    throw new Error("Backend address not set. Add VITE_API_URL to frontend/.env and restart.");
  }

  let res;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${localStorage.getItem(TOKEN_KEY) || ""}`,
        ...options.headers,
      },
    });
  } catch {
    throw new Error("Cannot reach the server. Is the backend running?");
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || "Something went wrong.");
  return data;
}

// { plans: [...], packages: [...], renewal }
export const getOptions = () => request("/api/payments/options");

// Sends the student to Stripe Checkout. kind = "membership" | "credits"
export async function startCheckout(kind, itemId) {
  const { url } = await request("/api/payments/checkout", {
    method: "POST",
    body: JSON.stringify({ kind, itemId }),
  });
  window.location.assign(url);
}

// FSDP-85: where the student stands with renewal, for the profile page.
// { state, currentEndDate, paidUntil, opensOn, canRenew, plan, startDate, endDate }
export const getRenewal = () => request("/api/payments/renewal");

// { status, purpose, amountCents, failureReason, membership }
export const getCheckoutStatus = (sessionId) =>
  request(`/api/payments/session/${encodeURIComponent(sessionId)}`);

// FSDP-109: downloads the PDF receipt for one successful payment.
// The file is fetched with the saved token, then saved as "<receiptNumber>.pdf".
export async function downloadReceipt(paymentId, receiptNumber) {
  if (!API_URL) {
    throw new Error("Backend address not set. Add VITE_API_URL to frontend/.env and restart.");
  }

  let res;
  try {
    res = await fetch(`${API_URL}/api/payments/${encodeURIComponent(paymentId)}/receipt`, {
      headers: { Authorization: `Bearer ${localStorage.getItem(TOKEN_KEY) || ""}` },
    });
  } catch {
    throw new Error("Cannot reach the server. Is the backend running?");
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.message || "Couldn't get the receipt. Please try again.");
  }

  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = `${receiptNumber || `receipt-${paymentId}`}.pdf`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give the browser a moment to start the download before freeing the file.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
