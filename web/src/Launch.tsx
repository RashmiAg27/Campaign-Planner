import { useRef, useState } from "react";
import { CHANNELS } from "../../shared/channels.ts";
import { assetName, checkAsset } from "../../shared/checks.ts";
import { clock, longDate } from "../../shared/dates.ts";
import { estimate, totals } from "../../shared/planning.ts";
import type { DayPoint } from "../../shared/types.ts";
import { api, CHANNEL_COLOR, go, int, usd, type PlanView } from "./api.ts";
import type { Run } from "./Brief.tsx";
import { GoalBar } from "./GoalBar.tsx";

type Props = { plan: PlanView; run: Run; busy: string };

export function LaunchStep({ plan, run, busy }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const chosen = plan.options.filter((o) => o.selected);
  const sum = totals(plan.options);
  const waiting = plan.assets.filter((a) => a.status !== "approved");
  const launched = plan.status === "launched";
  const launch = async () => {
    const ok = await run("launch", () => api("POST", `/plans/${plan.id}/launch`, { fingerprint: plan.fingerprint, confirm: true }));
    dialog.current?.close();
    if (ok) go(`plan/${plan.id}/results`);
  };
  return (
    <>
      <section>
        <h2>{launched ? "This plan is live" : waiting.length ? `${waiting.length} ${waiting.length === 1 ? "asset still needs" : "assets still need"} approval` : "Everything is approved"}</h2>
        <ul className="checklist">
          {plan.assets.map((a) => {
            const ok = a.status === "approved";
            return <li key={a.id} className={ok ? "done" : ""}><span>{assetName(a)}</span><span>{ok ? `Approved by ${a.approvedBy}` : checkAsset(a).length ? "Blocked by a check" : "Waiting for review"}</span></li>;
          })}
        </ul>
      </section>
      <div className="actions">
        {launched ? <a className="button primary" href={`#/plan/${plan.id}/results`}>See results</a>
          : waiting.length ? <a className="button primary" href={`#/plan/${plan.id}/drafts`}>Review drafts</a>
          : <button className="button primary" onClick={() => dialog.current?.showModal()}>Launch {sum.count} campaigns</button>}
        {!launched && <span className="muted">{waiting.length ? "Launching unlocks when every asset is approved." : "You'll confirm the details first."}</span>}
      </div>
      <dialog ref={dialog} aria-labelledby="launch-title">
        <h2 id="launch-title">Launch {sum.count} campaigns?</h2>
        <p>For {plan.brief.title}, {longDate(plan.brief.date)} at {clock(plan.brief)}. This is simulated, so nothing is published and no money is spent.</p>
        <table className="compact"><thead><tr><th>Campaign</th><th>Through</th><th className="num">Budget</th><th className="num">Estimate</th></tr></thead>
          <tbody>{chosen.map((o) => <tr key={o.id}><td>{CHANNELS[o.channel].label}</td><td>{CHANNELS[o.channel].tool}</td><td className="num">{usd(o.budget)}</td><td className="num">{int(estimate(o.budget, o.cpr))}</td></tr>)}</tbody>
          <tfoot><tr><td colSpan={2}>Total</td><td className="num">{usd(sum.budget)}</td><td className="num">{int(sum.registrations)}</td></tr></tfoot></table>
        <div className="actions"><button className="button primary" disabled={!!busy} onClick={launch}>{busy === "launch" ? "Launching…" : `Launch ${sum.count} campaigns`}</button><button className="button" onClick={() => dialog.current?.close()}>Not yet</button></div>
      </dialog>
    </>
  );
}

export function ResultsStep({ plan, run, busy }: Props) {
  const r = plan.results!;
  const ended = r.day >= r.totalDays;
  const advance = (days: number) => run("advance", () => api("POST", `/plans/${plan.id}/advance`, { days }));
  return (
    <>
      <div className="clock">
        <p><strong>Day {r.day} of {r.totalDays}</strong> <span className="muted">Simulated results. None of these numbers come from a real ad platform.</span></p>
        {!ended && <div><button className="button" disabled={!!busy} onClick={() => advance(Math.min(7, r.totalDays - r.day))}>Move ahead a week</button><button className="button" disabled={!!busy} onClick={() => advance(90)}>Skip to event day</button></div>}
      </div>
      <GoalBar running={!ended} label={ended ? "registrations" : "registrations so far"} goal={plan.brief.goal} parts={r.channels.map((c) => ({ channel: c.channel, value: c.registrations }))} />
      <section><h2>What the numbers say</h2><ul className="insights">{r.insights.map((i) => <li key={i}>{i}</li>)}</ul></section>
      {r.day > 0 && <section><h2>Registrations over time</h2><Growth points={r.daily} goal={plan.brief.goal} totalDays={r.totalDays} /></section>}
      <section>
        <h2>What went live</h2>
        <div className="table-wrap"><table className="compact results">
          <thead><tr><th>Campaign</th><th>Campaign ID</th><th className="num">Spent</th><th className="num">Impressions</th><th className="num">Clicks</th><th className="num">Registrations</th><th className="num">Cost each</th><th className="num">Planned cost</th></tr></thead>
          <tbody>{r.channels.map((c) => {
            const l = plan.launches.find((x) => x.channel === c.channel)!;
            return <tr key={c.channel}><td><i style={{ background: CHANNEL_COLOR[c.channel] }} />{CHANNELS[c.channel].label}</td><td className="muted">{l.externalId}</td><td className="num">{usd(c.spend)} of {usd(c.budget)}</td><td className="num">{int(c.impressions)}</td><td className="num">{int(c.clicks)}</td><td className="num">{int(c.registrations)}</td><td className="num">{c.cpr ? `$${c.cpr.toFixed(2)}` : "None yet"}</td><td className="num">${(plan.options.find((o) => o.channel === c.channel)?.cpr ?? 0).toFixed(2)}</td></tr>;
          })}</tbody>
          <tfoot><tr><td colSpan={2}>Total</td><td className="num">{usd(r.spend)}</td><td className="num">{int(r.channels.reduce((s, c) => s + c.impressions, 0))}</td><td className="num">{int(r.channels.reduce((s, c) => s + c.clicks, 0))}</td><td className="num">{int(r.registrations)}</td><td className="num">{r.registrations ? `$${(r.spend / r.registrations).toFixed(2)}` : ""}</td><td /></tr></tfoot>
        </table></div>
        <p className="hint">Launched {new Date(plan.launchedAt!).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}. The landing page and registration form went live with the campaigns.</p>
      </section>
    </>
  );
}

function Growth({ points, goal, totalDays }: { points: DayPoint[]; goal: number; totalDays: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 800, H = 250, L = 52, R = 16, T = 20, B = 30;
  const top = Math.max(goal, points.at(-1)!.registrations) * 1.1;
  const x = (d: number) => L + (d / totalDays) * (W - L - R);
  const y = (v: number) => H - B - (v / top) * (H - T - B);
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(p.day).toFixed(1)} ${y(p.registrations).toFixed(1)}`).join("");
  const at = points[Math.min(hover ?? points.length - 1, points.length - 1)];
  const left = x(at.day) > W * 0.7;
  return (
    <svg className="growth" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${int(points.at(-1)!.registrations)} registrations by day ${points.at(-1)!.day}, against a goal of ${int(goal)}`}
      onPointerMove={(e) => { const b = e.currentTarget.getBoundingClientRect(); setHover(Math.max(0, Math.round((((e.clientX - b.left) / b.width) * W - L) / (W - L - R) * totalDays))); }} onPointerLeave={() => setHover(null)}>
      {[0, 0.5].map((f) => <g key={f}><path d={`M${L} ${y(goal * f)}H${W - R}`} className="rule" /><text x={L - 8} y={y(goal * f) + 4} textAnchor="end">{int(Math.round(goal * f))}</text></g>)}
      <path d={`M${L} ${y(goal)}H${W - R}`} className="goal-rule" /><text x={L - 8} y={y(goal) + 4} textAnchor="end">{int(goal)}</text><text x={L + 6} y={y(goal) - 6} className="strong">Goal</text>
      {[0, Math.round(totalDays / 2), totalDays].map((d) => <text key={d} x={x(d)} y={H - 8} textAnchor={d === 0 ? "start" : d === totalDays ? "end" : "middle"}>{d === totalDays ? "Event day" : `Day ${d}`}</text>)}
      <path d={path} className="line" />
      <path d={`M${x(at.day)} ${T}V${H - B}`} className="cross" opacity={hover === null ? 0 : 1} />
      <circle cx={x(at.day)} cy={y(at.registrations)} r="5" className="dot" />
      <text x={x(at.day) + (left ? -10 : 10)} y={Math.min(y(at.registrations) + 20, H - B - 6)} textAnchor={left ? "end" : "start"} className="strong">Day {at.day}: {int(at.registrations)} for {usd(at.spend)}</text>
    </svg>
  );
}
