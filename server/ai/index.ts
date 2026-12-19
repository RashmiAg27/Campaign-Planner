import Anthropic from "@anthropic-ai/sdk";
import { ApiError, GoogleGenAI } from "@google/genai";
import { ClaudeModel } from "./claude.ts";
import { GeminiModel } from "./gemini.ts";
import type { Model } from "./types.ts";

/** Claude or Gemini, whichever has a key. Null means the app works offline. */
export function createModel(env: NodeJS.ProcessEnv = process.env): Model | null {
  const geminiKey = env.GEMINI_API_KEY || env.GOOGLE_API_KEY;
  const choice = env.AI_PROVIDER || "auto";
  if (choice === "offline") return null;
  if (choice === "gemini" || (choice === "auto" && !env.ANTHROPIC_API_KEY && geminiKey)) {
    // The "-latest" model names and tool calling are only served on v1beta. On v1 they return 404.
    if (geminiKey) return new GeminiModel(new GoogleGenAI({ apiKey: geminiKey, apiVersion: "v1beta", httpOptions: { timeout: 20_000, retryOptions: { attempts: 1 } } }), env.GEMINI_MODEL || "gemini-flash-latest", "gemini-flash-lite-latest");
    console.warn("AI_PROVIDER is gemini but GEMINI_API_KEY is not set. Working offline.");
    return null;
  }
  // Asking for Claude by name also allows a sign-in from `ant auth login`, with no key.
  if (choice === "claude" || env.ANTHROPIC_API_KEY) {
    return new ClaudeModel(new Anthropic({ ...(env.ANTHROPIC_API_KEY ? { apiKey: env.ANTHROPIC_API_KEY } : {}), timeout: 90_000, maxRetries: 1 }));
  }
  return null;
}

/** Why a model call failed, in words that are safe to show. */
export function whyFailed(error: unknown): string {
  const status = error instanceof Anthropic.APIError || error instanceof ApiError ? error.status : undefined;
  if (status === 401 || status === 403) return "the API key was rejected";
  if (status === 429) return "the usage limit was reached";
  if (status) return `the service returned error ${status}`;
  if (error instanceof Anthropic.APIError) return "the service couldn't be reached";
  return error instanceof Error && /^(Claude|Gemini) /.test(error.message) ? error.message : "the answer couldn't be used";
}
