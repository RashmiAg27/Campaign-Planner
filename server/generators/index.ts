import { whyFailed } from "../ai/index.ts";
import type { Model } from "../ai/types.ts";
import { AiGenerator } from "./ai.ts";
import { templateGenerator } from "./template.ts";
import type { TextGenerator } from "./types.ts";

export const createGenerator = (model: Model | null): TextGenerator => (model ? new AiGenerator(model) : templateGenerator);

/** If the AI fails, fall back to templates and say so, rather than leaving the user with nothing. */
export async function generate<T>(generator: TextGenerator, work: (g: TextGenerator) => Promise<T>): Promise<{ value: T; by: string }> {
  try {
    return { value: await work(generator), by: generator.name };
  } catch (error) {
    if (generator === templateGenerator) throw error;
    console.error(`${generator.name} couldn't write this: ${whyFailed(error)}. Using templates.`);
    return { value: await work(templateGenerator), by: `Templates, because ${generator.name} was unavailable` };
  }
}
