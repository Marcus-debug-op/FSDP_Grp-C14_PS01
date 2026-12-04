// Sends a question to Groq (FSDP-127 help chatbot). Used instead of Gemini
// when GROQ_API_KEY is set, because Google blocks Gemini requests from some
// hosting servers (Render showed "User location is not supported").
// Settings live in backend/.env (and on Render), never in the code:
//   GROQ_API_KEY=key from https://console.groq.com/keys
//   GROQ_MODEL=openai/gpt-oss-20b   (optional; this is the default.
//              openai/gpt-oss-120b is smarter but slower. Llama models need
//              a paid Groq plan: "model does not exist or you do not have access")
// The key is only used here on the server; the browser never sees it.

const DEFAULT_MODEL = "openai/gpt-oss-20b";

export function groqConfigured() {
  return Boolean(process.env.GROQ_API_KEY);
}

// history: [{ role: "user" | "model", text }] ending with the new question.
// Returns the reply text. Throws if Groq can't be reached or answers badly.
export async function askGroq({ systemInstruction, history }, retried = false) {
  const model = process.env.GROQ_MODEL || DEFAULT_MODEL;
  // gpt-oss models "think" before answering. Keep that short so replies are
  // quick and the thinking doesn't use up the token limit.
  const reasoning = model.startsWith("openai/gpt-oss") ? { reasoning_effort: "low" } : {};
  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${process.env.GROQ_API_KEY}` },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: systemInstruction },
        // Groq uses "assistant" where Gemini uses "model".
        ...history.map((m) => ({ role: m.role === "model" ? "assistant" : "user", content: m.text })),
      ],
      temperature: 0.2,
      max_tokens: 2048,
      ...reasoning,
    }),
    signal: AbortSignal.timeout(25000),
  });
  const body = await response.json().catch(() => ({}));
  // Free plan per-minute limit: wait as long as Groq asks (if it's short) and try once more.
  if (response.status === 429 && !retried) {
    const wait = Number(response.headers.get("retry-after"));
    if (wait > 0 && wait <= 10) {
      await new Promise((r) => setTimeout(r, wait * 1000));
      return askGroq({ systemInstruction, history }, true);
    }
  }
  if (!response.ok) {
    // Groq's status and message only (never the key).
    const err = new Error(`Groq API error ${response.status}: ${body.error?.message || "no details"}`);
    err.status = response.status;
    throw err;
  }
  const text = (body.choices?.[0]?.message?.content || "").trim();
  if (!text) {
    const err = new Error(`Groq returned no text (finish_reason: ${body.choices?.[0]?.finish_reason || "unknown"})`);
    err.emptyReply = true;
    throw err;
  }
  return text;
}
