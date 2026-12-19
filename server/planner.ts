import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { assetName, checkAsset } from "../shared/checks.ts";
import { APPROACHES, CHANNEL_IDS, CHANNELS, LANDING_ART, STYLES, THEMES } from "../shared/channels.ts";
import { eventInstant, longDate, shortDate } from "../shared/dates.ts";
import { allocate, estimate, totals } from "../shared/planning.ts";
import type { ApproachId, Asset, AuditEntry, Brief, CampaignOption, ChannelId, CopyContent, Issue, Launch, Plan, PlanSummary, StyleId, ThemeId, User } from "../shared/types.ts";
import { renderArt } from "./creative.ts";
import { transaction, type Db } from "./db.ts";
import { generate } from "./generators/index.ts";
import type { TextGenerator } from "./generators/types.ts";
import { contentSchema } from "./schemas.ts";
import { simulate } from "./simulate.ts";

export class HttpError extends Error {
  status: number;
  issues?: unknown[];
  constructor(status: number, message: string, issues?: unknown[]) {
    super(message);
    this.status = status;
    this.issues = issues;
  }
}

export type PlanView = Plan & { fingerprint: string };
type Row = Record<string, any>;
const usd = (n: number) => `$${n.toLocaleString("en-US")}`;
const STALE = "This changed since you opened it. Check the latest version, then try again.";

/**
 * Every rule that matters lives here, behind both the REST routes and the chat panel.
 * The UI shows the same rules early, but nothing depends on it.
 */
export class Planner {
  private db: Db;
  private generator: TextGenerator;
  private now: () => Date;
  constructor(db: Db, generator: TextGenerator, now: () => Date = () => new Date()) {
    this.db = db;
    this.generator = generator;
    this.now = now;
  }

  // Reading

  list(): PlanSummary[] {
    return (this.db.prepare("SELECT id, status, brief FROM plans ORDER BY created_at DESC, rowid DESC").all() as Row[]).map((r) => {
      const brief = JSON.parse(r.brief) as Brief;
      return { id: r.id, status: r.status, title: brief.title, eventType: brief.eventType, date: brief.date };
    });
  }

  get(id: string): PlanView {
    const p = this.db.prepare(`SELECT p.*, c.name AS creator, a.name AS approver FROM plans p JOIN users c ON c.id = p.created_by LEFT JOIN users a ON a.id = p.approved_by WHERE p.id = ?`).get(id) as Row | undefined;
    if (!p) throw new HttpError(404, "That plan doesn't exist.");
    const options: CampaignOption[] = (this.db.prepare("SELECT * FROM options WHERE plan_id = ? ORDER BY position").all(id) as Row[])
      .map((o) => ({ id: o.id, channel: o.channel, audience: o.audience, reason: o.reason, budget: o.budget, cpr: o.cpr, selected: !!o.selected }));
    const assets: Asset[] = (this.db.prepare("SELECT s.*, u.name AS approver FROM assets s LEFT JOIN users u ON u.id = s.approved_by WHERE plan_id = ? ORDER BY position").all(id) as Row[]).map(toAsset);
    const launches: Launch[] = (this.db.prepare("SELECT * FROM launches WHERE plan_id = ? ORDER BY rowid").all(id) as Row[])
      .map((l) => ({ id: l.id, channel: l.channel, externalId: l.external_id, budget: l.budget, target: l.target, launchedAt: l.launched_at, url: l.url }));
    const brief = JSON.parse(p.brief) as Brief;
    const state = [p.status, p.brief, p.theme, p.style, options, assets.map((a) => [a.id, a.version, a.status])];
    return {
      id, status: p.status, brief, approach: p.approach, theme: p.theme, style: p.style, options, assets, launches,
      results: launches.length ? simulate(brief, launches, p.sim_day) : null,
      createdBy: p.creator, createdAt: p.created_at, approvedBy: p.approver, launchedAt: p.launched_at,
      // Identifies exactly what a person reviewed. Approving or launching anything else is refused.
      fingerprint: createHash("sha256").update(JSON.stringify(state)).digest("hex").slice(0, 24),
    };
  }

  audit(planId?: string): AuditEntry[] {
    const rows = this.db.prepare(`SELECT a.*, json_extract(p.brief, '$.title') AS title FROM audit a LEFT JOIN plans p ON p.id = a.plan_id ${planId ? "WHERE a.plan_id = ?" : ""} ORDER BY a.id DESC LIMIT 500`).all(...(planId ? [planId] : [])) as Row[];
    return rows.map((r) => ({ id: r.id, planId: r.plan_id, planTitle: r.title, at: r.at, userName: r.user_name, role: r.role, action: r.action, target: r.target, detail: r.detail ? JSON.parse(r.detail) : null }));
  }

  log(user: User, action: string, target: string, planId: string | null, detail?: Record<string, unknown>) {
    this.db.prepare("INSERT INTO audit (plan_id, at, user_id, user_name, role, action, target, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(planId, this.now().toISOString(), user.id, user.name, user.role, action, target, detail ? JSON.stringify(detail) : null);
  }

  // Step 1 and 2: brief and recommendations

  private requireFuture(brief: Brief) {
    if (eventInstant(brief) <= this.now()) throw new HttpError(422, "The event date has already passed. Choose a later one.");
  }

  async create(user: User, brief: Brief): Promise<PlanView> {
    this.requireFuture(brief);
    const { value: words } = await generate(this.generator, (g) => g.optionText(brief));
    const id = `plan_${randomUUID().slice(0, 8)}`;
    transaction(this.db, () => {
      this.db.prepare("INSERT INTO plans (id, status, brief, approach, theme, style, created_by, created_at) VALUES (?, 'planning', ?, 'balanced', 'stories', 'campus', ?, ?)")
        .run(id, JSON.stringify(brief), user.id, this.now().toISOString());
      this.insertOptions(id, brief, words);
      this.log(user, "Created plan", brief.title, id, { goal: brief.goal, budget: brief.budget });
    });
    return this.get(id);
  }

  private insertOptions(planId: string, brief: Brief, words: Record<ChannelId, { audience: string; reason: string }>) {
    const amounts = allocate(brief, "balanced");
    const insert = this.db.prepare("INSERT INTO options (id, plan_id, channel, audience, reason, budget, cpr, selected, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
    CHANNEL_IDS.forEach((c, i) => insert.run(`opt_${randomUUID().slice(0, 8)}`, planId, c, words[c].audience, words[c].reason, amounts[c].budget, amounts[c].cpr, amounts[c].selected ? 1 : 0, i));
  }

  async updateBrief(user: User, id: string, brief: Brief): Promise<PlanView> {
    this.requirePlanning(this.get(id));
    this.requireFuture(brief);
    const { value: words } = await generate(this.generator, (g) => g.optionText(brief));
    transaction(this.db, () => {
      const before = this.requirePlanning(this.get(id)).brief;
      this.db.prepare("UPDATE plans SET brief = ?, approach = 'balanced' WHERE id = ?").run(JSON.stringify(brief), id);
      this.db.prepare("DELETE FROM options WHERE plan_id = ?").run(id);
      this.insertOptions(id, brief, words);
      this.log(user, "Edited brief", brief.title, id, { changes: diff({ ...before }, { ...brief }) });
    });
    return this.get(id);
  }

  private requirePlanning(plan: PlanView) {
    if (plan.status === "launched") throw new HttpError(409, "This plan has launched, so it can't change.");
    if (plan.status !== "planning") throw new HttpError(409, "This plan is approved. Reopen it to make changes.");
    return plan;
  }

  updatePlan(user: User, id: string, patch: { approach?: ApproachId; theme?: ThemeId; style?: StyleId }): PlanView {
    transaction(this.db, () => {
      const plan = this.requirePlanning(this.get(id));
      if (patch.approach) {
        const amounts = allocate(plan.brief, patch.approach, Object.fromEntries(plan.options.map((o) => [o.channel, o.cpr])));
        for (const o of plan.options) this.db.prepare("UPDATE options SET budget = ?, selected = ? WHERE id = ?").run(amounts[o.channel].budget, amounts[o.channel].selected ? 1 : 0, o.id);
        this.db.prepare("UPDATE plans SET approach = ? WHERE id = ?").run(patch.approach, id);
        this.log(user, "Chose approach", APPROACHES[patch.approach].label, id);
      }
      if (patch.theme && patch.theme !== plan.theme) {
        this.db.prepare("UPDATE plans SET theme = ? WHERE id = ?").run(patch.theme, id);
        this.log(user, "Chose message", THEMES[patch.theme].label, id);
      }
      if (patch.style && patch.style !== plan.style) {
        this.db.prepare("UPDATE plans SET style = ? WHERE id = ?").run(patch.style, id);
        this.log(user, "Chose artwork", STYLES[patch.style].label, id);
      }
    });
    return this.get(id);
  }

  updateOption(user: User, planId: string, optionId: string, patch: { selected?: boolean; budget?: number; cpr?: number }): PlanView {
    transaction(this.db, () => {
      const plan = this.requirePlanning(this.get(planId));
      const option = plan.options.find((o) => o.id === optionId);
      if (!option) throw new HttpError(404, "That campaign option doesn't exist.");
      const { label, tool } = CHANNELS[option.channel];
      if (patch.selected && !plan.brief.channels.includes(option.channel)) throw new HttpError(422, `${tool} isn't connected. Connect it in the brief to use ${label}.`);
      const next = { ...option, ...patch };
      const changes = diff({ selected: option.selected, budget: option.budget, cpr: option.cpr }, { selected: next.selected, budget: next.budget, cpr: next.cpr });
      if (!Object.keys(changes).length) return;
      this.db.prepare("UPDATE options SET selected = ?, budget = ?, cpr = ? WHERE id = ?").run(next.selected ? 1 : 0, next.budget, next.cpr, optionId);
      this.db.prepare("UPDATE plans SET approach = 'custom' WHERE id = ?").run(planId);
      this.log(user, "Edited campaign option", label, planId, { changes });
    });
    return this.get(planId);
  }

  approvePlan(user: User, id: string, fingerprint: string): PlanView {
    transaction(this.db, () => {
      const plan = this.requirePlanning(this.get(id));
      if (plan.fingerprint !== fingerprint) throw new HttpError(409, STALE);
      this.requireFuture(plan.brief);
      const problems = planProblems(plan);
      if (problems.length) throw new HttpError(422, problems[0], problems);
      const sum = totals(plan.options);
      this.db.prepare("UPDATE plans SET status = 'approved', approved_by = ?, approved_at = ? WHERE id = ?").run(user.id, this.now().toISOString(), id);
      this.log(user, "Approved plan", plan.brief.title, id, { campaigns: plan.options.filter((o) => o.selected).map((o) => CHANNELS[o.channel].label), budget: sum.budget, estimatedRegistrations: sum.registrations, goal: plan.brief.goal });
    });
    return this.get(id);
  }

  reopen(user: User, id: string): PlanView {
    transaction(this.db, () => {
      const plan = this.get(id);
      if (plan.status !== "approved") throw new HttpError(409, plan.status === "launched" ? "This plan has launched, so it can't be reopened." : "This plan is already open.");
      this.db.prepare("DELETE FROM assets WHERE plan_id = ?").run(id);
      this.db.prepare("UPDATE plans SET status = 'planning', approved_by = NULL, approved_at = NULL WHERE id = ?").run(id);
      this.log(user, "Reopened plan", plan.brief.title, id, { draftsDiscarded: plan.assets.length });
    });
    return this.get(id);
  }

  // Step 3: drafts

  async createDrafts(user: User, id: string): Promise<PlanView> {
    const ready = (plan: PlanView) => {
      if (plan.status !== "approved") throw new HttpError(409, "Approve the plan before generating drafts.");
      if (plan.assets.length) throw new HttpError(409, "This plan already has drafts.");
      return plan;
    };
    const plan = ready(this.get(id));
    const ctx = { brief: plan.brief, theme: plan.theme, attempt: 0 };
    const jobs: { type: Asset["type"]; channel: ChannelId | null }[] = [
      ...plan.options.filter((o) => o.selected).map((o) => ({ type: "ad" as const, channel: o.channel })),
      { type: "landing_page", channel: null }, { type: "form", channel: null },
    ];
    const drafts = await Promise.all(jobs.map(async (j) => ({ ...j, ...(await this.write(j, ctx)) })));
    transaction(this.db, () => {
      // Writing can take a while, so make sure the plan is still the one these drafts are for.
      if (ready(this.get(id)).fingerprint !== plan.fingerprint) throw new HttpError(409, STALE);
      const insert = this.db.prepare("INSERT INTO assets (id, plan_id, type, channel, content, status, version, attempt, generated_by, position) VALUES (?, ?, ?, ?, ?, 'draft', 1, 0, ?, ?)");
      drafts.forEach((d, i) => insert.run(`asset_${randomUUID().slice(0, 8)}`, id, d.type, d.channel, JSON.stringify(d.value), d.by, i));
      this.log(user, "Generated drafts", plan.brief.title, id, { drafts: drafts.length, writtenBy: [...new Set(drafts.map((d) => d.by))] });
    });
    return this.get(id);
  }

  private write(asset: Pick<Asset, "type" | "channel">, ctx: { brief: Brief; theme: ThemeId; attempt: number }) {
    return generate<Asset["content"]>(this.generator, (g) => (asset.type === "ad" ? g.adCopy(ctx, asset.channel!) : asset.type === "landing_page" ? g.landingPage(ctx) : g.form(ctx)));
  }

  private findAsset(assetId: string): { plan: PlanView; asset: Asset } {
    const row = this.db.prepare("SELECT plan_id FROM assets WHERE id = ?").get(assetId) as Row | undefined;
    if (!row) throw new HttpError(404, "That draft doesn't exist.");
    const plan = this.get(row.plan_id);
    return { plan, asset: plan.assets.find((a) => a.id === assetId)! };
  }

  private changeable(assetId: string, version: number) {
    const found = this.findAsset(assetId);
    if (found.plan.status === "launched") throw new HttpError(409, "This plan has launched, so its assets can't change.");
    if (found.asset.version !== version) throw new HttpError(409, STALE);
    return found;
  }

  editAsset(user: User, assetId: string, version: number, raw: unknown): PlanView {
    const planId = transaction(this.db, () => {
      const { plan, asset } = this.changeable(assetId, version);
      const parsed = contentSchema(asset).safeParse(raw);
      if (!parsed.success) throw new HttpError(422, z.prettifyError(parsed.error));
      const content = parsed.data as Asset["content"];
      const changes = diff({ ...asset.content }, { ...content });
      if (!Object.keys(changes).length) return plan.id;
      this.db.prepare("UPDATE assets SET content = ?, status = 'draft', approved_by = NULL, version = version + 1 WHERE id = ?").run(JSON.stringify(content), assetId);
      this.log(user, "Edited asset", assetName(asset), plan.id, { version: version + 1, changes, ...(asset.status === "approved" ? { approvalRemoved: true } : {}) });
      return plan.id;
    });
    return this.get(planId);
  }

  async regenerateAsset(user: User, assetId: string, version: number): Promise<PlanView> {
    const { plan, asset } = this.changeable(assetId, version);
    const attempt = asset.attempt + 1;
    const draft = await this.write(asset, { brief: plan.brief, theme: plan.theme, attempt });
    transaction(this.db, () => {
      this.changeable(assetId, version);
      this.db.prepare("UPDATE assets SET content = ?, status = 'draft', approved_by = NULL, version = version + 1, attempt = ?, generated_by = ? WHERE id = ?").run(JSON.stringify(draft.value), attempt, draft.by, assetId);
      this.log(user, "Regenerated asset", assetName(asset), plan.id, { version: version + 1, writtenBy: draft.by, ...(asset.status === "approved" ? { approvalRemoved: true } : {}) });
    });
    return this.get(plan.id);
  }

  approveAsset(user: User, assetId: string, version: number): PlanView {
    let blocked: { plan: PlanView; asset: Asset; issues: Issue[] } | null = null;
    const planId = transaction(this.db, () => {
      const { plan, asset } = this.changeable(assetId, version);
      if (asset.status === "approved") return plan.id;
      const issues = checkAsset(asset);
      if (issues.length) { blocked = { plan, asset, issues }; return plan.id; }
      this.db.prepare("UPDATE assets SET status = 'approved', approved_by = ? WHERE id = ?").run(user.id, assetId);
      this.log(user, "Approved asset", assetName(asset), plan.id, { version });
      return plan.id;
    });
    if (blocked) {
      const { plan, asset, issues } = blocked as { plan: PlanView; asset: Asset; issues: Issue[] };
      this.log(user, "Approval blocked", assetName(asset), plan.id, { reasons: issues.map((i) => i.message) });
      throw new HttpError(422, `${assetName(asset)} can't be approved yet. ${issues[0].message}`, issues);
    }
    return this.get(planId);
  }

  artwork(assetId: string): string {
    const { plan, asset } = this.findAsset(assetId);
    const size = asset.type === "ad" ? CHANNELS[asset.channel!].art : asset.type === "landing_page" ? LANDING_ART : null;
    if (!size) throw new HttpError(404, "This asset has no artwork.");
    const c = asset.content as CopyContent;
    const headline = asset.channel === "email" ? plan.brief.title : asset.channel === "organic" ? c.caption.split(/[.\n]/)[0].slice(0, 80) : asset.type === "landing_page" ? plan.brief.title : c.headline;
    return renderArt({ style: plan.style, theme: plan.theme, headline: headline || plan.brief.title, detail: `${plan.brief.eventType}, ${shortDate(plan.brief.date)}`, cta: c.cta?.slice(0, 25) || "Register now", ...size, seed: hash(`${asset.channel ?? asset.type}:${asset.attempt}`) });
  }

  // Step 5: launch

  launch(user: User, id: string, fingerprint: string): PlanView {
    transaction(this.db, () => {
      const plan = this.get(id);
      if (plan.status === "launched") throw new HttpError(409, "This plan has already launched.");
      const problems = launchProblems(plan);
      if (problems.length) throw new HttpError(409, problems[0], problems);
      if (plan.fingerprint !== fingerprint) throw new HttpError(409, STALE);
      this.requireFuture(plan.brief);
      const at = this.now().toISOString();
      const slug = plan.brief.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || id;
      const insert = this.db.prepare("INSERT INTO launches (id, plan_id, channel, external_id, budget, target, url, launched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
      const chosen = plan.options.filter((o) => o.selected);
      for (const o of chosen) {
        const launchId = `launch_${randomUUID().slice(0, 8)}`;
        insert.run(launchId, id, o.channel, `SIM-${o.channel.toUpperCase().replace("_", "-")}-${randomUUID().slice(0, 6).toUpperCase()}`, o.budget, estimate(o.budget, o.cpr), `https://connected.example.edu/events/${slug}?utm_source=${o.channel}`, at);
        this.log(user, "Launched campaign", CHANNELS[o.channel].label, id, { budget: o.budget, simulated: true });
      }
      this.db.prepare("UPDATE plans SET status = 'launched', launched_at = ? WHERE id = ?").run(at, id);
      this.log(user, "Launched plan", plan.brief.title, id, { campaigns: chosen.length, budget: totals(plan.options).budget, simulated: true });
    });
    return this.get(id);
  }

  advance(user: User, id: string, days: number): PlanView {
    const plan = this.get(id);
    if (!plan.results) throw new HttpError(409, "Launch the plan to see results.");
    const day = Math.min(plan.results.totalDays, plan.results.day + days);
    this.db.prepare("UPDATE plans SET sim_day = ? WHERE id = ?").run(day, id);
    this.log(user, "Moved simulated clock", `Day ${day} of ${plan.results.totalDays}`, id);
    return this.get(id);
  }
}

const hash = (s: string) => createHash("sha256").update(s).digest().readUInt32BE(0);

const toAsset = (r: Row): Asset => ({ id: r.id, type: r.type, channel: r.channel, content: JSON.parse(r.content), status: r.status, version: r.version, attempt: r.attempt, generatedBy: r.generated_by, approvedBy: r.approver });

function diff(before: Record<string, unknown>, after: Record<string, unknown>) {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) changes[key] = { from: before[key], to: after[key] };
  }
  return changes;
}

export function planProblems(plan: Plan): string[] {
  const chosen = plan.options.filter((o) => o.selected);
  const problems: string[] = [];
  if (!chosen.length) problems.push("Select at least one campaign.");
  for (const o of chosen) {
    if (estimate(o.budget, o.cpr) < 1) problems.push(`${CHANNELS[o.channel].label} needs enough budget for at least one registration.`);
    if (!plan.brief.channels.includes(o.channel)) problems.push(`${CHANNELS[o.channel].tool} isn't connected.`);
  }
  const { budget } = totals(plan.options);
  if (budget > plan.brief.budget) problems.push(`The selected campaigns cost ${usd(budget)}, which is ${usd(budget - plan.brief.budget)} over budget.`);
  return problems;
}

/** Approved status alone isn't enough: the checks run again in case a rule or the data changed since. */
export function launchProblems(plan: Plan): string[] {
  if (plan.status === "planning") return ["Approve the plan before launching."];
  if (!plan.assets.length) return ["Generate and approve the drafts before launching."];
  const waiting = plan.assets.filter((a) => a.status !== "approved").map(assetName);
  if (waiting.length) return [`Still waiting for approval: ${waiting.join(", ")}.`];
  const expected = plan.options.filter((o) => o.selected).map((o) => o.channel);
  const missing = expected.filter((c) => !plan.assets.some((a) => a.channel === c));
  if (missing.length) return [`No ad copy for ${missing.map((c) => CHANNELS[c].label).join(", ")}.`];
  return plan.assets.flatMap((a) => checkAsset(a).map((i) => `${assetName(a)}: ${i.message}`));
}

export const describeEvent = (b: Brief) => `${b.title} on ${longDate(b.date)}`;
