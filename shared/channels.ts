import type { ApproachId, ChannelId, DesignId, ItemKind, ThemeId } from "./types.ts";

export interface CopyField { key: string; label: string; max: number; long?: boolean }
export interface ChannelSpec {
  label: string;
  tool: string;
  method: string;
  format: string;
  /** Default cost per registration in US dollars. Each option can override it. */
  cpr: number;
  ctr: number;
  clickToRegistration: number;
  fields: CopyField[];
  art: { width: number; height: number } | null;
}

/** The one place to change channel costs and copy limits. */
export const CHANNELS: Record<ChannelId, ChannelSpec> = {
  meta: {
    label: "Meta", tool: "Meta Ads Manager", method: "Paid social", format: "Feed image, 1:1",
    cpr: 38, ctr: 0.012, clickToRegistration: 0.06,
    fields: [
      { key: "primaryText", label: "Primary text", max: 125, long: true },
      { key: "headline", label: "Headline", max: 40 },
      { key: "description", label: "Description", max: 30 },
    ],
    art: { width: 1080, height: 1080 },
  },
  google_search: {
    label: "Google Search", tool: "Google Ads", method: "Paid search", format: "Responsive text ad",
    cpr: 78, ctr: 0.055, clickToRegistration: 0.09,
    fields: [
      { key: "headline1", label: "Headline 1", max: 30 },
      { key: "headline2", label: "Headline 2", max: 30 },
      { key: "headline3", label: "Headline 3", max: 30 },
      { key: "description1", label: "Description 1", max: 90, long: true },
      { key: "description2", label: "Description 2", max: 90, long: true },
    ],
    art: null,
  },
  linkedin: {
    label: "LinkedIn", tool: "LinkedIn Campaign Manager", method: "Paid social", format: "Sponsored image, 1.91:1",
    cpr: 120, ctr: 0.006, clickToRegistration: 0.07,
    fields: [
      { key: "introText", label: "Intro text", max: 150, long: true },
      { key: "headline", label: "Headline", max: 70 },
    ],
    art: { width: 1200, height: 628 },
  },
  retargeting: {
    label: "Retargeting", tool: "Google Display", method: "Paid display", format: "Display banner, 1.91:1",
    cpr: 30, ctr: 0.008, clickToRegistration: 0.12,
    fields: [
      { key: "headline", label: "Headline", max: 30 },
      { key: "longHeadline", label: "Long headline", max: 90 },
      { key: "description", label: "Description", max: 90, long: true },
    ],
    art: { width: 1200, height: 628 },
  },
  organic: {
    label: "Organic social", tool: "Social scheduler", method: "Unpaid posts, production cost only", format: "Post with image, 4:5",
    cpr: 12, ctr: 0.015, clickToRegistration: 0.08,
    fields: [
      { key: "caption", label: "Caption", max: 280, long: true },
      { key: "altText", label: "Image description", max: 125 },
    ],
    art: { width: 1080, height: 1350 },
  },
  email: {
    label: "Email", tool: "Email platform", method: "Owned list, sending cost only", format: "Invitation email",
    cpr: 8, ctr: 0.03, clickToRegistration: 0.2,
    fields: [
      { key: "subject", label: "Subject line", max: 60 },
      { key: "preheader", label: "Preview text", max: 90 },
      { key: "body", label: "Body", max: 900, long: true },
      { key: "cta", label: "Button", max: 25 },
    ],
    art: { width: 1200, height: 480 },
  },
};
export const CHANNEL_IDS = Object.keys(CHANNELS) as ChannelId[];

export const LANDING_FIELDS: CopyField[] = [
  { key: "seoTitle", label: "Page title", max: 60 },
  { key: "headline", label: "Headline", max: 80 },
  { key: "subheadline", label: "Subheadline", max: 160, long: true },
  { key: "body", label: "Body", max: 600, long: true },
  { key: "point1", label: "Point 1", max: 110 },
  { key: "point2", label: "Point 2", max: 110 },
  { key: "point3", label: "Point 3", max: 110 },
  { key: "cta", label: "Button", max: 30 },
  { key: "disclaimer", label: "Small print", max: 200, long: true },
];
export const BROCHURE_FIELDS: CopyField[] = [
  { key: "title", label: "Cover title", max: 60 },
  { key: "intro", label: "Introduction", max: 260, long: true },
  { key: "section1Title", label: "Section 1 heading", max: 60 },
  { key: "section1", label: "Section 1", max: 240, long: true },
  { key: "section2Title", label: "Section 2 heading", max: 60 },
  { key: "section2", label: "Section 2", max: 240, long: true },
  { key: "section3Title", label: "Section 3 heading", max: 60 },
  { key: "section3", label: "Section 3", max: 240, long: true },
  { key: "offer", label: "Offer", max: 160 },
  { key: "eligibility", label: "Who can take part", max: 180 },
  { key: "cta", label: "Button", max: 30 },
];
export const BROCHURE_ART = { width: 1080, height: 1350 };
export const LANDING_ART = { width: 1600, height: 640 };

export const APPROACHES: Record<ApproachId, { label: string; summary: string; shares: Record<ChannelId, number> }> = {
  balanced: {
    label: "Balanced mix", summary: "Six channels, so no single one carries the goal.",
    shares: { meta: 0.26, google_search: 0.2, linkedin: 0.08, retargeting: 0.14, organic: 0.12, email: 0.2 },
  },
  reach: {
    label: "Paid reach", summary: "Leans on paid media to find students who don't know you yet.",
    shares: { meta: 0.36, google_search: 0.3, linkedin: 0.1, retargeting: 0.14, organic: 0, email: 0.1 },
  },
  low_cost: {
    label: "Lowest cost", summary: "Works your own lists and followers first, then warm visitors.",
    shares: { meta: 0.15, google_search: 0, linkedin: 0, retargeting: 0.2, organic: 0.3, email: 0.35 },
  },
};
export const APPROACH_IDS = Object.keys(APPROACHES) as ApproachId[];

export const THEMES: Record<ThemeId, { label: string; summary: string }> = {
  stories: { label: "Student stories", summary: "Current students describe their first year in their own words." },
  affordability: { label: "Affordability", summary: "Aid, scholarships and real costs, explained early." },
  belonging: { label: "Community", summary: "Clubs, housing and the people you would meet." },
  careers: { label: "Career paths", summary: "Internships, advising and where study can lead." },
};
export const THEME_IDS = Object.keys(THEMES) as ThemeId[];

export const DESIGNS: Record<DesignId, { label: string; summary: string }> = {
  campus: { label: "Campus arches", summary: "Illustrated buildings under a big sun" },
  pennant: { label: "Pennants", summary: "Bold college flags" },
  network: { label: "Connections", summary: "People as points, joined up" },
  notebook: { label: "Notebook", summary: "Ruled paper and marker doodles" },
  sunrise: { label: "Sunrise", summary: "Warm, wide arcs" },
  mosaic: { label: "Mosaic", summary: "Geometric tiles" },
};
export const DESIGN_IDS = Object.keys(DESIGNS) as DesignId[];

export const ITEM_KINDS: Record<ItemKind, string> = { webinar: "Webinar", event: "Event", session: "One-to-one session", tour: "Campus tour", class: "Taster class", brochure: "Digital brochure" };

export const EVENT_TYPES = ["Webinar", "Counseling session", "Open day", "Campus tour"];
export const PROGRAMS = ["Undergraduate Admissions", "BS Computer Science", "BS Nursing", "BA Psychology", "Online MBA", "MS Data Science"];
export const TIMEZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles"];
export const isGraduate = (program: string) => /\b(mba|ms|ma|med|phd|master'?s?|graduate)\b/i.test(program) && !/undergraduate/i.test(program);
