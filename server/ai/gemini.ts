import type { Content, GoogleGenAI, Part } from "@google/genai";
import { z } from "zod";
import { MAX_ROUNDS, tidyTurns, type Conversation, type Model } from "./types.ts";

const jsonSchema = (schema: z.ZodType) => {
  const { $schema, ...rest } = z.toJSONSchema(schema, { io: "input" });
  return rest;
};

export class GeminiModel implements Model {
  readonly name = "Gemini";
  private client: { models: Pick<GoogleGenAI["models"], "generateContent"> };
  private model: string;
  constructor(client: { models: Pick<GoogleGenAI["models"], "generateContent"> }, model: string) { this.client = client; this.model = model; }

  async json<T extends z.ZodType>(system: string, prompt: string, schema: T): Promise<z.infer<T>> {
    const response = await this.client.models.generateContent({
      model: this.model, contents: prompt,
      config: { systemInstruction: system, responseMimeType: "application/json", responseJsonSchema: jsonSchema(schema) },
    });
    if (!response.text) throw new Error(`Gemini returned no usable output (${response.candidates?.[0]?.finishReason ?? "blocked"})`);
    return schema.parse(JSON.parse(response.text));
  }

  async converse({ system, turns, tools, run }: Conversation): Promise<string> {
    const contents: Content[] = tidyTurns(turns).map((t) => ({ role: t.from === "user" ? "user" : "model", parts: [{ text: t.text }] }));
    const functionDeclarations = tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: jsonSchema(t.schema) }));
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const response = await this.client.models.generateContent({ model: this.model, contents, config: { systemInstruction: system, tools: [{ functionDeclarations }] } });
      const calls = response.functionCalls ?? [];
      if (!calls.length) {
        const text = response.text?.trim();
        if (!text) throw new Error(`Gemini returned an empty answer (${response.candidates?.[0]?.finishReason ?? "blocked"})`);
        return text;
      }
      contents.push(response.candidates![0].content!); // unchanged, because it carries Gemini's thought signatures
      const parts: Part[] = [];
      for (const call of calls) parts.push({ functionResponse: { id: call.id, name: call.name, response: { output: await run(call.name ?? "", call.args ?? {}) } } });
      contents.push({ role: "user", parts });
    }
    throw new Error("Gemini took too many steps");
  }
}
