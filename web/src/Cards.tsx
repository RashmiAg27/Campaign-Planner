import { useState, type FormEvent, type ReactNode } from "react";
import { CHANNEL_IDS, CHANNELS, DESIGN_IDS, DESIGNS, EVENT_TYPES, isGraduate, ITEM_KINDS, PROGRAMS, TIMEZONES } from "../../shared/channels.ts";
import { assetName } from "../../shared/checks.ts";
import { clock, longDate } from "../../shared/dates.ts";
import { allocate, estimate, totals } from "../../shared/planning.ts";
import type { Brief, BriefField, Card, ChannelId, ChatMessage, ChatView, ItemKind, Plan } from "../../shared/types.ts";
import { api, CHANNEL_COLOR, int, usd } from "./api.ts";
import { Icon, type IconName } from "./Brand.tsx";
import type { CardProps, Run } from "./Chat.tsx";

const toNumber = (s: string) => Number(s.replace(/[$,\s]/g, ""));
const EVENT_ICON: Record<string, IconName> = { Webinar: "webinar", "Counseling session": "session", "Open day": "event", "Campus tour": "tour" };
type Answer = (patch: Partial<Brief>, label: string) => void;

// Questions: tap an answer, or write one. Typing in the chat bar works too.

export function QuestionCard({ field, view, run, busy }: { field: BriefField; view: ChatView; run: Run; busy: boolean }) {
  const { draft } = view;
  const answer: Answer = (patch, label) => { run(() => api("POST", `/chats/${view.id}/answer`, { patch, label }), { said: label, doing: "One moment" }); };
  const chips = (options: { label: string; patch: Partial<Brief>; note?: string; icon?: IconName }[]) => (
    <div className="chips">{options.map((o) => <button key={o.label} className="chip" disabled={busy} onClick={() => answer(o.patch, o.label)}>{o.icon && <Icon name={o.icon} />}<span>{o.label}{o.note && <small>{o.note}</small>}</span></button>)}</div>
  );
  const grad = isGraduate(draft.program ?? "");
  switch (field) {
    case "eventType": return <>{chips(EVENT_TYPES.map((e) => ({ label: e, patch: { eventType: e }, icon: EVENT_ICON[e] })))}<OwnAnswer label="Another kind of event" max={40} onUse={(v) => answer({ eventType: v }, v)} busy={busy} /></>;
    case "program": return <>{chips(PROGRAMS.map((p) => ({ label: p, patch: { program: p } })))}<OwnAnswer label="Another program" max={80} onUse={(v) => answer({ program: v }, v)} busy={busy} /></>;
    case "date": return <DateAnswer draft={draft} answer={answer} busy={busy} />;
    case "audience": {
      const options = grad ? ["Working professionals considering graduate study", "Recent graduates", "Alumni thinking about coming back"] : ["High school juniors and seniors", "Parents and families", "Transfer students", "School counselors"];
      return <>{chips(options.map((a) => ({ label: a, patch: { audience: a } })))}<OwnAnswer label="Another audience" max={200} onUse={(v) => answer({ audience: v }, v)} busy={busy} /></>;
    }
    case "goal": return <>{chips([100, 500, 1000, 5000].map((g) => ({ label: int(g), patch: { goal: g } })))}<OwnAnswer label="Another number" number onUse={(v) => answer({ goal: toNumber(v) }, int(toNumber(v)))} busy={busy} /></>;
    case "budget": {
      const need = totals(Object.values(allocate({ goal: draft.goal ?? 100, budget: 1e9, program: draft.program ?? "", channels: CHANNEL_IDS }, "balanced"))).budget;
      const step = need >= 20_000 ? 1000 : 100;
      const enough = Math.ceil(need / step) * step;
      const half = Math.ceil(enough / 2 / step) * step;
      return <>{chips([{ label: usd(half), patch: { budget: half }, note: "About half the goal" }, { label: usd(enough), patch: { budget: enough }, note: "Enough for the goal" }, { label: usd(enough * 2), patch: { budget: enough * 2 }, note: "Room to spare" }])}
        <p className="hint">Estimates use typical costs per registration that I've assumed.</p>
        <OwnAnswer label="Another amount" number prefix="$" onUse={(v) => answer({ budget: toNumber(v) }, usd(toNumber(v)))} busy={busy} /></>;
    }
    case "channels": return <ChannelsAnswer answer={answer} busy={busy} />;
  }
}

function OwnAnswer({ label, max, number, prefix, onUse, busy }: { label: string; max?: number; number?: boolean; prefix?: string; onUse: (v: string) => void; busy: boolean }) {
  const [value, setValue] = useState("");
  const ok = number ? toNumber(value) >= 1 && Number.isInteger(toNumber(value)) : !!value.trim();
  const submit = (e: FormEvent) => { e.preventDefault(); if (ok && !busy) onUse(value.trim()); };
  return <form className="own" onSubmit={submit}><label className={prefix ? "money" : ""}><input aria-label={label} placeholder={label} value={value} maxLength={max} inputMode={number ? "numeric" : undefined} onChange={(e) => setValue(e.target.value)} /></label>{ok && <button className="button" disabled={busy}>Use this</button>}</form>;
}

function DateAnswer({ draft, answer, busy }: { draft: Partial<Brief>; answer: Answer; busy: boolean }) {
  const day = (n: number) => { const d = new Date(Date.now() + n * 86_400_000); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };
  const [date, setDate] = useState(day(56));
  const [time, setTime] = useState(draft.time ?? "18:00");
  return (
    <form className="own" onSubmit={(e) => { e.preventDefault(); answer({ date, time }, `${longDate(date)} at ${clock({ date, time, timezone: draft.timezone ?? TIMEZONES[0] })}`); }}>
      <label><input type="date" aria-label="Date" required min={day(1)} value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <label><input type="time" aria-label="Start time, Eastern" required value={time} onChange={(e) => setTime(e.target.value)} /></label>
      <button className="button primary" disabled={busy || !date || !time}>Use this date</button>
    </form>
  );
}

function ChannelsAnswer({ answer, busy }: { answer: Answer; busy: boolean }) {
  const [on, setOn] = useState<ChannelId[]>(CHANNEL_IDS);
  const label = on.length === CHANNEL_IDS.length ? "Use all of them" : `Use ${on.map((c) => CHANNELS[c].label).join(", ")}`;
  return <><ChannelToggles on={on} onChange={setOn} /><div className="actions"><button className="button primary" disabled={busy || !on.length} onClick={() => answer({ channels: on }, label)}>{on.length === CHANNEL_IDS.length ? "Use all of them" : `Use these ${on.length}`}</button></div></>;
}

const ChannelToggles = ({ on, onChange }: { on: ChannelId[]; onChange: (c: ChannelId[]) => void }) => (
  <div className="chips">{CHANNEL_IDS.map((c) => <button type="button" key={c} className="chip" aria-pressed={on.includes(c)} onClick={() => onChange(CHANNEL_IDS.filter((x) => (x === c ? !on.includes(c) : on.includes(x))))}><i style={{ background: CHANNEL_COLOR[c] }} />{CHANNELS[c].label}{on.includes(c) && <Icon name="check" />}</button>)}</div>
);

// The brief

export function BriefCard({ view, run, busy }: { view: ChatView; run: Run; busy: boolean }) {
  const [edit, setEdit] = useState<Brief | null>(null);
  const b = view.draft as Brief;
  if (edit) {
    const set = (patch: Partial<Brief>) => setEdit({ ...edit, ...patch });
    const changed = Object.fromEntries(Object.entries(edit).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(b[k as keyof Brief])));
    const save = async (e: FormEvent) => {
      e.preventDefault();
      if (!Object.keys(changed).length || await run(() => api("POST", `/chats/${view.id}/answer`, { patch: changed, label: "I've changed the brief" }), { said: "I've changed the brief", doing: "Updating" })) setEdit(null);
    };
    const text = (key: "title" | "eventType" | "program" | "audience", label: string) => <Field label={label}><input required value={edit[key]} onChange={(e) => set({ [key]: e.target.value })} /></Field>;
    const number = (key: "goal" | "budget", label: string) => <Field label={label}><input required type="number" min={1} value={edit[key] || ""} onChange={(e) => set({ [key]: Number(e.target.value) })} /></Field>;
    return (
      <form className="card grid" onSubmit={save}>
        {text("title", "Event name")}{text("eventType", "Kind of event")}{text("program", "Program")}{text("audience", "Audience")}
        <Field label="Date"><input type="date" required value={edit.date} onChange={(e) => set({ date: e.target.value })} /></Field>
        <Field label="Start time"><input type="time" required value={edit.time} onChange={(e) => set({ time: e.target.value })} /></Field>
        <Field label="Time zone"><select value={edit.timezone} onChange={(e) => set({ timezone: e.target.value })}>{TIMEZONES.map((t) => <option key={t} value={t}>{t.split("/")[1].replace("_", " ")}</option>)}</select></Field>
        {number("goal", "Registration goal")}{number("budget", "Budget in dollars")}
        <div className="wide"><ChannelToggles on={edit.channels} onChange={(channels) => set({ channels })} /></div>
        <div className="actions wide"><button className="button primary" disabled={busy || !edit.channels.length}>Save</button><button type="button" className="button" onClick={() => setEdit(null)}>Cancel</button></div>
      </form>
    );
  }
  const rows: [string, ReactNode][] = [
    ["Event", b.title], ["Program", b.program], ["When", `${longDate(b.date)} at ${clock(b)}`], ["Audience", b.audience],
    ["Goal", `${int(b.goal)} registrations`], ["Budget", `Up to ${usd(b.budget)}`], ["Channels", b.channels.length === CHANNEL_IDS.length ? "All six" : b.channels.map((c) => CHANNELS[c].label).join(", ")],
  ];
  return (
    <div className="card">
      <dl>{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <div className="actions">
        {!view.plan && <button className="button primary" disabled={busy} onClick={() => run(() => api("POST", `/chats/${view.id}/campaigns`), { said: "Show me campaigns", doing: "Putting campaigns together" })}>Show me campaigns</button>}
        <button className="button" disabled={busy} onClick={() => setEdit(b)}>Edit details</button>
      </div>
    </div>
  );
}

const Field = ({ label, children }: { label: string; children: ReactNode }) => <label className="field"><span>{label}</span>{children}</label>;

// Choosing a campaign

export function ConceptsCard({ plan, run, busy }: CardProps) {
  const cprs = Object.fromEntries(plan.options.map((o) => [o.channel, o.cpr]));
  return (
    <ul className="concepts">
      {plan.concepts.map((c) => {
        const sum = totals(Object.values(allocate(plan.brief, c.approach, cprs)));
        const chosen = plan.concept?.id === c.id;
        return (
          <li key={c.id} className="card" aria-current={chosen || undefined}>
            <h3>{c.name}</h3>
            <p>{c.pitch}</p>
            <ul className="includes">{c.items.map((i) => <li key={i.id}><span className="bubble"><Icon name={i.kind} /></span><span><small>{ITEM_KINDS[i.kind]}</small>{i.title}</span></li>)}</ul>
            <p className="offer-line"><Icon name="gift" /><span><small>Offer</small>{c.offer}</span></p>
            <details><summary>Why it works, and who can take part</summary><p>{c.strength}</p><p>{c.eligibility}</p></details>
            <footer><span className="muted">About {int(sum.registrations)} registrations for {usd(sum.budget)}</span>
              <button className={`button ${chosen ? "" : "primary"}`} disabled={busy || chosen} onClick={() => run(() => api("PUT", `/plans/${plan.id}/concept`, { conceptId: c.id }), { said: `Let's go with “${c.name}”` })}>{chosen ? "Chosen" : "Choose this"}</button></footer>
          </li>
        );
      })}
    </ul>
  );
}

export function CampaignCard({ plan, run, busy }: CardProps) {
  const c = plan.concept!;
  const [adding, setAdding] = useState(false);
  const patch = (body: object) => run(() => api<Plan>("PATCH", `/plans/${plan.id}/concept`, body));
  const sum = totals(plan.options);
  const over = sum.budget - plan.brief.budget;
  const option = (id: string, body: object) => run(() => api<Plan>("PATCH", `/plans/${plan.id}/options/${id}`, body));
  return (
    <div className="card">
      <h3>{c.name}</h3>
      <ul className="parts">{c.items.map((i) => <li key={i.id}><span className="bubble"><Icon name={i.kind} /></span><div><span className="muted">{ITEM_KINDS[i.kind]}</span><strong>{i.title}</strong><p>{i.detail}</p></div><button className="round quiet" disabled={busy} title="Remove" aria-label={`Remove ${i.title}`} onClick={() => patch({ remove: i.id })}><Icon name="close" /></button></li>)}</ul>
      {adding ? <AddPart busy={busy} onCancel={() => setAdding(false)} onAdd={async (item) => { if (await patch({ add: item })) setAdding(false); }} /> : <button className="button" disabled={busy} onClick={() => setAdding(true)}><Icon name="plus" />Add something</button>}
      <SaveOnLeave label="Offer" value={c.offer} max={140} onSave={(offer) => patch({ offer })} hint="This is a suggestion. Check it's one you can honor." />
      <SaveOnLeave label="Who can take part" value={c.eligibility} max={160} onSave={(eligibility) => patch({ eligibility })} />
      <p className={over > 0 ? "error" : ""}><strong>{usd(sum.budget)}</strong> across {sum.count} {sum.count === 1 ? "channel" : "channels"}, for about <strong>{int(sum.registrations)}</strong> of {int(plan.brief.goal)} registrations.{over > 0 ? ` That's ${usd(over)} over budget.` : ""}</p>
      <details className="money-details"><summary>Change channels and budget</summary>
        <ul className="channels">{plan.options.map((o) => {
          const connected = plan.brief.channels.includes(o.channel);
          return <li key={o.id}>
            <label><input type="checkbox" checked={o.selected} disabled={busy || !connected} onChange={(e) => option(o.id, { selected: e.target.checked })} /><span><strong>{CHANNELS[o.channel].label}</strong>{connected ? o.reason : "Turned off in the brief."}</span></label>
            <Amount label={`${CHANNELS[o.channel].label} budget`} value={o.budget} disabled={busy || !o.selected} onSave={(budget) => option(o.id, { budget })} />
            <Amount label={`${CHANNELS[o.channel].label} cost per registration`} value={o.cpr} decimal disabled={busy || !o.selected} onSave={(cpr) => option(o.id, { cpr })} suffix="each" />
            <span className="num">{o.selected ? int(estimate(o.budget, o.cpr)) : 0}</span>
          </li>;
        })}</ul>
        <p className="hint">Estimated registrations are budget divided by cost per registration. The costs are assumptions, so use your own if you have them.</p>
      </details>
      <div className="actions"><button className="button primary" disabled={busy || over > 0 || !sum.count} onClick={() => run(() => api("POST", `/plans/${plan.id}/approve`, { fingerprint: plan.fingerprint }), { said: "I approve this campaign" })}>Approve this campaign</button></div>
    </div>
  );
}

function AddPart({ onAdd, onCancel, busy }: { onAdd: (i: { kind: ItemKind; title: string; detail: string }) => void; onCancel: () => void; busy: boolean }) {
  const [item, setItem] = useState({ kind: "webinar" as ItemKind, title: "", detail: "" });
  return (
    <form className="grid" onSubmit={(e) => { e.preventDefault(); onAdd(item); }}>
      <Field label="What is it?"><select value={item.kind} onChange={(e) => setItem({ ...item, kind: e.target.value as ItemKind })}>{Object.entries(ITEM_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <Field label="Title"><input required autoFocus maxLength={60} value={item.title} onChange={(e) => setItem({ ...item, title: e.target.value })} /></Field>
      <label className="field wide"><span>Short description</span><input required maxLength={160} value={item.detail} onChange={(e) => setItem({ ...item, detail: e.target.value })} /></label>
      <div className="actions wide"><button className="button primary" disabled={busy}>Add</button><button type="button" className="button" onClick={onCancel}>Cancel</button></div>
    </form>
  );
}

function SaveOnLeave({ label, value, max, onSave, hint }: { label: string; value: string; max: number; onSave: (v: string) => void; hint?: string }) {
  const [text, setText] = useState(value);
  const [from, setFrom] = useState(value);
  if (from !== value) { setFrom(value); setText(value); }
  const save = () => { const v = text.trim(); if (!v) setText(value); else if (v !== value) onSave(v); };
  return <Field label={label}><input value={text} maxLength={max} onChange={(e) => setText(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />{hint && <em>{hint}</em>}</Field>;
}

function Amount({ label, value, onSave, disabled, decimal, suffix }: { label: string; value: number; onSave: (n: number) => void; disabled: boolean; decimal?: boolean; suffix?: string }) {
  const show = (n: number) => n.toLocaleString("en-US");
  const [text, setText] = useState(show(value));
  const [from, setFrom] = useState(value);
  if (from !== value) { setFrom(value); setText(show(value)); }
  const save = () => { const n = toNumber(text); if (!text.trim() || !(n >= 0) || (!decimal && !Number.isInteger(n))) setText(show(value)); else if (n !== value) onSave(n); };
  return <label className="money"><input aria-label={label} inputMode="decimal" value={text} disabled={disabled} onChange={(e) => setText(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />{suffix && <span className="muted">{suffix}</span>}</label>;
}

// Designs

export function DesignsCard({ view, plan, run, busy }: CardProps) {
  return (
    <>
      <ul className="designs">{DESIGN_IDS.map((d) => {
        const chosen = plan.design === d;
        return <li key={d}><button aria-pressed={chosen} disabled={busy || chosen} onClick={() => run(() => api("POST", `/chats/${view.id}/design`, { design: d }), { said: `Use ${DESIGNS[d].label}`, doing: plan.assets.length ? "Redrawing everything" : "Writing your drafts" })}>
          <img src={`/api/plans/${plan.id}/designs/${d}?round=${plan.designRound}`} alt={DESIGNS[d].summary} /><strong>{DESIGNS[d].label}</strong>{chosen && <span className="good">Chosen</span>}</button></li>;
      })}</ul>
      {!plan.design ? <button className="button" disabled={busy} onClick={() => run(() => api("POST", `/plans/${plan.id}/more-designs`), { said: "Show me different designs", doing: "Drawing" })}>Show different designs</button>
        : <p className="hint">Choosing another design redraws the artwork, so those drafts need approving again.</p>}
    </>
  );
}

// Launch and confirmation

export function LaunchCard({ plan, run, busy }: CardProps) {
  const [sure, setSure] = useState(false);
  const chosen = plan.options.filter((o) => o.selected);
  const sum = totals(plan.options);
  const others = plan.assets.filter((a) => a.type !== "ad").map((a) => assetName(a).toLowerCase());
  return (
    <div className="card">
      <table><thead><tr><th>Goes live on</th><th className="num">Budget</th><th className="num">Estimate</th></tr></thead>
        <tbody>{chosen.map((o) => <tr key={o.id}><td>{CHANNELS[o.channel].label}</td><td className="num">{usd(o.budget)}</td><td className="num">{int(estimate(o.budget, o.cpr))}</td></tr>)}</tbody>
        <tfoot><tr><td>Total</td><td className="num">{usd(sum.budget)}</td><td className="num">{int(sum.registrations)}</td></tr></tfoot></table>
      <p>The {others.join(", ").replace(/, ([^,]+)$/, " and $1")} go live too.</p>
      {sure
        ? <div className="sure"><p><strong>Launch now?</strong> This can't be undone. It's a simulation, so nothing is really published or spent.</p><div className="actions"><button className="button primary" disabled={busy} onClick={() => run(() => api("POST", `/plans/${plan.id}/launch`, { fingerprint: plan.fingerprint, confirm: true }), { said: "Launch it", doing: "Launching" })}>Yes, launch</button><button className="button" onClick={() => setSure(false)}>Not yet</button></div></div>
        : <div className="actions"><button className="button primary" disabled={busy} onClick={() => setSure(true)}>Launch</button></div>}
    </div>
  );
}

export function ConfirmCard({ card, message, view, run, busy }: { card: Extract<Card, { type: "confirm" }>; message: ChatMessage; view: ChatView; run: Run; busy: boolean }) {
  if (card.done) return <p className="good done-line"><Icon name="check" />{card.label}</p>;
  if (view.messages.findLast((m) => m.card?.type === "confirm")?.id !== message.id) return null;
  return <div className="actions"><button className="button primary" disabled={busy} onClick={() => run(() => api("POST", `/chats/${view.id}/confirm`, { messageId: message.id }), { doing: "Doing that now" })}>{card.label}</button></div>;
}
