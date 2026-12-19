export type Role = "marketing" | "advisor";
export interface User { id: string; name: string; email: string; role: Role; title: string }

export type ChannelId = "meta" | "google_search" | "linkedin" | "retargeting" | "organic" | "email";
export type ApproachId = "balanced" | "reach" | "low_cost";
export type ThemeId = "stories" | "affordability" | "belonging" | "careers";
export type DesignId = "campus" | "pennant" | "network" | "notebook" | "sunrise" | "mosaic";
export type PlanStatus = "planning" | "approved" | "launched";

export interface Brief {
  eventType: string;
  program: string;
  title: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  timezone: string; // IANA name
  audience: string;
  goal: number;
  budget: number; // whole US dollars
  channels: ChannelId[]; // channels whose publishing tool is connected
}

export interface CampaignOption {
  id: string;
  channel: ChannelId;
  audience: string;
  reason: string;
  budget: number;
  cpr: number; // cost per registration
  selected: boolean;
}

export type ItemKind = "webinar" | "event" | "session" | "tour" | "class" | "brochure";
/** Something a campaign gives people, beyond the ads that bring them in. */
export interface CampaignItem { id: string; kind: ItemKind; title: string; detail: string }
/** A whole campaign idea: what it offers, who it's for and why it should work. */
export interface Concept {
  id: string;
  name: string;
  pitch: string;
  strength: string;
  theme: ThemeId;
  approach: ApproachId;
  items: CampaignItem[];
  offer: string;
  eligibility: string;
}

export type CopyContent = Record<string, string>;
export type FieldType = "text" | "email" | "tel" | "select" | "checkbox";
export interface FormField {
  id: string;
  label: string;
  type: FieldType;
  required: boolean;
  purpose?: "email_consent";
  choices?: string[];
}
export interface FormContent { title: string; intro: string; submitLabel: string; thankYou: string; fields: FormField[] }

export interface Asset {
  id: string;
  type: "ad" | "landing_page" | "form" | "brochure";
  channel: ChannelId | null;
  content: CopyContent | FormContent;
  status: "draft" | "approved";
  version: number;
  attempt: number; // how many times it was regenerated; varies the copy and artwork
  generatedBy: string;
  approvedBy: string | null;
}

export interface Issue { field: string; rule: "required" | "length" | "promise" | "consent" | "email_field"; message: string }

export interface Launch { id: string; channel: ChannelId; externalId: string; budget: number; target: number; launchedAt: string; url: string }

export interface ChannelLive {
  channel: ChannelId; budget: number; spend: number; impressions: number; clicks: number;
  registrations: number; projected: number; plannedCpr: number; cpr: number | null; paused: boolean;
}
export interface Shift { from: ChannelId; to: ChannelId; amount: number }
/** A reading of the simulated campaign at one moment. */
export interface Live {
  at: string; progress: number; ended: boolean; day: number; totalDays: number;
  reach: number; impressions: number; clicks: number; started: number; registrations: number; spend: number; budget: number;
  goal: number; projected: number;
  channels: ChannelLive[];
  /** Evenly spaced readings from launch to now. `channels` is in the same order as `channels` above. */
  series: { progress: number; registrations: number; spend: number; clicks: number; reach: number; channels: number[] }[];
  places: { name: string; registrations: number }[];
  latest: { id: number; place: string; channel: ChannelId }[];
  insight: string;
  suggestion: Shift | null;
}

export interface Plan {
  id: string;
  status: PlanStatus;
  brief: Brief;
  concepts: Concept[];
  concept: Concept | null;
  design: DesignId | null;
  designRound: number;
  options: CampaignOption[];
  assets: Asset[];
  launches: Launch[];
  live: Live | null;
  fingerprint: string;
  createdBy: string;
  createdAt: string;
  approvedBy: string | null;
  launchedAt: string | null;
}
export interface PlanSummary { id: string; title: string; status: PlanStatus; eventType: string; date: string }

export interface AuditEntry {
  id: number; planId: string | null; planTitle: string | null; at: string;
  userName: string; role: Role; action: string; target: string; detail: Record<string, unknown> | null;
}

export type BriefField = "eventType" | "program" | "date" | "audience" | "goal" | "budget" | "channels";
export type ConfirmAction =
  | { type: "approve_assets"; assets: { id: string; version: number }[] }
  | { type: "approve_plan" | "launch" | "reopen"; fingerprint: string }
  | ({ type: "shift" } & Shift)
  | { type: "pause" | "resume"; channel: ChannelId };
export type Card =
  | { type: "question"; field: BriefField }
  | { type: "brief" | "concepts" | "campaign" | "designs" | "review" | "launch" | "live" }
  | { type: "confirm"; label: string; action: ConfirmAction; done?: boolean };
export interface ChatMessage { id: number; from: "user" | "agent"; text: string; card: Card | null }
export interface ChatSummary { id: string; title: string; status: PlanStatus | "brief" }
export interface ChatView { id: string; title: string; draft: Partial<Brief>; stage: string; messages: ChatMessage[]; plan: Plan | null }
