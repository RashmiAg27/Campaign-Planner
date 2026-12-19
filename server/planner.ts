import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { assetName, checkAsset, findPromise } from "../shared/checks.ts";
import { BROCHURE_ART, CHANNEL_IDS, CHANNELS, DESIGNS, ITEM_KINDS, LANDING_ART } from "../shared/channels.ts";
import { eventInstant, shortDate } from "../shared/dates.ts";
import { allocate, estimate, totals, type Allocation } from "../shared/planning.ts";
import type { Asset, AuditEntry, Brief, CampaignItem, CampaignOption, ChannelId, Concept, CopyContent, DesignId, Issue, Launch, Plan, PlanSummary, Shift, User } from "../shared/types.ts";
import { renderArt } from "./creative.ts";
import { transaction, type Db } from "./db.ts";
import { generate } from "./generators/index.ts";
import type { GenerationContext, OptionText, TextGenerator } from "./generators/types.ts";
import { contentSchema } from "./schemas.ts";
import { DEFAULT_RUN_MS, readLive, type Adjustment } from "./simulate.ts";

export class HttpError extends Error {
  status: number;
  issues?: unknown[];
  constructor(status: number, message: string, issues?: unknown[]) {
    super(message);
    this.status = status;
    this.issues = issues;
  }
}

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
  private runMs: number;
  constructor(db: Db, generator: TextGenerator, now: () => Date = () => new Date(), runMs = DEFAULT_RUN_MS) {
    this.runMs = runMs;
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

  get(id: string): Plan {
    const p = this.db.prepare(`SELECT p.*, c.name AS creator, a.name AS approver FROM plans p JOIN users c ON c.id = p.created_by LEFT JOIN users a ON a.id = p.approved_by WHERE p.id = ?`).get(id) as Row | undefined;
    if (!p) throw new HttpError(404, "That plan doesn't exist.");
    const options: CampaignOption[] = (this.db.prepare("SELECT * FROM options WHERE plan_id = ? ORDER BY position").all(id) as Row[])
      .map((o) => ({ id: o.id, channel: o.channel, audience: o.audience, reason: o.reason, budget: o.budget, cpr: o.cpr, selected: !!o.selected }));
    const assets: Asset[] = (this.db.prepare("SELECT s.*, u.name AS approver FROM assets s LEFT JOIN users u ON u.id = s.approved_by WHERE plan_id = ? ORDER BY position").all(id) as Row[]).map(toAsset);
    const launches: Launch[] = (this.db.prepare("SELECT * FROM launches WHERE plan_id = ? ORDER BY rowid").all(id) as Row[])
      .map((l) => ({ id: l.id, channel: l.channel, externalId: l.external_id, budget: l.budget, target: l.target, launchedAt: l.launched_at, url: l.url }));
    const brief = JSON.parse(p.brief) as Brief;
    const state = [p.status, p.brief, p.concept, p.design, options, assets.map((a) => [a.id, a.version, a.status])];
    return {
      id, status: p.status, brief, concepts: JSON.parse(p.concepts), concept: p.concept ? JSON.parse(p.concept) : null, design: p.design, designRound: p.design_round, options, assets, launches,
      live: launches.length ? readLive({ brief, launches, adjustments: this.adjustments(id), now: this.now(), runMs: this.runMs }) : null,
      createdBy: p.creator, createdAt: p.created_at, approvedBy: p.approver, launchedAt: p.launched_at,
      // Identifies exactly what a person reviewed. Approving or launching anything else is refused.
      fingerprint: createHash("sha256").update(JSON.stringify(state)).digest("hex").slice(0, 24),
    };
  }

  private adjustments(planId: string): Adjustment[] {
    return (this.db.prepare("SELECT * FROM adjustments WHERE plan_id = ? ORDER BY at, id").all(planId) as Row[])
      .map((a) => ({ channel: a.channel, at: a.at, budgetChange: a.budget_change, paused: a.paused === null ? null : !!a.paused }));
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

  async create(user: User, brief: Brief): Promise<Plan> {
    this.requireFuture(brief);
    const [words, concepts] = await Promise.all([generate(this.generator, (g) => g.optionText(brief)), generate(this.generator, (g) => g.concepts(brief))]);
    const id = `plan_${randomUUID().slice(0, 8)}`;
    transaction(this.db, () => {
      this.db.prepare("INSERT INTO plans (id, status, brief, concepts, created_by, created_at) VALUES (?, 'planning', ?, ?, ?, ?)")
        .run(id, JSON.stringify(brief), JSON.stringify(concepts.value), user.id, this.now().toISOString());
      this.insertOptions(id, words.value, allocate(brief, "balanced"));
      this.log(user, "Created plan", brief.title, id, { goal: brief.goal, budget: brief.budget });
    });
    return this.get(id);
  }

  private insertOptions(planId: string, words: OptionText, amounts: Allocation) {
    const insert = this.db.prepare("INSERT INTO options (id, plan_id, channel, audience, reason, budget, cpr, selected, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
    CHANNEL_IDS.forEach((c, i) => insert.run(`opt_${randomUUID().slice(0, 8)}`, planId, c, words[c].audience, words[c].reason, amounts[c].budget, amounts[c].cpr, amounts[c].selected ? 1 : 0, i));
  }

  private reallocate(planId: string, plan: Plan, brief: Brief, concept: Concept | null) {
    const amounts = allocate(brief, concept?.approach ?? "balanced", Object.fromEntries(plan.options.map((o) => [o.channel, o.cpr])));
    for (const o of plan.options) this.db.prepare("UPDATE options SET budget = ?, selected = ? WHERE id = ?").run(amounts[o.channel].budget, amounts[o.channel].selected ? 1 : 0, o.id);
    return planId;
  }

  async updateBrief(user: User, id: string, brief: Brief): Promise<Plan> {
    const before = this.requirePlanning(this.get(id)).brief;
    this.requireFuture(brief);
    // Changing the event, program or audience makes the campaign ideas out of date. Money and dates don't.
    const rethink = (["eventType", "program", "audience"] as const).some((k) => before[k] !== brief[k]);
    const fresh = rethink ? await Promise.all([generate(this.generator, (g) => g.optionText(brief)), generate(this.generator, (g) => g.concepts(brief))]) : null;
    transaction(this.db, () => {
      const plan = this.requirePlanning(this.get(id));
      if (JSON.stringify(plan.brief) !== JSON.stringify(before)) throw new HttpError(409, STALE);
      this.db.prepare("UPDATE plans SET brief = ? WHERE id = ?").run(JSON.stringify(brief), id);
      if (fresh) {
        this.db.prepare("UPDATE plans SET concepts = ?, concept = NULL WHERE id = ?").run(JSON.stringify(fresh[1].value), id);
        this.db.prepare("DELETE FROM options WHERE plan_id = ?").run(id);
        this.insertOptions(id, fresh[0].value, allocate(brief, "balanced"));
      } else this.reallocate(id, plan, brief, plan.concept);
      this.log(user, "Edited brief", brief.title, id, { changes: diff({ ...before }, { ...brief }) });
    });
    return this.get(id);
  }

  private requirePlanning(plan: Plan) {
    if (plan.status === "launched") throw new HttpError(409, "This plan has launched, so it can't change.");
    if (plan.status !== "planning") throw new HttpError(409, "This plan is approved. Reopen it to make changes.");
    return plan;
  }

  chooseConcept(user: User, id: string, conceptId: string): Plan {
    transaction(this.db, () => {
      const plan = this.requirePlanning(this.get(id));
      const concept = plan.concepts.find((c) => c.id === conceptId);
      if (!concept) throw new HttpError(404, "That campaign idea doesn't exist.");
      this.db.prepare("UPDATE plans SET concept = ? WHERE id = ?").run(JSON.stringify(concept), id);
      this.reallocate(id, plan, plan.brief, concept);
      this.log(user, "Chose campaign", concept.name, id);
    });
    return this.get(id);
  }

  updateConcept(user: User, id: string, patch: { add?: Omit<CampaignItem, "id">; remove?: string; name?: string; offer?: string; eligibility?: string }): Plan {
    transaction(this.db, () => {
      const plan = this.requirePlanning(this.get(id));
      if (!plan.concept) throw new HttpError(409, "Choose a campaign first.");
      const { add, remove, ...texts } = patch;
      const next: Concept = { ...plan.concept, ...Object.fromEntries(Object.entries(texts).filter(([, v]) => v !== undefined)) };
      if (remove) {
        if (!next.items.some((i) => i.id === remove)) throw new HttpError(404, "That isn't part of this campaign.");
        next.items = next.items.filter((i) => i.id !== remove);
      }
      if (add) {
        if (next.items.length >= 8) throw new HttpError(422, "A campaign can include up to 8 things. Remove one first.");
        if (add.kind === "brochure" && next.items.some((i) => i.kind === "brochure")) throw new HttpError(422, "This campaign already has a digital brochure.");
        next.items = [...next.items, { id: `item_${randomUUID().slice(0, 6)}`, ...add }];
      }
      const list = (c: Concept) => c.items.map((i) => `${ITEM_KINDS[i.kind]}: ${i.title}`);
      const changes = diff({ ...plan.concept, items: list(plan.concept) }, { ...next, items: list(next) });
      if (!Object.keys(changes).length) return;
      this.db.prepare("UPDATE plans SET concept = ? WHERE id = ?").run(JSON.stringify(next), id);
      this.log(user, "Edited campaign", next.name, id, { changes });
    });
    return this.get(id);
  }

  /** Choosing a design after drafts exist changes what people would see, so those approvals are withdrawn. */
  chooseDesign(user: User, id: string, design: DesignId): Plan {
    transaction(this.db, () => {
      const plan = this.get(id);
      if (plan.status !== "approved") throw new HttpError(409, plan.status === "launched" ? "This plan has launched, so its design can't change." : "Approve the plan before choosing a design.");
      if (plan.design === design) return;
      this.db.prepare("UPDATE plans SET design = ? WHERE id = ?").run(design, id);
      this.db.prepare("UPDATE assets SET status = 'draft', approved_by = NULL, version = version + 1 WHERE plan_id = ? AND type != 'form' AND (channel IS NULL OR channel != 'google_search')").run(id);
      this.log(user, "Chose design", DESIGNS[design].label, id, plan.assets.some((a) => a.status === "approved") ? { approvalRemoved: true } : undefined);
    });
    return this.get(id);
  }

  moreDesigns(user: User, id: string): Plan {
    const plan = this.get(id);
    if (plan.status !== "approved" || plan.design) throw new HttpError(409, "New designs are only drawn before you choose one.");
    this.db.prepare("UPDATE plans SET design_round = design_round + 1 WHERE id = ?").run(id);
    this.log(user, "Asked for more designs", plan.brief.title, id);
    return this.get(id);
  }

  designPreview(id: string, design: DesignId): string {
    const { brief, concept, designRound } = this.get(id);
    return renderArt({ design, round: designRound, headline: concept?.name ?? brief.title, detail: `${brief.eventType}, ${shortDate(brief.date)}`, cta: "Register now", width: 1080, height: 1080, seed: hash(`${design}:${designRound}`) });
  }

  updateOption(user: User, planId: string, optionId: string, patch: { selected?: boolean; budget?: number; cpr?: number }): Plan {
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
      this.log(user, "Edited campaign option", label, planId, { changes });
    });
    return this.get(planId);
  }

  approvePlan(user: User, id: string, fingerprint: string): Plan {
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

  reopen(user: User, id: string): Plan {
    transaction(this.db, () => {
      const plan = this.get(id);
      if (plan.status !== "approved") throw new HttpError(409, plan.status === "launched" ? "This plan has launched, so it can't be reopened." : "This plan is already open.");
      this.db.prepare("DELETE FROM assets WHERE plan_id = ?").run(id);
      this.db.prepare("UPDATE plans SET status = 'planning', approved_by = NULL, approved_at = NULL, design = NULL WHERE id = ?").run(id);
      this.log(user, "Reopened plan", plan.brief.title, id, { draftsDiscarded: plan.assets.length });
    });
    return this.get(id);
  }

  // Step 3: drafts

  async createDrafts(user: User, id: string): Promise<Plan> {
    const ready = (plan: Plan) => {
      if (plan.status !== "approved") throw new HttpError(409, "Approve the plan before generating drafts.");
      if (!plan.design) throw new HttpError(409, "Choose a design before generating drafts.");
      if (plan.assets.length) throw new HttpError(409, "This plan already has drafts.");
      return plan;
    };
    const plan = ready(this.get(id));
    const ctx = { brief: plan.brief, concept: plan.concept!, attempt: 0 };
    const jobs: { type: Asset["type"]; channel: ChannelId | null }[] = [
      ...plan.options.filter((o) => o.selected).map((o) => ({ type: "ad" as const, channel: o.channel })),
      { type: "landing_page", channel: null }, { type: "form", channel: null },
      ...(plan.concept!.items.some((i) => i.kind === "brochure") ? [{ type: "brochure" as const, channel: null }] : []),
    ];
    const { value, by } = await generate(this.generator, (g) => g.drafts(ctx, jobs));
    const drafts = jobs.map((j, i) => ({ ...j, value: value[i], by }));
    transaction(this.db, () => {
      // Writing can take a while, so make sure the plan is still the one these drafts are for.
      if (ready(this.get(id)).fingerprint !== plan.fingerprint) throw new HttpError(409, STALE);
      const insert = this.db.prepare("INSERT INTO assets (id, plan_id, type, channel, content, status, version, attempt, generated_by, position) VALUES (?, ?, ?, ?, ?, 'draft', 1, 0, ?, ?)");
      drafts.forEach((d, i) => insert.run(`asset_${randomUUID().slice(0, 8)}`, id, d.type, d.channel, JSON.stringify(d.value), d.by, i));
      this.log(user, "Generated drafts", plan.brief.title, id, { drafts: drafts.length, writtenBy: [by] });
    });
    return this.get(id);
  }

  private write(asset: Pick<Asset, "type" | "channel">, ctx: GenerationContext) {
    return generate<Asset["content"]>(this.generator, (g) => (asset.type === "ad" ? g.adCopy(ctx, asset.channel!) : asset.type === "landing_page" ? g.landingPage(ctx) : asset.type === "brochure" ? g.brochure(ctx) : g.form(ctx)));
  }

  private findAsset(assetId: string): { plan: Plan; asset: Asset } {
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

  editAsset(user: User, assetId: string, version: number, raw: unknown): Plan {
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

  async regenerateAsset(user: User, assetId: string, version: number, instructions?: string): Promise<Plan> {
    const { plan, asset } = this.changeable(assetId, version);
    const attempt = asset.attempt + 1;
    const draft = await this.write(asset, { brief: plan.brief, concept: plan.concept!, attempt, instructions });
    transaction(this.db, () => {
      this.changeable(assetId, version);
      this.db.prepare("UPDATE assets SET content = ?, status = 'draft', approved_by = NULL, version = version + 1, attempt = ?, generated_by = ? WHERE id = ?").run(JSON.stringify(draft.value), attempt, draft.by, assetId);
      this.log(user, "Regenerated asset", assetName(asset), plan.id, { version: version + 1, writtenBy: draft.by, ...(asset.status === "approved" ? { approvalRemoved: true } : {}) });
    });
    return this.get(plan.id);
  }

  approveAsset(user: User, assetId: string, version: number): Plan {
    let blocked: { plan: Plan; asset: Asset; issues: Issue[] } | null = null;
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
      const { plan, asset, issues } = blocked as { plan: Plan; asset: Asset; issues: Issue[] };
      this.log(user, "Approval blocked", assetName(asset), plan.id, { reasons: issues.map((i) => i.message) });
      throw new HttpError(422, `${assetName(asset)} can't be approved yet. ${issues[0].message}`, issues);
    }
    return this.get(planId);
  }

  artwork(assetId: string): string {
    const { plan, asset } = this.findAsset(assetId);
    const size = asset.type === "ad" ? CHANNELS[asset.channel!].art : asset.type === "landing_page" ? LANDING_ART : asset.type === "brochure" ? BROCHURE_ART : null;
    if (!size) throw new HttpError(404, "This asset has no artwork.");
    const c = asset.content as CopyContent;
    const headline = asset.channel === "email" ? plan.brief.title : asset.channel === "organic" ? c.caption.split(/[.\n]/)[0].slice(0, 80) : asset.type === "landing_page" ? plan.brief.title : asset.type === "brochure" ? c.title : c.headline;
    return renderArt({ design: plan.design!, round: plan.designRound, headline: headline || plan.brief.title, detail: `${plan.brief.eventType}, ${shortDate(plan.brief.date)}`, cta: c.cta?.slice(0, 25) || "Register now", ...size, seed: hash(`${plan.design}:${plan.designRound}:${asset.attempt}`) });
  }

  // Step 5: launch

  launch(user: User, id: string, fingerprint: string): Plan {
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

  // After launch: live changes move real (here, simulated) money, so the caller must be a person confirming.

  private requireLive(id: string) {
    const plan = this.get(id);
    if (!plan.live) throw new HttpError(409, "Launch the plan first.");
    if (plan.live.ended) throw new HttpError(409, "This campaign has finished, so there's nothing left to change.");
    return { plan, live: plan.live };
  }

  private adjust(planId: string, requestId: string, channel: ChannelId, budgetChange: number, paused: boolean | null) {
    this.db.prepare("INSERT INTO adjustments (plan_id, channel, request_id, at, budget_change, paused) VALUES (?, ?, ?, ?, ?, ?)").run(planId, channel, requestId, this.now().toISOString(), budgetChange, paused === null ? null : paused ? 1 : 0);
  }

  private once(planId: string, requestId: string) {
    if (this.db.prepare("SELECT 1 FROM adjustments WHERE plan_id = ? AND request_id = ?").get(planId, requestId)) throw new HttpError(409, "That change was already made.");
  }

  shiftBudget(user: User, id: string, requestId: string, { from, to, amount }: Shift): Plan {
    transaction(this.db, () => {
      const { plan, live } = this.requireLive(id);
      this.once(id, requestId);
      const problem = shiftProblem(plan, { from, to, amount });
      if (problem) throw new HttpError(422, problem);
      const source = live.channels.find((c) => c.channel === from)!;
      this.adjust(id, requestId, from, -amount, null);
      this.adjust(id, requestId, to, amount, null);
      this.log(user, "Moved live budget", `${CHANNELS[from].label} to ${CHANNELS[to].label}`, id, { amount, leftInSource: Math.floor(source.budget - source.spend - amount), simulated: true });
    });
    return this.get(id);
  }

  setPaused(user: User, id: string, requestId: string, channel: ChannelId, paused: boolean): Plan {
    transaction(this.db, () => {
      const { live } = this.requireLive(id);
      this.once(id, requestId);
      const current = live.channels.find((c) => c.channel === channel);
      if (!current) throw new HttpError(404, `${CHANNELS[channel].label} isn't part of this campaign.`);
      if (current.paused === paused) throw new HttpError(409, `${CHANNELS[channel].label} is already ${paused ? "paused" : "running"}.`);
      this.adjust(id, requestId, channel, 0, paused);
      this.log(user, paused ? "Paused campaign" : "Resumed campaign", CHANNELS[channel].label, id, { simulated: true });
    });
    return this.get(id);
  }
}

export function shiftProblem(plan: Plan, { from, to, amount }: Shift): string | null {
  const source = plan.live?.channels.find((c) => c.channel === from);
  const target = plan.live?.channels.find((c) => c.channel === to);
  if (!source || !target) return `${CHANNELS[source ? to : from].label} isn't part of this campaign.`;
  if (from === to) return "Choose two different channels.";
  const left = Math.floor(source.budget - source.spend);
  return amount > left ? `${CHANNELS[from].label} only has ${usd(left)} left to move.` : null;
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
  if (!plan.concept) return ["Choose a campaign first."];
  const { name, offer, eligibility, items } = plan.concept;
  for (const text of [name, offer, eligibility, ...items.flatMap((i) => [i.title, i.detail])]) {
    const promise = findPromise(text);
    if (promise) problems.push(`The campaign promises ${promise.about}: “${promise.phrase}”. Reword it.`);
  }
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
