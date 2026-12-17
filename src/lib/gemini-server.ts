// Server-only Gemini client helpers. The API key never leaves the server:
// route handlers construct the client here and return only ephemeral tokens
// (interaction-scoped auth tokens) to the browser.

import { GoogleGenAI } from "@google/genai";

export const LIVE_MODEL = "gemini-live-duplex-1";
export const API_VERSION = "v1beta";

/** Cheap current text model used for post-session judging. Verified to
 *  exist (GA, listed on Google's Gemini API pricing page, Dec 2026).
 *  Overridable with GEMINI_JUDGE_MODEL. */
export const JUDGE_MODEL =
  process.env.GEMINI_JUDGE_MODEL ?? "gemini-3.5-flash-lite";

export function getServerClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({ apiKey, apiVersion: API_VERSION });
}

export function isKeyConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY);
}
