import { CHANNEL_IDS, EVENT_TYPES, PROGRAMS, isGraduate } from "../../shared/channels.ts";
import type { Brief, BriefField, ChannelId } from "../../shared/types.ts";

const MONTH = "jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec";
export const toAmount = (digits: string, unit?: string) => Math.round(Number(digits.replace(/,/g, "")) * (/^m/i.test(unit ?? "") ? 1e6 : /^k/i.test(unit ?? "") ? 1e3 : 1));
export const MONEY = /\$\s?(\d[\d,]*(?:\.\d+)?)\s?(k|m|million)?\b/i;

export const CHANNEL_WORDS: [ChannelId, RegExp][] = [
  ["google_search", /\bgoogle\b|\bsearch\b/i], ["linkedin", /\blinked ?in\b/i], ["retargeting", /\bretarget/i],
  ["organic", /\borganic\b/i], ["email", /\be-?mails?\b/i], ["meta", /\bmeta\b|\bfacebook\b|\binstagram\b/i],
];
const EVENT_WORDS: [string, RegExp][] = [[EVENT_TYPES[0], /\bwebinar\b/i], [EVENT_TYPES[1], /\bcounsel+ing\b/i], [EVENT_TYPES[2], /\bopen (day|house)\b/i], [EVENT_TYPES[3], /\btour\b/i]];
const PROGRAM_WORDS: [string, RegExp][] = [...PROGRAMS.map((p): [string, RegExp] => [p, new RegExp(`\\b${p}\\b`, "i")]),
  [PROGRAMS[1], /\bcomputer science\b/i], [PROGRAMS[2], /\bnursing\b/i], [PROGRAMS[3], /\bpsychology\b/i], [PROGRAMS[4], /\bmba\b/i], [PROGRAMS[5], /\bdata science\b/i], [PROGRAMS[0], /\bunder ?grad/i]];
export const find = <T,>(words: [T, RegExp][], text: string) => words.find(([, re]) => re.test(text))?.[0];

function readDate(text: string, now: Date) {
  const iso = text.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  if (iso) return iso;
  const a = text.match(new RegExp(`\\b(${MONTH})[a-z]*\\.? (\\d{1,2})(?:st|nd|rd|th)?\\b(?:,? (\\d{4})\\b)?`, "i"));
  const b = text.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${MONTH})[a-z]*\\.?(?:,? (\\d{4})\\b)?`, "i"));
  const c = text.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/);
  const index = (m: string) => MONTH.split("|").indexOf(m.toLowerCase()) + 1;
  const [month, day, year] = a ? [index(a[1]), a[2], a[3]] : b ? [index(b[2]), b[1], b[3]] : c ? [Number(c[1]), c[2], c[3]] : [];
  if (!month || !day) return undefined;
  const on = (y: number) => `${y}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}`;
  if (year) return on(Number(year));
  const thisYear = on(now.getFullYear());
  return thisYear > now.toISOString().slice(0, 10) ? thisYear : on(now.getFullYear() + 1);
}

/** Picks out whatever a sentence says about the event. `asking` lets a bare answer count: "5000" means the goal when that was the question. */
export function readBrief(text: string, now: Date, asking?: BriefField): Partial<Brief> {
  const found: Partial<Brief> = {};
  const isQuestion = /\?\s*$/.test(text);
  const eventType = find(EVENT_WORDS, text);
  const program = find(PROGRAM_WORDS, text);
  const date = readDate(text, now);
  if (eventType) found.eventType = eventType;
  if (program) found.program = program;
  if (date) found.date = date;
  const time = text.match(/\b(\d{1,2})(?::(\d{2}))? ?(am|pm)\b/i);
  if (time) found.time = `${String((Number(time[1]) % 12) + (/pm/i.test(time[3]) ? 12 : 0)).padStart(2, "0")}:${time[2] ?? "00"}`;

  const money = text.match(MONEY) ?? text.match(/\bbudget (?:of |is |to )?(\d[\d,]*(?:\.\d+)?)\s?(k|m|million)?\b/i);
  if (money) found.budget = toAmount(money[1], money[2]);
  const goal = text.replace(/\$\s?[\d,.]+\s?(k|m|million)?/gi, " ").match(/\b(\d[\d,]*(?:\.\d+)?)\s?(k)? (?:registrations|registrants|sign-?ups|attendees|students|people)\b/i) ?? text.match(/\bgoal (?:of |is |to )?(\d[\d,]*)\s?(k)?\b/i);
  if (goal) found.goal = toAmount(goal[1], goal[2]);
  const audience = text.match(/\b(?:for|target(?:ing)?|aimed at|reach(?:ing)?) ((?:[a-z'-]+ ){0,4}(?:juniors|seniors|parents|professionals|families|transfer students|veterans|counselors)(?: and (?:[a-z'-]+ ){0,2}(?:juniors|seniors|parents|professionals|families|students))?)\b/i);
  if (audience) found.audience = audience[1].charAt(0).toUpperCase() + audience[1].slice(1);

  if (asking && !isQuestion && !Object.keys(found).length) {
    const plain = text.trim().replace(/[.!]$/, "");
    const number = plain.match(/^(?:about |around |up to |roughly )?(\d[\d,]*(?:\.\d+)?)\s?(k|m|million)?$/i);
    if ((asking === "goal" || asking === "budget") && number) found[asking] = toAmount(number[1], number[2]);
    if (asking === "eventType" && plain.length <= 40) found.eventType = plain.replace(/^(a|an|the) /i, "").replace(/^./, (c) => c.toUpperCase());
    if (asking === "program" && plain.length <= 80) found.program = plain.replace(/^(for )?(the |our )?/i, "");
    if (asking === "audience" && plain.length <= 200) found.audience = plain;
  }
  if (asking === "channels" && !isQuestion) {
    const named = CHANNEL_WORDS.filter(([, re]) => re.test(text)).map(([c]) => c);
    if (named.length) found.channels = /\b(not|no|except|without)\b/i.test(text) ? CHANNEL_IDS.filter((c) => !named.includes(c)) : named;
    else if (/\b(all|everything|any|every)\b/i.test(text)) found.channels = [...CHANNEL_IDS];
  }
  return found;
}

const ORDER: BriefField[] = ["eventType", "program", "date", "audience", "goal", "budget", "channels"];
export const nextField = (draft: Partial<Brief>) => ORDER.find((f) => draft[f] === undefined);

/** Fills in the small things nobody should have to be asked. They stay editable. */
export function withDefaults(draft: Partial<Brief>): Partial<Brief> {
  const { eventType, program } = draft;
  if (!eventType || !program) return draft;
  return {
    title: [...`${program.replace(/ Admissions$/, "")} ${eventType.toLowerCase()}`].slice(0, 80).join(""),
    time: /webinar/i.test(eventType) || isGraduate(program) ? "18:00" : "11:00", timezone: "America/New_York", ...draft,
  };
}
