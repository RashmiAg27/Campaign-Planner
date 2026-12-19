import { z } from "zod";
import { APPROACH_IDS, CHANNEL_IDS, LANDING_FIELDS, CHANNELS, STYLE_IDS, THEME_IDS, TIMEZONES } from "../shared/channels.ts";
import type { Asset } from "../shared/types.ts";

const text = (label: string, max: number) => z.string({ error: `${label} is missing.` }).trim().min(1, `${label} is missing.`).max(max, `Keep ${label.toLowerCase()} under ${max} characters.`);
const whole = (label: string, max: number) => z.number({ error: `${label} must be a number.` }).int(`${label} must be a whole number.`).min(1, `${label} must be at least 1.`).max(max, `${label} can't be more than ${max.toLocaleString("en-US")}.`);
const isRealDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d);

export const briefSchema = z.strictObject({
  eventType: text("Event type", 40),
  program: text("Program", 80),
  title: text("Title", 80),
  date: z.string({ error: "Date is missing." }).refine(isRealDate, "Date isn't a real date."),
  time: z.string({ error: "Time is missing." }).regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Time must look like 18:30."),
  timezone: z.enum(TIMEZONES as [string, ...string[]], { error: "Choose a listed time zone." }),
  audience: text("Audience", 200),
  goal: whole("Registration goal", 1_000_000),
  budget: whole("Budget", 100_000_000),
  channels: z.array(z.enum(CHANNEL_IDS)).min(1, "Connect at least one tool.").transform((c) => CHANNEL_IDS.filter((id) => c.includes(id))),
});

export const planPatchSchema = z.strictObject({
  approach: z.enum(APPROACH_IDS).optional(), theme: z.enum(THEME_IDS).optional(), style: z.enum(STYLE_IDS).optional(),
});
export const optionPatchSchema = z.strictObject({
  selected: z.boolean().optional(),
  budget: z.number({ error: "Budget must be a number." }).int("Use whole dollars.").min(0, "Budget can't be negative.").max(100_000_000, "That budget is too large.").optional(),
  cpr: z.number({ error: "Cost per registration must be a number." }).min(0.5, "Cost per registration must be at least $0.50.").max(100_000, "That cost is too large.").optional(),
});
export const fingerprintSchema = z.strictObject({ fingerprint: z.string({ error: "Send the plan's fingerprint, so you only approve what you reviewed." }) });
export const launchSchema = z.strictObject({
  fingerprint: z.string({ error: "Send the plan's fingerprint, so you only launch what you reviewed." }),
  confirm: z.literal(true, { error: "Launching needs an explicit confirmation." }),
});
export const versionSchema = z.strictObject({ version: z.number({ error: "Send the version you reviewed." }).int() });
export const advanceSchema = z.strictObject({ days: z.number().int().min(1).max(90) });
export const chatSchema = z.strictObject({ message: text("Message", 1000), planId: z.string().nullable().optional() });

const formContent = z.strictObject({
  title: z.string().max(500), intro: z.string().max(2000), submitLabel: z.string().max(500), thankYou: z.string().max(2000),
  fields: z.array(z.strictObject({
    id: z.string().min(1).max(60), label: z.string().max(1000), type: z.enum(["text", "email", "tel", "select", "checkbox"]), required: z.boolean(),
    purpose: z.literal("email_consent").optional(), choices: z.array(z.string().max(200)).max(30).optional(),
  })).max(30).refine((f) => new Set(f.map((x) => x.id)).size === f.length, "Two fields share an id."),
});

/** Over-limit copy is accepted as a draft on purpose. The checks block its approval, not its saving. */
export function contentSchema(asset: Pick<Asset, "type" | "channel">) {
  if (asset.type === "form") return formContent;
  const fields = asset.type === "ad" ? CHANNELS[asset.channel!].fields : LANDING_FIELDS;
  return z.strictObject(Object.fromEntries(fields.map((f) => [f.key, z.string().max(5000)])));
}
