// Picks the AI provider for the help chatbot (FSDP-127):
// Groq if GROQ_API_KEY is set, otherwise Gemini (GEMINI_API_KEY + GEMINI_MODEL).
import { askGroq, groqConfigured } from "./groq.js";
import { askGemini, geminiConfigured } from "./gemini.js";

export function aiConfigured() {
  return groqConfigured() || geminiConfigured();
}

export function aiProvider() {
  return groqConfigured() ? "groq" : geminiConfigured() ? "gemini" : "none";
}

export async function askAI({ systemInstruction, history }) {
  return groqConfigured()
    ? askGroq({ systemInstruction, history })
    : askGemini({ systemInstruction, history });
}
