import { createHash } from "node:crypto";
import { CHANNELS } from "../shared/channels.ts";
import { eventInstant } from "../shared/dates.ts";
import type { Brief, ChannelResult, DayPoint, Launch, Results } from "../shared/types.ts";

/** A stable pseudo-random number in [0, 1), so the same campaign always tells the same story. */
const seeded = (key: string) => createHash("sha256").update(key).digest().readUInt32BE(0) / 2 ** 32;
const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const int = (n: number) => n.toLocaleString("en-US");

export function campaignDays(brief: Brief, launchedAt: string) {
  const days = Math.ceil((eventInstant(brief).getTime() - Date.parse(launchedAt)) / 86_400_000);
  return Math.min(90, Math.max(1, days));
}

/** Invented performance data. Nothing here comes from a real ad platform. */
export function simulate(brief: Brief, launches: Launch[], day: number): Results {
  const totalDays = campaignDays(brief, launches[0].launchedAt);
  const now = Math.min(day, totalDays);
  // Interest starts slowly and climbs as the event gets close.
  const weights = Array.from({ length: totalDays }, (_, d) => 0.6 + 0.9 * ((d + 1) / totalDays) ** 2 + 0.35 * seeded(`${launches[0].id}:${d}`));
  const weightSum = weights.reduce((a, b) => a + b, 0);
  const progress = [0];
  for (const w of weights) progress.push(Math.min(1, progress.at(-1)! + w / weightSum));
  progress[totalDays] = 1;

  const perf = launches.map((l) => ({ ...l, final: Math.round(l.target * (0.78 + 0.5 * seeded(`perf:${l.id}`))) }));
  const at = (d: number) => perf.map((l) => ({ registrations: Math.round(l.final * progress[d]), spend: Math.round(l.budget * progress[d]) }));

  const daily: DayPoint[] = Array.from({ length: now + 1 }, (_, d) => {
    const rows = at(d);
    return { day: d, registrations: rows.reduce((s, r) => s + r.registrations, 0), spend: rows.reduce((s, r) => s + r.spend, 0) };
  });
  const channels: ChannelResult[] = at(now).map((r, i) => {
    const l = perf[i];
    const spec = CHANNELS[l.channel];
    const clicks = Math.round(r.registrations / spec.clickToRegistration);
    return {
      channel: l.channel, budget: l.budget, target: l.target, ...r, clicks,
      impressions: Math.round(clicks / spec.ctr), cpr: r.registrations ? r.spend / r.registrations : null,
    };
  });
  const last = daily.at(-1)!;
  return {
    day: now, totalDays, registrations: last.registrations, spend: last.spend, channels, daily,
    insights: analyse(brief, channels, last, progress[now], now === totalDays),
  };
}

function analyse(brief: Brief, channels: ChannelResult[], now: DayPoint, progress: number, done: boolean): string[] {
  if (progress === 0) return ["Campaigns are live. Move the simulated clock forward to see results come in."];
  const out: string[] = [];
  const projected = Math.round(now.registrations / progress);
  const gap = projected - brief.goal;
  if (done) out.push(gap >= 0 ? `The campaign finished ${int(gap)} registrations over its goal.` : `The campaign finished ${int(-gap)} registrations short of its goal.`);
  else out.push(`At this pace you finish with about ${int(projected)} registrations, ${int(Math.abs(gap))} ${gap >= 0 ? "over" : "under"} the goal of ${int(brief.goal)}.`);

  const ratio = (c: ChannelResult) => c.cpr! / (c.budget / c.target);
  const versusPlan = (c: ChannelResult) => {
    const pct = Math.round((ratio(c) - 1) * 100);
    return pct === 0 ? "on plan" : `${Math.abs(pct)}% ${pct < 0 ? "below" : "above"} the planned cost`;
  };
  const ranked = channels.filter((c) => c.cpr && c.target > 0).sort((a, b) => ratio(a) - ratio(b));
  if (ranked.length > 1) {
    const best = ranked[0];
    const worst = ranked.at(-1)!;
    out.push(`${CHANNELS[best.channel].label} is doing best: ${usd(best.cpr!)} per registration, ${versusPlan(best)}.`);
    const shift = !done && ratio(worst) > 1.05 ? ` Consider moving some of its remaining ${usd(worst.budget - worst.spend)} to ${CHANNELS[best.channel].label}.` : "";
    out.push(`${CHANNELS[worst.channel].label} is furthest behind: ${usd(worst.cpr!)} per registration, ${versusPlan(worst)}.${shift}`);
  }
  return out;
}
