// Sends a question to Google's Gemini API (FSDP-127 help chatbot).
// Settings live in backend/.env (and on Render), never in the code:
//   GEMINI_API_KEY=key from https://aistudio.google.com
//   GEMINI_MODEL=model name shown in AI Studio, e.g. gemini-3.5-flash-lite
// The key is only used here on the server; the browser never sees it.

export function geminiConfigured() {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_MODEL);
}

// history: [{ role: "user" | "model", text }] ending with the new question.
// Returns the reply text. Throws if Gemini can't be reached or answers badly.
export async function askGemini({ systemInstruction, history }) {
  const model = encodeURIComponent(process.env.GEMINI_MODEL);
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: history.map((m) => ({ role: m.role, parts: [{ text: m.text }] })),
      generationConfig: { temperature: 0.2, maxOutputTokens: 1024 },
    }),
    signal: AbortSignal.timeout(25000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    // Google's status and message only (never the key).
    const err = new Error(`Gemini API error ${response.status}: ${body.error?.message || "no details"}`);
    err.status = response.status;
    throw err;
  }
  const text = (body.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
  if (!text) {
    const err = new Error(`Gemini returned no text (finishReason: ${body.candidates?.[0]?.finishReason || "unknown"})`);
    err.emptyReply = true;
    throw err;
  }
  return text;
}
