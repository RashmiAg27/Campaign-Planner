import type Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { MAX_ROUNDS, tidyTurns, type Conversation, type Model } from "./types.ts";

const MODEL = "claude-opus-5-5";

export class ClaudeModel implements Model {
  readonly name = "Claude";
  private client: Pick<Anthropic, "messages">;
  constructor(client: Pick<Anthropic, "messages">) { this.client = client; }

  async json<T extends z.ZodType>(system: string, prompt: string, schema: T): Promise<z.infer<T>> {
    const response = await this.client.messages.parse({
      model: MODEL, max_tokens: 16000, system,
      messages: [{ role: "user", content: prompt }],
      output_config: { effort: "low", format: zodOutputFormat(schema) },
    });
    if (response.stop_reason === "refusal") throw new Error("Claude declined this request");
    if (!response.parsed_output) throw new Error(`Claude returned no usable output (${response.stop_reason})`);
    return response.parsed_output as z.infer<T>;
  }

  async converse({ system, turns, tools, run }: Conversation): Promise<string> {
    const messages: Anthropic.MessageParam[] = tidyTurns(turns).map((t) => ({ role: t.from === "user" ? "user" : "assistant", content: t.text }));
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const response = await this.client.messages.create({
        model: MODEL, max_tokens: 16000, messages,
        // The instructions and tools never change, so they are cached between messages.
        system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
        tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: z.toJSONSchema(t.schema, { io: "input" }) as Anthropic.Tool.InputSchema })),
        output_config: { effort: "low" },
      });
      if (response.stop_reason === "refusal") throw new Error("Claude declined this request");
      if (response.stop_reason === "max_tokens") throw new Error("Claude's answer was cut off");
      const calls = response.content.filter((b) => b.type === "tool_use");
      if (!calls.length) {
        const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim();
        if (!text) throw new Error("Claude returned an empty answer");
        return text;
      }
      messages.push({ role: "assistant", content: response.content });
      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const call of calls) results.push({ type: "tool_result", tool_use_id: call.id, content: await run(call.name, call.input) });
      messages.push({ role: "user", content: results });
    }
    throw new Error("Claude took too many steps");
  }
}
