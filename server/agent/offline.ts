import { assetName } from "../../shared/checks.ts";
import { CHANNELS, DESIGN_IDS, DESIGNS, ITEM_KINDS } from "../../shared/channels.ts";
import { clock, longDate } from "../../shared/dates.ts";
import type { BriefField, ItemKind, Live, Plan } from "../../shared/types.ts";
import { describeChannel, ranked } from "../simulate.ts";
import { CHANNEL_WORDS, find, MONEY, readBrief, toAmount } from "./brief.ts";
import type { Toolbox } from "./tools.ts";

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const int = (n: number) => Math.round(n).toLocaleString("en-US");
const KIND_WORDS: [ItemKind, RegExp][] = [["webinar", /\bwebinar\b/i], ["brochure", /\bbrochure\b/i], ["tour", /\btour\b/i], ["class", /\b(taster|class)\b/i], ["session", /\bsession\b|one.to.one/i], ["event", /\b(event|fair)\b/i]];
/** Channels in the order they are mentioned. */
const channelsIn = (text: string) => CHANNEL_WORDS.map(([c, re]) => ({ c, at: text.search(re) })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at).map((x) => x.c);
const after = (text: string, re: RegExp) => text.match(re)?.[1]?.trim().replace(/^["“]|["”.]$/g, "");

const ADVICE: Record<BriefField, string> = {
  eventType: "Webinars are the easiest to fill. Open days take more planning, but show more of the campus. Pick one, or write your own.",
  program: "Choose the program this event is about. For a general undergraduate event, pick Undergraduate Admissions.",
  date: "Three to ten weeks from now usually gives a campaign time to work. Pick a date, or type one like “March 6”.",
  audience: "Name the people you most want in the room. One clear group works better than everyone.",
  goal: "Count registrations rather than attendance, because some people won't turn up. Pick a number, or type your own.",
  budget: "This is the most you'd spend. I'll leave anything the goal doesn't need unspent.",
  channels: "Leave them all on unless there's one you don't have. I'll only use what suits the goal.",
};

/** Questions about the campaign itself. They are answered before anything is read as a change. */
function aboutPlan(text: string, { concept, brief }: Plan): string | null {
  if (!concept || !/^\s*(what|who|which|when|where|how|is|are|does|do|tell me)\b/i.test(text)) return null;
  if (/\boffers?\b/i.test(text)) return `The offer: ${concept.offer}.`;
  if (/\beligib|\bwho can\b|\bwho is it for\b/i.test(text)) return `Who can take part: ${concept.eligibility}.`;
  if (/\binclud|\bwhat('s| is) in\b|\bpart of\b/i.test(text)) return `“${concept.name}” includes ${concept.items.map((i) => `${i.title} (${ITEM_KINDS[i.kind].toLowerCase()})`).join(", ")}.`;
  if (/^\s*when\b|\bdate\b/i.test(text)) return `${brief.title} is on ${longDate(brief.date)} at ${clock(brief)}.`;
  return null;
}

/**
 * The assistant without an AI key. It understands a fixed set of requests and uses the same tools,
 * so every gate is identical. It returns "" when the next question or card says all there is to say.
 */
export async function offlineReply(text: string, box: Toolbox, asking: BriefField | undefined, now: Date): Promise<string> {
  const { plan } = box;
  const run = async (tool: string, input: object) => (await box.run(tool, input)).message;
  const quietly = async (tool: string, input: object) => { const r = await box.run(tool, input); return r.ok ? "" : r.message; };
  const approving = /\b(approve|sign off)\b/i.test(text);

  if (!plan) {
    const found = readBrief(text, now, asking);
    if (Object.keys(found).length) return quietly("update_brief", found);
    if (asking) return ADVICE[asking];
    if (/\b(yes|ok|okay|good|great|go|show|suggest|campaigns?|right|continue)\b/i.test(text)) return quietly("suggest_campaigns", {});
    return "Tell me what to change, such as “make the budget $6,000”. Or say “show me campaigns”.";
  }
  const answer = aboutPlan(text, plan);
  if (answer) return answer;
  if (plan.live) return talkResults(text, box, plan.live);
  if (/\b(launch|go live)\b/i.test(text)) return run("ask_to_confirm", { action: "launch" });

  if (plan.status === "planning") {
    if (approving) return run("ask_to_confirm", { action: "approve_campaign" });
    const ordinal = ["first", "second", "third", "fourth"].findIndex((w) => new RegExp(`\\b${w}\\b`, "i").test(text));
    const idea = plan.concepts.find((c) => text.toLowerCase().includes(c.name.toLowerCase())) ?? (plan.concept ? undefined : plan.concepts[ordinal]);
    if (idea && idea.id !== plan.concept?.id) return quietly("choose_campaign", { id: idea.id });

    if (plan.concept) {
      const kind = find(KIND_WORDS, text);
      const channel = channelsIn(text)[0];
      const money = text.match(MONEY);
      const removing = /\b(remove|drop|without|take out|delete|no)\b/i.test(text);
      const adding = /\b(add|include|also|want|plus|use)\b/i.test(text);
      const offer = after(text, /\boffer\b(?: to| is| should be| of|:)? (.+)$/i);
      if (offer) return run("edit_campaign", { offer });
      const eligibility = after(text, /\beligib(?:le|ility)\b(?: to| is| should be|:)? (.+)$/i);
      if (eligibility) return run("edit_campaign", { eligibility });
      if (kind && removing) {
        const item = plan.concept.items.filter((i) => i.kind === kind).at(-1);
        return item ? run("edit_campaign", { remove: [item.id] }) : `There's no ${ITEM_KINDS[kind].toLowerCase()} in this campaign.`;
      }
      if (kind && adding) {
        const about = after(text, /\b(?:about|on|called|for|with) (.+)$/i);
        const title = about ? about.charAt(0).toUpperCase() + about.slice(1) : `${ITEM_KINDS[kind]}: ${plan.brief.program}`;
        return run("edit_campaign", { add: [{ kind, title: title.slice(0, 60), detail: `For ${plan.brief.audience.charAt(0).toLowerCase()}${plan.brief.audience.slice(1)}`.slice(0, 160) }] });
      }
      if (channel && money) return run("set_channel", { channel, budget: toAmount(money[1], money[2]) });
      if (channel && (removing || adding)) return run("set_channel", { channel, selected: !removing });
    }
    const found = readBrief(text, now);
    if (Object.keys(found).length) return run("update_brief", found);
    return plan.concept
      ? "I can add or remove parts of the campaign, change the offer, or change a channel's budget. Try “add a webinar about housing” or “set Meta to $1,500”. Say “approve” when it looks right."
      : `Say the name of the one you like, such as “${plan.concepts[0].name}”. You can change anything in it afterwards.`;
  }

  // Approved: designs and drafts
  if (/\breopen\b|\bstart over\b/i.test(text)) return run("ask_to_confirm", { action: "reopen" });
  const design = DESIGN_IDS.find((d) => new RegExp(`\\b(${d}|${DESIGNS[d].label})\\b`, "i").test(text));
  if (!plan.assets.length) {
    if (design) return quietly("choose_design", { design });
    return /\b(more|other|different|another|new)\b/i.test(text) ? run("more_designs", {}) : `Pick a design by name, such as “${DESIGNS.campus.label}”, or ask for more designs.`;
  }
  const channel = channelsIn(text)[0];
  const target = plan.assets.find((a) => (a.channel ? a.channel === channel : a.type === "landing_page" ? /\blanding\b|\bpage\b/i.test(text) : new RegExp(`\\b${a.type}\\b`, "i").test(text)));
  if (approving) return run("ask_to_confirm", { action: "approve_drafts", ...(target ? { draft_ids: [target.id] } : {}) });
  if (target) return `${await run("rewrite_draft", { id: target.id, instructions: text.slice(0, 500) })} I'm working offline, so this is another template version. I can't follow directions on tone.`;
  if (design) return run("choose_design", { design });
  return `You can say “rewrite the ${assetName(plan.assets[0])} draft”, “approve the drafts” or “launch”. To change exact words, use Edit on the draft.`;
}

async function talkResults(text: string, box: Toolbox, l: Live): Promise<string> {
  const mentioned = channelsIn(text);
  const run = async (input: object) => (await box.run("ask_to_change_live", input)).message;
  if (/\b(resume|restart|unpause)\b/i.test(text) && mentioned[0]) return run({ type: "resume", channel: mentioned[0] });
  if (/\b(pause|stop)\b/i.test(text) && mentioned[0]) return run({ type: "pause", channel: mentioned[0] });
  if (/\b(move|shift|put)\b/i.test(text)) {
    const money = text.match(MONEY);
    if (money && mentioned.length >= 2) {
      const [from, to] = /\bto\b.*\bfrom\b|\binto\b.*\bfrom\b/i.test(text) ? [mentioned[1], mentioned[0]] : mentioned;
      return run({ type: "shift", from, to, amount: toAmount(money[1], money[2]) });
    }
    return l.suggestion ? run({ type: "shift", ...l.suggestion }) : "Tell me how much to move and between which channels, such as “move $500 from LinkedIn to email”.";
  }
  if (mentioned[0]) {
    const c = l.channels.find((x) => x.channel === mentioned[0]);
    return c ? `${describeChannel(c)}. It has spent ${usd(c.spend)} of ${usd(c.budget)}.` : `${CHANNELS[mentioned[0]].label} isn't part of this campaign.`;
  }
  const order = ranked(l);
  if (/\b(where|places?|states?|locations?|regions?)\b/i.test(text)) return l.registrations ? `Most registrations are from ${l.places.slice(0, 3).map((p) => `${p.name} (${int(p.registrations)})`).join(", ")}.` : "There are no registrations yet.";
  if (/\b(worst|weak(est)?|struggling|under ?perform\w*|expensive)\b/i.test(text) && order.length) return `Furthest behind plan is ${describeChannel(order.at(-1)!)}.${l.suggestion ? ` ${await run({ type: "shift", ...l.suggestion })}` : ""}`;
  if (/\b(best|top|strongest|winning|working)\b/i.test(text) && order.length) return `Doing best against plan is ${describeChannel(order[0])}.`;
  if (/\b(improve|should|recommend|suggest|better|fix|optimi[sz]e|advice|do next)\b/i.test(text)) {
    return l.suggestion ? `${l.insight} ${await run({ type: "shift", ...l.suggestion })}` : `${l.insight} ${l.ended ? "" : "Every channel is close to plan, so I'd leave things as they are for now."}`.trim();
  }
  if (/\b(cost|cpr|cpa|per registration)\b/i.test(text)) return l.registrations ? `Each registration has cost ${usd(l.spend / l.registrations)} on average.` : "There are no registrations yet, so there's no cost per registration.";
  if (/\b(spen[dt]|budget|money|left)\b/i.test(text)) return `You've spent ${usd(l.spend)} of ${usd(l.budget)}, so ${usd(l.budget - l.spend)} is left.`;
  if (/\b(reach|seen|impressions|views)\b/i.test(text)) return `About ${int(l.reach)} people have seen the campaign, ${int(l.impressions)} times in all.`;
  if (/\bclicks?\b/i.test(text)) return `${int(l.clicks)} clicks so far, and ${((l.registrations / Math.max(1, l.clicks)) * 100).toFixed(1)}% of them became registrations.`;
  if (/\b(goal|target|pace|track|registrations?|sign.?ups?|how|going|doing|status|update|results?|progress)\b/i.test(text)) return l.ended ? l.insight : `${int(l.registrations)} of ${int(l.goal)} registrations so far. ${l.insight}`;
  return "I can't answer that offline. Ask me about registrations, spend, reach, places or a channel, or tell me to pause a channel or move budget.";
}
