import { assetName, checkAsset } from "../shared/checks.ts";
import { APPROACHES, CHANNEL_IDS, CHANNELS, THEMES } from "../shared/channels.ts";
import { longDate } from "../shared/dates.ts";
import { allocate, totals } from "../shared/planning.ts";
import type { ApproachId, Asset, Brief, ChannelId, ChatAction, ChatMessage, ThemeId, User } from "../shared/types.ts";
import type { Db } from "./db.ts";
import { HttpError, launchProblems, planProblems, type Planner, type PlanView } from "./planner.ts";
import { briefSchema } from "./schemas.ts";

const usd = (n: number) => `$${n.toLocaleString("en-US")}`;
const int = (n: number) => n.toLocaleString("en-US");
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const amount = (digits: string, unit?: string) => Math.round(Number(digits.replace(/,/g, "")) * (/^m/i.test(unit ?? "") ? 1e6 : /^k/i.test(unit ?? "") ? 1e3 : 1));
const MONEY = /\$\s?(\d[\d,]*(?:\.\d+)?)\s?(k|m|million)?\b/i;

const CHANNEL_WORDS: [ChannelId, RegExp][] = [
  ["google_search", /\bgoogle\b|\bsearch\b/i], ["linkedin", /\blinked ?in\b/i], ["retargeting", /\bretarget/i],
  ["organic", /\borganic\b/i], ["email", /\be-?mail\b/i], ["meta", /\bmeta\b|\bfacebook\b|\binstagram\b/i],
];
const APPROACH_WORDS: [ApproachId, RegExp][] = [["low_cost", /\b(low(est)?|cheap(est)?) ?-?(cost)?\b/i], ["reach", /\b(paid )?reach\b/i], ["balanced", /\bbalanced\b/i]];
const THEME_WORDS: [ThemeId, RegExp][] = [["stories", /\bstor(y|ies)\b/i], ["affordability", /\bafford|\bcost of college|\bscholarship/i], ["belonging", /\bbelong|\bcommunity\b/i], ["careers", /\bcareers?\b/i]];
const find = <T,>(words: [T, RegExp][], text: string) => words.find(([, re]) => re.test(text))?.[0];

export interface ParsedBrief { brief: Brief; assumed: string[] }

/** Reads a brief out of a sentence like "Plan a webinar for the Online MBA on Jan 14 with $4,000". */
export function parseBrief(text: string, now: Date): ParsedBrief | { missing: string } {
  const assumed: string[] = [];
  let date = text.match(/\b(\d{4}-\d{2}-\d{2})\b/)?.[1];
  const named = text.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?\b/i);
  if (!date && named) {
    const month = MONTHS.indexOf(named[1].toLowerCase());
    const on = (year: number) => `${year}-${String(month + 1).padStart(2, "0")}-${named[2].padStart(2, "0")}`;
    const year = named[3] ? Number(named[3]) : now.getFullYear();
    date = on(year);
    if (!named[3] && date <= now.toISOString().slice(0, 10)) date = on(year + 1);
  }
  if (!date) return { missing: "What date is the event? For example, “on Jan 14”." };
  const money = text.match(MONEY);
  if (!money) return { missing: "What budget can I plan with? For example, “with $4,000”." };
  const budget = amount(money[1], money[2]);

  const eventType = /\bwebinar\b/i.test(text) ? "Webinar" : /\bcounsel/i.test(text) ? "Counseling session" : /\btour\b/i.test(text) ? "Campus tour" : /\bopen (day|house)\b/i.test(text) ? "Open day" : "Webinar";
  const programMatch = text.match(/\bfor (?:the |our )?(.+?)(?= on\b| with\b| at\b| by\b| to\b|[,.]|$)/i)?.[1]?.trim();
  let program = programMatch && !/^\$|^\d/.test(programMatch) ? programMatch.slice(0, 80) : "";
  if (!program) { program = "Undergraduate Admissions"; assumed.push("undergraduate admissions as the program"); }

  const clockMatch = text.match(/\b(?:at )?(\d{1,2})(?::(\d{2}))? ?(am|pm)\b/i);
  let time = "18:00";
  if (clockMatch) time = `${String((Number(clockMatch[1]) % 12) + (/pm/i.test(clockMatch[3]) ? 12 : 0)).padStart(2, "0")}:${clockMatch[2] ?? "00"}`;
  else assumed.push("6 PM Eastern");

  const goalMatch = text.match(/\b(\d[\d,]*)\s?(k)? (?:registrations|registrants|sign-?ups|students|attendees|people)\b/i);
  // With no goal given, use what the balanced mix can buy rather than a number the plan can't reach.
  const affordable = totals(Object.values(allocate({ goal: 1_000_000, budget, program, channels: CHANNEL_IDS }, "balanced"))).registrations;
  const goal = goalMatch ? amount(goalMatch[1], goalMatch[2]) : Math.max(1, affordable >= 20 ? Math.floor(affordable / 5) * 5 : affordable);
  if (!goalMatch) assumed.push(`a goal of ${int(goal)} registrations, about what ${usd(budget)} can buy`);

  const grad = /\b(mba|ms|ma|master'?s?|phd|graduate)\b/i.test(program) && !/undergraduate/i.test(program);
  const brief = {
    eventType, program, date, time, timezone: "America/New_York", goal, budget, channels: CHANNEL_IDS,
    title: `${program} ${eventType}`.slice(0, 80),
    audience: grad ? "Working professionals considering graduate study" : "High school juniors and seniors exploring college",
  };
  assumed.push(`“${brief.audience.toLowerCase()}” as the audience`);
  const parsed = briefSchema.safeParse(brief);
  if (!parsed.success) return { missing: `I couldn't use that brief: ${parsed.error.issues[0].message}` };
  return { brief: parsed.data, assumed };
}

const HELP = "Try “Plan a webinar for the Online MBA on Jan 14 with $4,000”. Once there's a plan you can say “use lowest cost”, “set Meta to $1,500”, “approve the plan”, “regenerate email”, “approve the drafts” or “launch”.";

/**
 * The chat panel runs the same flow through the same Planner. It can plan and draft on its own,
 * but for an approval or a launch it only returns an action. The person's click on the confirm
 * button then calls the normal endpoint, so the gates and checks are identical.
 */
export class Chat {
  private db: Db;
  private planner: Planner;
  private now: () => Date;
  constructor(db: Db, planner: Planner, now: () => Date = () => new Date()) {
    this.db = db;
    this.planner = planner;
    this.now = now;
  }

  history(user: User): ChatMessage[] {
    return (this.db.prepare("SELECT * FROM (SELECT * FROM chat_messages WHERE user_id = ? ORDER BY id DESC LIMIT 60) ORDER BY id").all(user.id) as Record<string, any>[])
      .map((m) => ({ id: m.id, from: m.sender, text: m.text, action: m.action ? JSON.parse(m.action) : null, planId: m.plan_id }));
  }

  private save(user: User, from: "user" | "agent", text: string, planId: string | null, action: ChatAction | null = null) {
    this.db.prepare("INSERT INTO chat_messages (user_id, sender, text, action, plan_id, at) VALUES (?, ?, ?, ?, ?, ?)").run(user.id, from, text, action ? JSON.stringify(action) : null, planId, this.now().toISOString());
  }

  async send(user: User, message: string, planId: string | null): Promise<{ messages: ChatMessage[]; planId: string | null }> {
    this.save(user, "user", message, planId);
    let reply: { text: string; planId: string | null; action?: ChatAction };
    try {
      reply = await this.respond(user, message, planId);
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      reply = { text: error.message, planId };
    }
    this.save(user, "agent", reply.text, reply.planId, reply.action ?? null);
    return { messages: this.history(user), planId: reply.planId };
  }

  private async respond(user: User, text: string, planId: string | null): Promise<{ text: string; planId: string | null; action?: ChatAction }> {
    const approving = /\b(approve|sign off)\b/i.test(text);
    if (!approving && /^\s*(please |can you |could you )?(plan|create|set up|organi[sz]e|run)\b/i.test(text) && /\b(webinar|session|open (day|house)|tour|event|campaign)\b/i.test(text)) {
      const parsed = parseBrief(text, this.now());
      if ("missing" in parsed) return { text: parsed.missing, planId };
      const plan = await this.planner.create(user, parsed.brief);
      return { text: `I planned ${plan.brief.title} for ${longDate(plan.brief.date)}. I assumed ${listOf(parsed.assumed)}. You can change any of that in the brief.\n\n${this.summary(plan)}`, planId: plan.id, action: this.planAction(plan) };
    }
    if (!planId) return { text: HELP, planId };
    let plan = this.planner.get(planId);

    if (/\b(launch|go live)\b/i.test(text)) {
      const problems = plan.status === "launched" ? ["This plan has already launched."] : launchProblems(plan);
      if (problems.length) return { text: problems[0], planId };
      const sum = totals(plan.options);
      return { text: `Everything is approved. Launching puts ${sum.count} campaigns live with ${usd(sum.budget)}. This is a simulation, so nothing is really published or spent.`, planId, action: { type: "launch", planId, label: `Launch ${sum.count} campaigns`, fingerprint: plan.fingerprint } };
    }
    if (approving) {
      if (plan.status === "planning") {
        const action = this.planAction(plan);
        return { text: this.summary(plan), planId, action };
      }
      if (plan.status === "launched") return { text: "This plan has launched. There's nothing left to approve.", planId };
      if (!plan.assets.length) return { text: "There are no drafts yet. Say “write the drafts” first.", planId };
      return this.assetApproval(plan, find(CHANNEL_WORDS, text), text);
    }
    if (/\b(write|generate|create|draft)\b.*\bdrafts?\b|\bdrafts?\b.*\b(write|generate)\b/i.test(text) && !plan.assets.length) {
      plan = await this.planner.createDrafts(user, planId);
      return this.assetApproval(plan);
    }
    if (/\b(regenerate|rewrite|redo|try again)\b/i.test(text)) {
      const asset = this.findAsset(plan, text);
      if (!asset) return { text: "Which draft should I rewrite? For example, “regenerate email” or “regenerate the landing page”.", planId };
      plan = await this.planner.regenerateAsset(user, asset.id, asset.version);
      return { text: `I rewrote the ${assetName(asset)}. It needs approval again.`, planId };
    }
    const channel = find(CHANNEL_WORDS, text);
    const money = text.match(MONEY);
    if (channel && (money || /\b(drop|remove|deselect|skip|without|add|include|select)\b/i.test(text))) {
      const option = plan.options.find((o) => o.channel === channel)!;
      const remove = /\b(drop|remove|deselect|skip|without)\b/i.test(text);
      plan = this.planner.updateOption(user, planId, option.id, remove ? { selected: false } : { selected: true, ...(money ? { budget: amount(money[1], money[2]) } : {}) });
      return { text: `${remove ? `I removed ${CHANNELS[channel].label}.` : `${CHANNELS[channel].label} is in the plan${money ? ` at ${usd(amount(money[1], money[2]))}` : ""}.`} ${this.summary(plan)}`, planId, action: this.planAction(plan) };
    }
    const approach = find(APPROACH_WORDS, text);
    if (approach) {
      plan = this.planner.updatePlan(user, planId, { approach });
      return { text: `Switched to ${APPROACHES[approach].label.toLowerCase()}. ${this.summary(plan)}`, planId, action: this.planAction(plan) };
    }
    const theme = find(THEME_WORDS, text);
    if (theme) {
      plan = this.planner.updatePlan(user, planId, { theme });
      return { text: `The copy will lead with ${THEMES[theme].label.toLowerCase()}.`, planId, action: this.planAction(plan) };
    }
    if (/\b(status|where are we|what'?s next|how('s| is) it going|results?)\b/i.test(text)) {
      if (plan.status === "launched") return { text: `Day ${plan.results!.day} of ${plan.results!.totalDays}, with ${int(plan.results!.registrations)} simulated registrations. ${plan.results!.insights[0]}`, planId };
      if (plan.status === "approved") return plan.assets.length ? this.assetApproval(plan) : { text: "The plan is approved. Say “write the drafts” to continue.", planId };
      return { text: this.summary(plan), planId, action: this.planAction(plan) };
    }
    return { text: HELP, planId };
  }

  private findAsset(plan: PlanView, text: string): Asset | undefined {
    if (/\blanding\b/i.test(text)) return plan.assets.find((a) => a.type === "landing_page");
    if (/\bform\b/i.test(text)) return plan.assets.find((a) => a.type === "form");
    const channel = find(CHANNEL_WORDS, text);
    return channel ? plan.assets.find((a) => a.channel === channel) : undefined;
  }

  private summary(plan: PlanView) {
    const sum = totals(plan.options);
    const problems = planProblems(plan);
    const gap = sum.registrations - plan.brief.goal;
    return `${sum.count} campaigns, ${usd(sum.budget)} of ${usd(plan.brief.budget)}, about ${int(sum.registrations)} registrations (${gap >= 0 ? `${int(gap)} over` : `${int(-gap)} short of`} the goal of ${int(plan.brief.goal)}).${problems.length ? ` ${problems[0]}` : ""}`;
  }

  private planAction(plan: PlanView): ChatAction | undefined {
    if (plan.status !== "planning" || planProblems(plan).length) return undefined;
    return { type: "approve_plan", planId: plan.id, label: "Approve plan and write drafts", fingerprint: plan.fingerprint };
  }

  private assetApproval(plan: PlanView, channel?: ChannelId, text = "") {
    const one = this.findAsset(plan, text) ?? (channel ? plan.assets.find((a) => a.channel === channel) : undefined);
    const waiting = (one ? [one] : plan.assets).filter((a) => a.status === "draft");
    if (!waiting.length) return { text: one ? `The ${assetName(one)} is already approved.` : "Every draft is approved. Say “launch” when you're ready.", planId: plan.id };
    const clean = waiting.filter((a) => !checkAsset(a).length);
    const blocked = waiting.filter((a) => checkAsset(a).length);
    const blockedText = blocked.length ? ` Blocked: ${blocked.map((a) => `${assetName(a)} (${checkAsset(a)[0].message})`).join(" ")}` : "";
    if (!clean.length) return { text: blockedText.trim(), planId: plan.id };
    return {
      text: `${clean.length === 1 ? "1 draft passes" : `${clean.length} drafts pass`} every check: ${clean.map(assetName).join(", ")}. Read them in the Drafts step before you approve.${blockedText}`,
      planId: plan.id,
      action: { type: "approve_assets" as const, planId: plan.id, label: clean.length === 1 ? `Approve ${assetName(clean[0])}` : `Approve ${clean.length} drafts`, assets: clean.map((a) => ({ id: a.id, version: a.version })), fingerprint: plan.fingerprint },
    };
  }
}

const listOf = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
