import type { Asset, Brief, ChannelId, Concept, CopyContent, FormContent } from "../../shared/types.ts";

export interface GenerationContext {
  brief: Brief;
  concept: Concept;
  /** 0 for the first draft, then 1, 2... so "Regenerate" gives something different. */
  attempt: number;
  /** What the person asked for, such as "make it warmer". Templates can't follow it. */
  instructions?: string;
}
export type DraftJob = Pick<Asset, "type" | "channel">;
export type OptionText = Record<ChannelId, { audience: string; reason: string }>;

/** Everything in the app that writes words for a campaign goes through this interface. */
export interface TextGenerator {
  readonly name: string;
  optionText(brief: Brief): Promise<OptionText>;
  concepts(brief: Brief): Promise<Concept[]>;
  adCopy(ctx: GenerationContext, channel: ChannelId): Promise<CopyContent>;
  landingPage(ctx: GenerationContext): Promise<CopyContent>;
  brochure(ctx: GenerationContext): Promise<CopyContent>;
  form(ctx: GenerationContext): Promise<FormContent>;
  /** A whole campaign's drafts, in the order asked for. */
  drafts(ctx: GenerationContext, jobs: DraftJob[]): Promise<Asset["content"][]>;
}
