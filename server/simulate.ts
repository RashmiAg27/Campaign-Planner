import { createHash } from "node:crypto";
import { CHANNELS } from "../shared/channels.ts";
import { eventInstant } from "../shared/dates.ts";
import type { Brief, ChannelId, ChannelLive, Launch, Live } from "../shared/types.ts";

/**
 * Invented performance data. Nothing here comes from a real ad platform.
 *
 * Numbers depend only on the launch, the changes made since and the time on the clock, so they
 * keep moving while nobody is watching and are identical after a reload. The whole run up to the
 * event is played back over `runMs`.
 */
export const DEFAULT_RUN_MS = 10 * 60_000;

export interface Adjustment { channel: ChannelId; at: string; budgetChange: number; paused: boolean | null }
interface Input { brief: Brief; launches: Launch[]; adjustments: Adjustment[]; now: Date; runMs: number }

const seeded = (key: string) => createHash("sha256").update(key).digest().readUInt32BE(0) / 2 ** 32;
const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const int = (n: number) => Math.round(n).toLocaleString("en-US");
const FREQUENCY = 1.8; // times the average person sees an ad
const PLACES: [string, number][] = [["Texas", 19], ["New York", 17], ["California", 16], ["Florida", 13], ["Illinois", 10], ["Georgia", 9], ["Ohio", 8], ["Pennsylvania", 8]];
const PLACE_TOTAL = PLACES.reduce((s, [, w]) => s + w, 0);

/** Share of the run completed, from 0 to 1. It speeds up toward the event, with some busy and quiet spells. */
function curve(seed: string) {
  const a = seeded(`${seed}:a`) * 2 * Math.PI;
  const b = seeded(`${seed}:b`) * 2 * Math.PI;
  return (p: number) => Math.min(1, Math.max(0, 0.72 * p + 0.28 * p * p + 0.013 * (Math.sin(6 * Math.PI * p + a) - Math.sin(a)) + 0.0025 * (Math.sin(22 * Math.PI * p + b) - Math.sin(b))));
}

function channelModel(launch: Launch, adjustments: Adjustment[], at: (iso: string) => number) {
  const share = curve(launch.id);
  const planned = launch.budget / Math.max(1, launch.target);
  const actual = planned / (0.78 + 0.5 * seeded(`perf:${launch.id}`));
  const own = adjustments.filter((a) => a.channel === launch.channel).map((a) => ({ ...a, progress: at(a.at) }));
  /** Walk through the changes in order. Money left is always spread over the time left. */
  const read = (progress: number) => {
    let spend = 0, budget = launch.budget, paused = false, from = 0;
    const run = (to: number) => {
      const left = 1 - share(from);
      if (!paused && left > 1e-9) spend += (budget - spend) * ((share(to) - share(from)) / left);
      from = to;
    };
    for (const a of own) {
      if (a.progress > progress) break;
      run(a.progress);
      budget += a.budgetChange;
      if (a.paused !== null) paused = a.paused;
    }
    run(progress);
    return { spend, budget, paused, registrations: spend / actual };
  };
  return { channel: launch.channel, planned, read };
}

export function readLive({ brief, launches, adjustments, now, runMs }: Input): Live {
  const start = Date.parse(launches[0].launchedAt);
  const progressAt = (time: number) => Math.min(1, Math.max(0, (time - start) / runMs));
  const progress = progressAt(now.getTime());
  const totalDays = Math.max(1, Math.ceil((eventInstant(brief).getTime() - start) / 86_400_000));
  const models = launches.map((l) => channelModel(l, adjustments, (iso) => progressAt(Date.parse(iso))));

  const measure = (m: (typeof models)[number], p: number) => {
    const r = m.read(p);
    const spec = CHANNELS[m.channel];
    const clicks = r.registrations / spec.clickToRegistration;
    return { ...r, registrations: Math.floor(r.registrations + 1e-6), clicks: Math.floor(clicks), impressions: Math.floor(clicks / spec.ctr) };
  };
  const channels: ChannelLive[] = models.map((m) => {
    const { registrations, ...r } = measure(m, progress);
    return {
      channel: m.channel, ...r, registrations, plannedCpr: m.planned, projected: Math.floor(m.read(1).registrations + 1e-6),
      cpr: registrations ? r.spend / registrations : null,
    };
  });
  const sum = (key: "budget" | "spend" | "clicks" | "impressions" | "registrations" | "projected") => channels.reduce((s, c) => s + c[key], 0);
  const registrations = sum("registrations");
  const points = 60;
  const series = Array.from({ length: points + 1 }, (_, i) => (i / points) * progress)
    .map((p) => {
      const at = models.map((m) => measure(m, p));
      const total = (key: "registrations" | "spend" | "clicks" | "impressions") => at.reduce((s, c) => s + c[key], 0);
      return { progress: p, registrations: total("registrations"), spend: Math.round(total("spend") * 100) / 100, clicks: total("clicks"), reach: Math.floor(total("impressions") / FREQUENCY), channels: at.map((c) => c.registrations) };
    });

  const placeFor = (n: number) => {
    let pick = seeded(`${launches[0].id}:place:${n}`) * PLACE_TOTAL;
    return PLACES.find(([, w]) => (pick -= w) < 0)?.[0] ?? PLACES[0][0];
  };
  const channelFor = (n: number) => {
    let pick = seeded(`${launches[0].id}:from:${n}`) * registrations;
    return (channels.find((c) => (pick -= c.registrations) < 0) ?? channels[0]).channel;
  };
  // Split the total by each place's weight, giving leftover whole people to the largest places first.
  const places = PLACES.map(([name, w]) => ({ name, registrations: Math.floor((registrations * w) / PLACE_TOTAL) }));
  for (let left = registrations - places.reduce((s, p) => s + p.registrations, 0), i = 0; left > 0; left--, i++) places[i % places.length].registrations++;

  const live: Live = {
    at: now.toISOString(), progress, ended: progress >= 1, day: Math.min(totalDays, Math.floor(progress * totalDays) + 1), totalDays,
    impressions: sum("impressions"), reach: Math.floor(sum("impressions") / FREQUENCY), clicks: sum("clicks"),
    started: Math.min(sum("clicks"), Math.floor(registrations * 1.6)), registrations, spend: sum("spend"), budget: sum("budget"),
    goal: brief.goal, projected: sum("projected"), channels, series, places,
    latest: Array.from({ length: Math.min(5, registrations) }, (_, i) => ({ id: registrations - i, place: placeFor(registrations - i), channel: channelFor(registrations - i) })),
    insight: "", suggestion: null,
  };
  return { ...live, ...analyse(live) };
}

/** How a channel's cost compares with plan: 1 is on plan, 1.2 costs 20% more. */
export const costRatio = (c: ChannelLive) => (c.cpr ? c.cpr / c.plannedCpr : 1);
/** Registrations a channel needs before its cost says anything. */
export const ENOUGH = 5;
/** Best first. Channels with too few registrations to judge are left out. */
export const ranked = (live: Live) => live.channels.filter((c) => c.registrations >= ENOUGH).sort((a, b) => costRatio(a) - costRatio(b));

function analyse(live: Live): Pick<Live, "insight" | "suggestion"> {
  const gap = live.projected - live.goal;
  const versus = gap === 0 ? "right on the goal" : `${int(Math.abs(gap))} ${gap > 0 ? "over" : "under"} the goal`;
  if (live.ended) return { insight: `Finished with ${int(live.registrations)} registrations, ${versus}.`, suggestion: null };
  if (live.registrations < 3) return { insight: "Your campaigns are live. The first registrations are on their way.", suggestion: null };
  if (live.progress < 0.03) return { insight: "It's too early to say where this will finish.", suggestion: null };
  const order = ranked(live).filter((c) => !c.paused);
  const best = order[0];
  const worst = order.at(-1);
  let suggestion: Live["suggestion"] = null;
  if (best && worst && best !== worst && costRatio(worst) > 1.08 && costRatio(best) < 1) {
    const raw = (worst.budget - worst.spend) * 0.4;
    const step = raw >= 5000 ? 500 : raw >= 500 ? 50 : 10;
    const amount = Math.floor(raw / step) * step;
    if (amount > 0) suggestion = { from: worst.channel, to: best.channel, amount };
  }
  const lead = `On pace for ${int(live.projected)} registrations, ${versus}.`;
  return {
    insight: suggestion ? `${lead} ${CHANNELS[suggestion.from].label} costs ${Math.round((costRatio(worst!) - 1) * 100)}% more than planned per registration, while ${CHANNELS[suggestion.to].label} is doing better than planned.` : lead,
    suggestion,
  };
}

export const describeChannel = (c: ChannelLive) => {
  const pct = Math.round((costRatio(c) - 1) * 100);
  return `${CHANNELS[c.channel].label}: ${int(c.registrations)} registrations${c.cpr ? ` at ${usd(c.cpr)} each, ${pct === 0 ? "on plan" : `${Math.abs(pct)}% ${pct < 0 ? "below" : "above"} plan`}` : ""}${c.paused ? " (paused)" : ""}`;
};
