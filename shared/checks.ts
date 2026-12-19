import { BROCHURE_FIELDS, CHANNELS, LANDING_FIELDS, type CopyField } from "./channels.ts";
import type { Asset, FormContent, Issue } from "./types.ts";

/** Count what a person would call characters, so an emoji is one, not two. */
export const charCount = (text: string) => [...text.normalize("NFC")].length;

/** Undo tricks that would hide a phrase from the rules: odd spacing, curly quotes, zero-width characters. */
const normalize = (text: string) =>
  text.normalize("NFKC").replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, "").replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u2010-\u2015]/g, "-").replace(/\s+/g, " ");

const YOU = "(?:you|students|applicants|everyone|everybody|every applicant)";
const PROMISES: { pattern: RegExp; about: string }[] = [
  { pattern: /\bguarant(?:ee|ees|eed|eeing)\b/gi, about: "a guarantee" },
  { pattern: new RegExp(`\\b${YOU}(?:'ll| will| can| all| certainly| definitely| always)* (?:be|get|gets|is) (?:admitted|accepted)\\b`, "gi"), about: "admission" },
  { pattern: /\byou(?:'re| are) (?:already |as good as )?(?:admitted|accepted|in)(?= ?(?:$|[.!,]))/gi, about: "admission" },
  { pattern: /\b(?:get|getting) (?:admitted|accepted)\b/gi, about: "admission" },
  { pattern: /\b(?:assured|certain|automatic|instant|promised) (?:admission|acceptance|entry|enrollment|placement)\b/gi, about: "admission" },
  { pattern: /\b(?:admission|acceptance|entry|enrollment|placement|a job|employment|success) (?:is|are) (?:assured|certain|automatic|promised)\b/gi, about: "admission or outcomes" },
  { pattern: /\bwe(?:'ll| will)? (?:promise|ensure|assure)\b/gi, about: "a promise" },
  { pattern: /\b(?:secure|claim|lock in) your (?:admission|acceptance|place in the class|degree)\b/gi, about: "admission" },
  { pattern: /\b(?:you(?:'ll| will)|graduates will|students will) (?:\w+ )?(?:get|land|have|earn|find|secure|receive|walk into) (?:[\w-]+ ){0,3}(?:job|career|internship|salary|promotion|degree|scholarship|aid|place)\b/gi, about: "outcomes" },
  { pattern: /\b(?:you(?:'ll| will)|students will|everyone will) (?:\w+ )?graduate\b/gi, about: "graduation" },
  { pattern: /\b(?:land|get|secure|walk into) (?:your|a|the) (?:dream )?(?:job|career|promotion)\b/gi, about: "a job" },
  { pattern: /\b(?:double|triple|boost|increase) your (?:salary|income|pay|earnings)\b/gi, about: "earnings" },
  { pattern: /\b(?:100|one hundred) ?(?:%|percent) (?:\w+ )?(?:job|placement|employment|acceptance|admission|success|graduation|pass)\b/gi, about: "admission or outcomes" },
  { pattern: /\brisk[- ]free (?:admission|degree|application)\b/gi, about: "admission" },
];
// "does not guarantee admission" is the disclaimer we want, and "once you are admitted" is a condition.
// "not only guaranteed" is neither, so "only" does not count as a negation.
const ALLOWED_BEFORE = /(?:(?:\b(?:not|never|cannot|no|without)|n't) (?:(?:a|an|any|mean|imply|promise|or) )?|\b(?:if|once|when|after|until|whether|unless) )$/i;

export function findPromise(raw: string): { phrase: string; about: string } | null {
  const text = normalize(raw);
  for (const { pattern, about } of PROMISES) {
    for (const match of text.matchAll(pattern)) {
      if (!ALLOWED_BEFORE.test(text.slice(0, match.index))) return { phrase: match[0].trim(), about };
    }
  }
  return null;
}

function checkText(field: string, label: string, text: string, max?: number): Issue[] {
  const issues: Issue[] = [];
  if (!normalize(text).trim()) issues.push({ field, rule: "required", message: `${label} is empty.` });
  const count = charCount(text);
  if (max && count > max) issues.push({ field, rule: "length", message: `${label} is ${count} characters. The limit is ${max}, so cut ${count - max}.` });
  const promise = findPromise(text);
  if (promise) issues.push({ field, rule: "promise", message: `${label} promises ${promise.about}: “${promise.phrase}”. Reword it.` });
  return issues;
}

function checkForm(form: FormContent): Issue[] {
  const issues = [
    ...checkText("title", "Form title", form.title, 80),
    ...checkText("intro", "Intro", form.intro, 240),
    ...checkText("submitLabel", "Button", form.submitLabel, 30),
    ...checkText("thankYou", "Thank-you message", form.thankYou, 240),
    ...form.fields.flatMap((f) => [
      ...checkText(`field:${f.id}`, "Field label", f.label, 200),
      ...(f.choices ?? []).flatMap((c) => checkText(`field:${f.id}`, "Choice", c, 80)),
    ]),
  ];
  if (!form.fields.some((f) => f.type === "email")) {
    issues.push({ field: "fields", rule: "email_field", message: "The form has no email field, so nobody could be sent a confirmation." });
  }
  const consent = form.fields.some((f) => f.purpose === "email_consent" && f.type === "checkbox" && /e-?mail/i.test(f.label));
  if (!consent) {
    issues.push({ field: "fields", rule: "consent", message: "The form has no email-consent checkbox. Add one whose label mentions email." });
  }
  return issues;
}

export const fieldsFor = (asset: Pick<Asset, "type" | "channel">): CopyField[] =>
  asset.type === "ad" ? CHANNELS[asset.channel!].fields : asset.type === "landing_page" ? LANDING_FIELDS : asset.type === "brochure" ? BROCHURE_FIELDS : [];

/** The step 4 checks. The server calls this before every approval and again at launch; the UI only previews it. */
export function checkAsset(asset: Pick<Asset, "type" | "channel" | "content">): Issue[] {
  if (asset.type === "form") return checkForm(asset.content as FormContent);
  const copy = asset.content as Record<string, string>;
  return fieldsFor(asset).flatMap((f) => checkText(f.key, f.label, copy[f.key] ?? "", f.max));
}

export const assetName = (a: Pick<Asset, "type" | "channel">) =>
  a.channel === "organic" ? "Organic social post" : a.channel === "email" ? "Email invitation" : a.type === "ad" ? `${CHANNELS[a.channel!].label} ad` : a.type === "landing_page" ? "Landing page" : a.type === "brochure" ? "Digital brochure" : "Registration form";
