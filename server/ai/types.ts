import type { z } from "zod";

export interface Turn { from: "user" | "agent"; text: string }
export interface ToolSpec { name: string; description: string; schema: z.ZodObject }
export interface Conversation {
  system: string;
  turns: Turn[];
  tools: ToolSpec[];
  /** Runs one tool. It never throws for a refused change: the refusal comes back as text for the model to explain. */
  run: (name: string, input: unknown) => Promise<string>;
}

/** What the app needs from a language model. Claude and Gemini both fit behind this. */
export interface Model {
  readonly name: string;
  /** One structured answer, checked against the schema. */
  json<T extends z.ZodType>(system: string, prompt: string, schema: T): Promise<z.infer<T>>;
  /** Talks and calls tools until it has an answer for the person. */
  converse(conversation: Conversation): Promise<string>;
}

export const MAX_ROUNDS = 8;

/** Alternating turns that start with the person, which both APIs expect. */
export function tidyTurns(turns: Turn[]): Turn[] {
  const out: Turn[] = [];
  for (const t of turns) {
    const last = out.at(-1);
    if (last?.from === t.from) last.text += `\n\n${t.text}`;
    else if (last || t.from === "user") out.push({ ...t });
  }
  return out;
}
