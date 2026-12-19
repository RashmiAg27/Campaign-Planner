import type { ChannelId, Plan } from "../../shared/types.ts";

export type PlanView = Plan & { fingerprint: string };

export class ApiError extends Error {
  status: number;
  issues: { field?: string; message: string }[];
  constructor(status: number, message: string, issues: { field?: string; message: string }[]) {
    super(message);
    this.status = status;
    this.issues = issues;
  }
}

export async function api<T = PlanView>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, headers: body === undefined ? {} : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check that it's running, then try again.", []);
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error ?? "The server couldn't handle that request.", data?.issues ?? []);
  return data as T;
}

export const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
export const int = (n: number) => n.toLocaleString("en-US");

/** Checked with a colour-blindness validator in this order. A channel keeps its colour everywhere. */
export const CHANNEL_COLOR: Record<ChannelId, string> = {
  meta: "#5b3cc4", google_search: "#e08a00", linkedin: "#12875a", retargeting: "#e0457b", organic: "#1b87d6", email: "#b5521b",
};

export const go = (path: string) => { location.hash = `/${path}`; };
