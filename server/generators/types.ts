import type { Brief, ChannelId, CopyContent, FormContent, ThemeId } from "../../shared/types.ts";

export interface GenerationContext {
  brief: Brief;
  theme: ThemeId;
  /** 0 for the first draft, then 1, 2... so "Regenerate" gives something different. */
  attempt: number;
}
export type OptionText = Record<ChannelId, { audience: string; reason: string }>;

/** Everything in the app that writes words for a campaign goes through this interface. */
export interface TextGenerator {
  readonly name: string;
  optionText(brief: Brief): Promise<OptionText>;
  adCopy(ctx: GenerationContext, channel: ChannelId): Promise<CopyContent>;
  landingPage(ctx: GenerationContext): Promise<CopyContent>;
  form(ctx: GenerationContext): Promise<FormContent>;
}
