import { APPROACHES, CHANNELS, CHANNEL_IDS, isGraduate } from "./channels.ts";
import type { ApproachId, Brief, CampaignOption, ChannelId } from "./types.ts";

export const estimate = (budget: number, cpr: number) => (cpr > 0 ? Math.floor(budget / cpr) : 0);

export function totals(options: Pick<CampaignOption, "budget" | "cpr" | "selected">[]) {
  const chosen = options.filter((o) => o.selected);
  return {
    count: chosen.length,
    budget: chosen.reduce((sum, o) => sum + o.budget, 0),
    registrations: chosen.reduce((sum, o) => sum + estimate(o.budget, o.cpr), 0),
  };
}

/** Aim 10% past the goal as a contingency: some campaigns underperform. */
const CONTINGENCY = 1.1;

export type Allocation = Record<ChannelId, { budget: number; cpr: number; selected: boolean }>;

/**
 * Split the goal across channels by the approach's shares, price each share at that
 * channel's cost per registration, then scale down if it doesn't fit the budget.
 * It deliberately leaves unspent any budget the goal doesn't need.
 */
export function allocate(
  brief: Pick<Brief, "goal" | "budget" | "program" | "channels">,
  approach: ApproachId,
  cprs: Partial<Record<ChannelId, number>> = {},
): Allocation {
  const grad = isGraduate(brief.program);
  const weight = (c: ChannelId) => {
    if (!brief.channels.includes(c)) return 0;
    return APPROACHES[approach].shares[c] * (grad ? (c === "linkedin" ? 2.5 : c === "meta" ? 0.6 : 1) : 1);
  };
  const cpr = (c: ChannelId) => cprs[c] ?? CHANNELS[c].cpr;
  const weightSum = CHANNEL_IDS.reduce((s, c) => s + weight(c), 0);
  const need = (c: ChannelId) => (weightSum ? (weight(c) / weightSum) * brief.goal * CONTINGENCY * cpr(c) : 0);
  const total = CHANNEL_IDS.reduce((s, c) => s + need(c), 0);
  const scale = total > brief.budget ? brief.budget / total : 1;
  const step = brief.budget >= 50_000 ? 100 : brief.budget >= 1_000 ? 10 : 1;
  return Object.fromEntries(CHANNEL_IDS.map((c) => {
    const budget = Math.floor((need(c) * scale) / step) * step;
    return [c, { budget, cpr: cpr(c), selected: budget > 0 }];
  })) as Allocation;
}
