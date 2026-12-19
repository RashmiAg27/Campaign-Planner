export type Role = "marketing" | "advisor";
export interface User { id: string; name: string; email: string; role: Role; title: string }

export type ChannelId = "meta" | "google_search" | "linkedin" | "retargeting" | "organic" | "email";
export type ApproachId = "balanced" | "reach" | "low_cost";
export type ThemeId = "stories" | "affordability" | "belonging" | "careers";
export type StyleId = "campus" | "pennant" | "network";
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
  type: "ad" | "landing_page" | "form";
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

export interface DayPoint { day: number; registrations: number; spend: number }
export interface ChannelResult {
  channel: ChannelId; budget: number; spend: number; impressions: number; clicks: number;
  registrations: number; target: number; cpr: number | null;
}
export interface Results {
  day: number; totalDays: number; registrations: number; spend: number;
  channels: ChannelResult[]; daily: DayPoint[]; insights: string[];
}

export interface Plan {
  id: string;
  status: PlanStatus;
  brief: Brief;
  approach: ApproachId | "custom";
  theme: ThemeId;
  style: StyleId;
  options: CampaignOption[];
  assets: Asset[];
  launches: Launch[];
  results: Results | null;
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

export interface ChatAction {
  type: "approve_plan" | "approve_assets" | "launch";
  planId: string;
  label: string;
  assets?: { id: string; version: number }[];
  fingerprint: string;
}
export interface ChatMessage { id: number; from: "user" | "agent"; text: string; action: ChatAction | null; planId: string | null }
