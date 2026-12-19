import { useState, type FormEvent } from "react";
import { CHANNEL_IDS, CHANNELS, EVENT_TYPES, PROGRAMS, TIMEZONES } from "../../shared/channels.ts";
import type { Brief, ChannelId, User } from "../../shared/types.ts";
import { api, ApiError, type PlanView } from "./api.ts";

export type Run = (label: string, work: () => Promise<PlanView | void>) => Promise<boolean>;
type Draft = Omit<Brief, "goal" | "budget"> & { goal: string; budget: string };

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const EMPTY: Draft = { eventType: "", program: "", title: "", date: "", time: "18:00", timezone: "America/New_York", audience: "", goal: "", budget: "", channels: [...CHANNEL_IDS] };
const EXAMPLES: { label: string; draft: () => Draft }[] = [
  { label: "Undergraduate open day, 5,000 registrations", draft: () => ({ ...EMPTY, eventType: "Open day", program: "Undergraduate Admissions", title: "Connected University Spring Open Day", date: inDays(77), time: "10:00", audience: "High school juniors and seniors exploring college", goal: "5000", budget: "1300000" }) },
  { label: "Online MBA webinar, $4,000", draft: () => ({ ...EMPTY, eventType: "Webinar", program: "Online MBA", title: "Online MBA Evening Webinar", date: inDays(26), audience: "Working professionals considering graduate study", goal: "80", budget: "4000" }) },
];
const TIMEZONE_LABEL: Record<string, string> = { "America/New_York": "Eastern", "America/Chicago": "Central", "America/Denver": "Mountain", "America/Los_Angeles": "Pacific" };

export function BriefStep({ plan, user, run, busy, onDone }: { plan: PlanView | null; user: User; run: Run; busy: string; onDone: (p: PlanView) => void }) {
  const [draft, setDraft] = useState<Draft>(() => (plan ? { ...plan.brief, goal: String(plan.brief.goal), budget: String(plan.brief.budget) } : EMPTY));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const locked = !!plan && plan.status !== "planning";
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const toggle = (c: ChannelId) => set({ channels: draft.channels.includes(c) ? draft.channels.filter((x) => x !== c) : [...draft.channels, c] });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const number = (s: string) => (s.trim() ? Number(s.replace(/[$,\s]/g, "")) : null);
    const body = { ...draft, goal: number(draft.goal), budget: number(draft.budget) };
    setErrors({});
    await run("brief", async () => {
      try {
        const saved = await (plan ? api("PUT", `/plans/${plan.id}/brief`, body) : api("POST", "/plans", body));
        onDone(saved);
        return saved;
      } catch (err) {
        if (err instanceof ApiError) setErrors(Object.fromEntries(err.issues.map((i) => [i.field?.split(".")[0] ?? "", i.message])));
        throw err;
      }
    });
  };

  const field = (key: keyof Draft, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => (
    <label className="field">
      <span>{label}</span>
      <input value={draft[key] as string} onChange={(e) => set({ [key]: e.target.value })} aria-invalid={!!errors[key]} {...props} />
      {errors[key] ? <em className="error">{errors[key]}</em> : hint && <em>{hint}</em>}
    </label>
  );

  return (
    <form className="brief" onSubmit={submit} noValidate>
      {!plan && (
        <header className="page-head">
          <h1>What event are you promoting?</h1>
          <p>Fill in the brief, or start from an example:{" "}
            {EXAMPLES.map((x, i) => <span key={x.label}>{i > 0 && " or "}<button type="button" className="link" onClick={() => { setDraft(x.draft()); setErrors({}); }}>{x.label}</button></span>)}
          </p>
        </header>
      )}
      {locked && <p className="hint">This plan is approved, so the brief is locked.{plan.status === "approved" && " Reopen the plan in Campaigns to change it."}</p>}
      <fieldset disabled={locked || !!busy}>
        <div className="grid">
          <div className="wide">{field("title", "Event title", { placeholder: "Spring Open Day" })}</div>
          {field("eventType", "Event type", { list: "event-types", placeholder: "Webinar" })}
          {field("program", "Program", { list: "programs", placeholder: "Undergraduate Admissions" })}
          {field("date", "Date", { type: "date", min: inDays(1) })}
          <div className="pair">
            {field("time", "Start time", { type: "time" })}
            <label className="field"><span>Time zone</span>
              <select value={draft.timezone} onChange={(e) => set({ timezone: e.target.value })}>{TIMEZONES.map((t) => <option key={t} value={t}>{TIMEZONE_LABEL[t]}</option>)}</select>
            </label>
          </div>
          <div className="wide">{field("audience", "Audience", { placeholder: "High school juniors and seniors" })}</div>
          {field("goal", "Registration goal", { inputMode: "numeric", placeholder: "5,000" })}
          {field("budget", "Paid budget, US dollars", { inputMode: "numeric", placeholder: "4,000" }, "The plan never goes over this, and leaves unspent what the goal doesn't need.")}
        </div>
        <datalist id="event-types">{EVENT_TYPES.map((x) => <option key={x} value={x} />)}</datalist>
        <datalist id="programs">{PROGRAMS.map((x) => <option key={x} value={x} />)}</datalist>

        <div className="tools" role="group" aria-labelledby="tools-label">
          <h2 id="tools-label">Connected tools</h2>
          <p className="hint">Campaigns launch through these. The connections are simulated.</p>
          <ul>
            {CHANNEL_IDS.map((c) => (
              <li key={c}><label><input type="checkbox" checked={draft.channels.includes(c)} onChange={() => toggle(c)} /><span><strong>{CHANNELS[c].tool}</strong>{CHANNELS[c].label}</span></label></li>
            ))}
          </ul>
          {errors.channels && <em className="error">{errors.channels}</em>}
        </div>
      </fieldset>
      {!locked && (
        <div className="actions">
          <button className="button primary" disabled={!!busy}>{busy === "brief" ? "Working out options…" : plan ? "Save and redo recommendations" : "Recommend campaigns"}</button>
          <span className="muted">{plan ? "This replaces the current budgets and selections." : `Campaign owner: ${user.name}`}</span>
        </div>
      )}
    </form>
  );
}
