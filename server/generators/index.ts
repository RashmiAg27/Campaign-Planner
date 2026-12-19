import Anthropic from "@anthropic-ai/sdk";
import { ClaudeGenerator } from "./claude.ts";
import { templateGenerator } from "./template.ts";
import type { TextGenerator } from "./types.ts";

export function createGenerator(env: NodeJS.ProcessEnv = process.env): TextGenerator {
  if (env.TEXT_PROVIDER !== "claude") return templateGenerator;
  if (!env.ANTHROPIC_API_KEY) {
    console.warn("TEXT_PROVIDER is claude but ANTHROPIC_API_KEY is not set. Using templates.");
    return templateGenerator;
  }
  return new ClaudeGenerator(new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: 90_000, maxRetries: 1 }));
}

/** If the provider fails, fall back to templates and say so, rather than leaving the user with nothing. */
export async function generate<T>(generator: TextGenerator, work: (g: TextGenerator) => Promise<T>): Promise<{ value: T; by: string }> {
  try {
    return { value: await work(generator), by: generator.name };
  } catch (error) {
    if (generator === templateGenerator) throw error;
    const why = error instanceof Anthropic.AuthenticationError ? "the API key was rejected"
      : error instanceof Anthropic.RateLimitError ? "the rate limit was reached"
      : error instanceof Anthropic.APIError ? `API error ${error.status ?? "(network)"}`
      : (error as Error).message;
    console.error(`${generator.name} failed: ${why}. Using templates.`);
    return { value: await work(templateGenerator), by: `Templates, because ${generator.name} was unavailable` };
  }
}
