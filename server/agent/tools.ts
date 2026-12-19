import { z } from "zod";
import { assetName, checkAsset, fieldsFor } from "../../shared/checks.ts";
import { CHANNEL_IDS, CHANNELS, DESIGN_IDS, DESIGNS, ITEM_KINDS } from "../../shared/channels.ts";
import { eventInstant } from "../../shared/dates.ts";
import { totals } from "../../shared/planning.ts";
import type { Asset, Brief, Card, ChannelId, ConfirmAction, CopyContent, DesignId, ItemKind, Plan, User } from "../../shared/types.ts";
import type { ToolSpec } from "../ai/types.ts";
import { HttpError, launchProblems, planProblems, shiftProblem, type Planner } from "../planner.ts";
import { briefSchema, conceptPatchSchema, itemSchema } from "../schemas.ts";
import { nextField, withDefaults } from "./brief.ts";

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const channel = z.enum(CHANNEL_IDS);
const name = (c: ChannelId) => CHANNELS[c].label;

const TOOLS = {
  update_brief: {
    description: "Record or change facts about the event. Send only fields the person stated. Dates are YYYY-MM-DD and times 24-hour HH:MM.",
    schema: z.object({ ...briefSchema.shape, channels: z.array(channel).min(1, "Leave at least one channel on.") }).partial(),
  },
  suggest_campaigns: { description: "Create the campaign ideas once the brief is complete and the person is happy with it.", schema: z.object({}) },
  choose_campaign: { description: "Pick one of the suggested campaigns by its id, when the person has chosen it.", schema: z.object({ id: z.string() }) },
  edit_campaign: {
    description: "Change the chosen campaign before it is approved: add something it includes, remove one by item id, or reword its name, offer or eligibility.",
    schema: z.object({ add: z.array(itemSchema).optional(), remove: z.array(z.string()).optional(), name: conceptPatchSchema.shape.name, offer: conceptPatchSchema.shape.offer, eligibility: conceptPatchSchema.shape.eligibility }),
  },
  set_channel: { description: "Before approval, include or drop an ad channel, or change its budget in whole dollars.", schema: z.object({ channel, selected: z.boolean().optional(), budget: z.number().int().min(0).optional() }) },
  choose_design: { description: "Pick the visual design after the campaign is approved. The first choice also writes all the drafts.", schema: z.object({ design: z.enum(DESIGN_IDS) }) },
  more_designs: { description: "Draw a new set of designs, before one is chosen.", schema: z.object({}) },
  rewrite_draft: { description: "Rewrite one draft, following the person's instructions about tone or content. Use the draft's id.", schema: z.object({ id: z.string(), instructions: z.string().max(500) }) },
  edit_draft: { description: "Replace the exact text of one field in an ad, landing page or brochure draft.", schema: z.object({ id: z.string(), field: z.string(), text: z.string().max(2000) }) },
  ask_to_confirm: {
    description: "Show the person a confirm button. This is the only way to approve the campaign, approve drafts, launch, or reopen an approved campaign. Nothing happens until they press it.",
    schema: z.object({ action: z.enum(["approve_campaign", "approve_drafts", "launch", "reopen"]), draft_ids: z.array(z.string()).optional().describe("For approve_drafts: only these. Leave out for all of them.") }),
  },
  ask_to_change_live: {
    description: "After launch, show a confirm button to move budget between channels (shift), or to pause or resume one. Nothing happens until the person presses it.",
    schema: z.object({
      type: z.enum(["shift", "pause", "resume"]), channel: channel.optional().describe("For pause or resume"),
      from: channel.optional().describe("For shift"), to: channel.optional().describe("For shift"), amount: z.number().int().min(1).optional().describe("For shift, in whole dollars"),
    }),
  },
};
export type ToolName = keyof typeof TOOLS;
export const TOOL_SPECS: ToolSpec[] = Object.entries(TOOLS).map(([n, t]) => ({ name: n, description: t.description, schema: t.schema }));

export interface Subject { draft: Partial<Brief>; plan: Plan | null }
export interface ToolResult { ok: boolean; message: string }

/** What one message is allowed to do to one campaign. Claude, Gemini and the offline assistant all work through it. */
export class Toolbox {
  draft: Partial<Brief>;
  plan: Plan | null;
  changed = false;
  confirm: Card | null = null;
  /** Plain sentences on what was done, in case the AI drops out halfway. */
  done: string[] = [];
  private user: User;
  private planner: Planner;
  private now: () => Date;
  constructor(user: User, planner: Planner, now: () => Date, subject: Subject) {
    this.user = user;
    this.planner = planner;
    this.now = now;
    this.draft = subject.draft;
    this.plan = subject.plan;
  }

  /** Doesn't throw for bad input or a refused change: the reason comes back as a message. */
  async run(tool: string, input: unknown): Promise<ToolResult> {
    if (!Object.hasOwn(TOOLS, tool)) return { ok: false, message: `There is no tool called ${tool}.` };
    const parsed = TOOLS[tool as ToolName].schema.safeParse(input);
    if (!parsed.success) return { ok: false, message: parsed.error.issues[0].message };
    try {
      const message = await this.apply(tool as ToolName, parsed.data);
      this.done.push(message);
      return { ok: true, message };
    } catch (error) {
      if (error instanceof HttpError) return { ok: false, message: error.message };
      throw error;
    }
  }

  private needPlan() {
    if (!this.plan) throw new HttpError(409, "Finish the brief first, then choose a campaign.");
    return (this.plan = this.planner.get(this.plan.id));
  }
  private needAsset(id: string): Asset {
    const asset = this.needPlan().assets.find((a) => a.id === id);
    if (!asset) throw new HttpError(404, "That draft doesn't exist.");
    return asset;
  }
  private set(plan: Plan) {
    this.plan = plan;
    this.changed = true;
  }
  private ask(label: string, action: ConfirmAction) { this.confirm = { type: "confirm", label, action }; }

  private async apply(tool: ToolName, input: any): Promise<string> {
    switch (tool) {
      case "update_brief": return this.updateBrief(input);
      case "suggest_campaigns": return this.suggest();
      case "choose_campaign":
        this.set(this.planner.chooseConcept(this.user, this.needPlan().id, input.id));
        return `“${this.plan!.concept!.name}” it is.`;
      case "edit_campaign": return this.editCampaign(input);
      case "set_channel": return this.setChannel(input);
      case "choose_design": {
        const plan = this.needPlan();
        this.set(this.planner.chooseDesign(this.user, plan.id, input.design));
        if (!this.plan!.assets.length) this.set(await this.planner.createDrafts(this.user, plan.id));
        return `Everything now uses ${DESIGNS[input.design as DesignId].label}.`;
      }
      case "more_designs":
        this.set(this.planner.moreDesigns(this.user, this.needPlan().id));
        return "Here's a new set in different colors.";
      case "rewrite_draft": {
        const asset = this.needAsset(input.id);
        this.set(await this.planner.regenerateAsset(this.user, asset.id, asset.version, input.instructions));
        return `I've rewritten the ${assetName(asset)} draft. It needs your approval.`;
      }
      case "edit_draft": {
        const asset = this.needAsset(input.id);
        if (!fieldsFor(asset).some((f) => f.key === input.field)) throw new HttpError(422, `That draft has no text field called ${input.field}.`);
        this.set(this.planner.editAsset(this.user, asset.id, asset.version, { ...(asset.content as CopyContent), [input.field]: input.text }));
        const issue = checkAsset(this.plan!.assets.find((a) => a.id === asset.id)!)[0];
        return `I've changed the ${assetName(asset)} draft.${issue ? ` One thing to fix: ${issue.message}` : ""}`;
      }
      case "ask_to_confirm": return this.askToConfirm(input);
      case "ask_to_change_live": return this.askToChangeLive(input);
    }
  }

  private async updateBrief(input: Partial<Brief>) {
    const patch: Partial<Brief> = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
    if (!Object.keys(patch).length) throw new HttpError(422, "Tell me what to change.");
    if (this.plan) {
      const plan = this.needPlan();
      this.set(await this.planner.updateBrief(this.user, plan.id, { ...plan.brief, ...patch }));
      this.draft = this.plan.brief;
      return "I've updated the brief.";
    }
    if (patch.date) {
      const when = { date: patch.date, time: patch.time ?? this.draft.time ?? "23:59", timezone: patch.timezone ?? this.draft.timezone ?? "America/New_York" };
      if (eventInstant(when) <= this.now()) throw new HttpError(422, "That date has already passed. Choose a later one.");
    }
    // A title or time we filled in ourselves should follow the event. One the person chose stays.
    const made = withDefaults({ eventType: this.draft.eventType, program: this.draft.program });
    const { title, time, ...rest } = this.draft;
    this.draft = withDefaults({ ...rest, ...(title && title !== made.title ? { title } : {}), ...(time && time !== made.time ? { time } : {}), ...patch });
    this.changed = true;
    return "I've updated the brief.";
  }

  private async suggest() {
    if (this.plan) throw new HttpError(409, "This event already has campaign ideas.");
    const missing = nextField(this.draft);
    if (missing) throw new HttpError(409, `The brief still needs this: ${missing}.`);
    const brief = briefSchema.safeParse(this.draft);
    if (!brief.success) throw new HttpError(422, brief.error.issues[0].message);
    this.set(await this.planner.create(this.user, brief.data));
    return "The campaign ideas are ready.";
  }

  private editCampaign({ add = [], remove = [], ...texts }: { add?: { kind: ItemKind; title: string; detail: string }[]; remove?: string[]; name?: string; offer?: string; eligibility?: string }) {
    const { id } = this.needPlan();
    for (const item of remove) this.set(this.planner.updateConcept(this.user, id, { remove: item }));
    for (const item of add) this.set(this.planner.updateConcept(this.user, id, { add: item }));
    if (Object.values(texts).some((v) => v !== undefined)) this.set(this.planner.updateConcept(this.user, id, texts));
    if (add.length) return `I've added ${add.map((a) => `“${a.title}” (${ITEM_KINDS[a.kind].toLowerCase()})`).join(" and ")}.`;
    return remove.length ? "I've taken that out." : "I've updated the campaign.";
  }

  private setChannel(input: { channel: ChannelId; selected?: boolean; budget?: number }) {
    const plan = this.needPlan();
    const option = plan.options.find((o) => o.channel === input.channel)!;
    const selected = input.selected ?? (input.budget ? true : undefined);
    this.set(this.planner.updateOption(this.user, plan.id, option.id, { ...(selected === undefined ? {} : { selected }), ...(input.budget === undefined ? {} : { budget: input.budget }) }));
    const next = this.plan!.options.find((o) => o.channel === input.channel)!;
    const sum = totals(this.plan!.options);
    return `${name(next.channel)} is ${next.selected ? `in, with ${usd(next.budget)}` : "out"}. The campaign now costs ${usd(sum.budget)} for about ${sum.registrations.toLocaleString("en-US")} registrations.`;
  }

  private askToConfirm(input: { action: string; draft_ids?: string[] }) {
    const plan = this.needPlan();
    const { fingerprint } = plan;
    switch (input.action) {
      case "approve_campaign": {
        if (plan.status !== "planning") throw new HttpError(409, "This campaign is already approved.");
        const problem = planProblems(plan)[0];
        if (problem) throw new HttpError(409, problem);
        this.ask("Approve this campaign", { type: "approve_plan", fingerprint });
        return "Press the button to approve the campaign. Designs come next.";
      }
      case "reopen":
        if (plan.status !== "approved") throw new HttpError(409, plan.status === "launched" ? "A launched campaign can't be reopened." : "This campaign is still open, so you can change it now.");
        this.ask("Reopen and discard drafts", { type: "reopen", fingerprint });
        return "Reopening lets you change the campaign, but discards its design and drafts.";
      case "launch": {
        const problem = plan.status === "launched" ? "This campaign has already launched." : launchProblems(plan)[0];
        if (problem) throw new HttpError(409, problem);
        const sum = totals(plan.options);
        this.ask(`Launch on ${sum.count} ${sum.count === 1 ? "channel" : "channels"}`, { type: "launch", fingerprint });
        return `This starts spending up to ${usd(sum.budget)}. It's a simulation, so nothing is really published or spent.`;
      }
    }
    if (plan.status !== "approved" || !plan.assets.length) throw new HttpError(409, "There are no drafts waiting for approval.");
    const waiting = plan.assets.filter((a) => a.status === "draft" && (!input.draft_ids || input.draft_ids.includes(a.id)));
    if (!waiting.length) throw new HttpError(409, "Those drafts are already approved.");
    const ready = waiting.filter((a) => !checkAsset(a).length);
    const why = waiting.filter((a) => !ready.includes(a)).map((a) => `${assetName(a)} can't be approved yet: ${checkAsset(a)[0].message}`).join(" ");
    if (!ready.length) throw new HttpError(409, why);
    this.ask(ready.length === 1 ? `Approve ${assetName(ready[0])}` : `Approve ${ready.length} drafts`, { type: "approve_assets", assets: ready.map((a) => ({ id: a.id, version: a.version })) });
    return `Ready to approve: ${ready.map(assetName).join(", ")}.${why ? ` ${why}` : ""}`;
  }

  private askToChangeLive(input: { type: "shift" | "pause" | "resume"; channel?: ChannelId; from?: ChannelId; to?: ChannelId; amount?: number }) {
    const plan = this.needPlan();
    if (!plan.live) throw new HttpError(409, "Launch the campaign first.");
    if (plan.live.ended) throw new HttpError(409, "This campaign has finished, so there's nothing left to change.");
    if (input.type === "shift") {
      const { from, to, amount } = input;
      if (!from || !to || !amount) throw new HttpError(422, "Say how much to move, and between which two channels.");
      const problem = shiftProblem(plan, { from, to, amount });
      if (problem) throw new HttpError(409, problem);
      this.ask(`Move ${usd(amount)} from ${name(from)} to ${name(to)}`, { type: "shift", from, to, amount });
      return `I can move ${usd(amount)} from ${name(from)} to ${name(to)}.`;
    }
    if (!input.channel) throw new HttpError(422, "Say which channel.");
    const current = plan.live.channels.find((c) => c.channel === input.channel);
    if (!current) throw new HttpError(404, `${name(input.channel)} isn't part of this campaign.`);
    if (current.paused === (input.type === "pause")) throw new HttpError(409, `${name(input.channel)} is already ${current.paused ? "paused" : "running"}.`);
    this.ask(`${input.type === "pause" ? "Pause" : "Resume"} ${name(input.channel)}`, { type: input.type, channel: input.channel });
    return input.type === "pause" ? `Pausing ${name(input.channel)} stops its spending until you resume it.` : `${name(input.channel)} will start spending again.`;
  }
}
