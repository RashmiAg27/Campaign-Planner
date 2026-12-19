import { useEffect, useRef, useState, type PointerEvent } from "react";
import { CHANNELS } from "../../shared/channels.ts";
import type { ChannelLive, Live, Plan } from "../../shared/types.ts";
import { api, CHANNEL_COLOR, int, usd } from "./api.ts";
import type { CardProps } from "./Chat.tsx";

/** Glides from one reading to the next, so the numbers keep moving between updates. */
function useGlide(target: number, ms = 1500) {
  const [value, setValue] = useState(target);
  const current = useRef(target);
  useEffect(() => {
    const from = current.current;
    if (from === target) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { current.current = target; setValue(target); return; }
    const start = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, (now - start) / ms);
      current.current = from + (target - from) * t;
      setValue(current.current);
      if (t < 1) frame = requestAnimationFrame(step);
    });
    // A slow or hidden page may not have finished. Catch up, so the figures never fall behind.
    return () => { cancelAnimationFrame(frame); current.current = target; };
  }, [target, ms]);
  return value;
}
const Count = ({ value, money }: { value: number; money?: boolean }) => { const v = useGlide(value); return <>{money ? usd(v) : int(Math.floor(v + 1e-6))}</>; };
const requestId = () => crypto.randomUUID();

export function LiveCard({ plan, live, run, busy }: CardProps & { live: Live }) {
  const top = Math.max(live.goal, live.projected, live.registrations) * 1.04;
  const s = live.suggestion;
  return (
    <section className="live" id="live" aria-label="Live results">
      <header>
        <p><b className={live.ended ? "" : "pulse"} /><strong>{live.ended ? "Finished" : "Live"}</strong>, day {live.day} of {live.totalDays}</p>
        <p className="muted">Simulated data, sped up so the whole run plays in minutes</p>
      </header>

      <div className="goal">
        <p><strong className="figure"><Count value={live.registrations} /></strong> of {int(live.goal)} registrations</p>
        <div className="track"><div className="fill" style={{ width: `${(live.registrations / top) * 100}%` }} />
          <div className="flag" style={{ left: `${(live.goal / top) * 100}%` }}><span>Goal</span></div>
          {!live.ended && live.progress > 0.03 && <div className="pace" style={{ left: `${(live.projected / top) * 100}%` }} title={`On pace for ${int(live.projected)}`} />}</div>
        {!live.ended && live.progress > 0.03 && <p className="muted">On pace for {int(live.projected)}</p>}
      </div>

      <dl className="kpis">
        <div><dt>People reached</dt><dd><Count value={live.reach} /></dd></div>
        <div><dt>Clicks</dt><dd><Count value={live.clicks} /></dd></div>
        <div><dt>Spent of {usd(live.budget)}</dt><dd><Count value={live.spend} money /></dd></div>
        <div><dt>Cost per registration</dt><dd>{live.registrations ? <Count value={live.spend / live.registrations} money /> : "None yet"}</dd></div>
      </dl>

      <div className="insight" aria-live="polite"><p>{live.insight}</p>
        {s && <button className="button" disabled={busy} onClick={() => run(() => api<Plan>("POST", `/plans/${plan.id}/shift`, { requestId: requestId(), ...s }), { said: `Move ${usd(s.amount)} from ${CHANNELS[s.from].label} to ${CHANNELS[s.to].label}` })}>Move {usd(s.amount)} from {CHANNELS[s.from].label} to {CHANNELS[s.to].label}</button>}
      </div>

      <h3>Registrations over time</h3>
      <Growth live={live} />

      <h3>By channel</h3>
      <ChannelRows plan={plan} live={live} run={run} busy={busy} />

      <div className="two">
        <div><h3>From seeing it to signing up</h3><Funnel live={live} /></div>
        <div><h3>Where they're from</h3><Bars rows={live.places.map((p) => ({ label: p.name, value: p.registrations }))} /></div>
      </div>

      {!live.ended && live.latest.length > 0 && <><h3>Latest sign-ups</h3><ul className="latest">{live.latest.map((l) => <li key={l.id}><i style={{ background: CHANNEL_COLOR[l.channel] }} />Someone in {l.place} signed up through {CHANNELS[l.channel].label}</li>)}</ul></>}
    </section>
  );
}

function ChannelRows({ plan, live, run, busy }: { plan: Plan; live: Live; run: CardProps["run"]; busy: boolean }) {
  const most = Math.max(1, ...live.channels.map((c) => c.registrations));
  const verdict = (c: ChannelLive) => {
    if (!c.cpr || c.registrations < 5) return "Too early to judge";
    const pct = Math.round((c.cpr / c.plannedCpr - 1) * 100);
    return pct === 0 ? "On plan" : `${Math.abs(pct)}% ${pct < 0 ? "under" : "over"} plan`;
  };
  return (
    <ul className="rows">{live.channels.map((c) => (
      <li key={c.channel} className={c.paused ? "paused" : ""}>
        <span>{CHANNELS[c.channel].label}</span>
        <div className="bar"><div style={{ width: `${(c.registrations / most) * 100}%`, background: CHANNEL_COLOR[c.channel] }} /></div>
        <strong className="num"><Count value={c.registrations} /></strong>
        <span className="muted">{c.cpr ? `${usd(c.cpr)} each. ` : ""}{c.paused ? "Paused" : verdict(c)}</span>
        {!live.ended && <button className="link" disabled={busy} aria-label={`${c.paused ? "Resume" : "Pause"} ${CHANNELS[c.channel].label}`} onClick={() => run(() => api<Plan>("POST", `/plans/${plan.id}/pause`, { requestId: requestId(), channel: c.channel, paused: !c.paused }), { said: `${c.paused ? "Resume" : "Pause"} ${CHANNELS[c.channel].label}` })}>{c.paused ? "Resume" : "Pause"}</button>}
      </li>
    ))}</ul>
  );
}

function Bars({ rows }: { rows: { label: string; value: number }[] }) {
  const most = Math.max(1, ...rows.map((r) => r.value));
  return <ul className="bars">{rows.map((r) => <li key={r.label}><span>{r.label}</span><div className="bar"><div style={{ width: `${(r.value / most) * 100}%` }} /></div><span className="num"><Count value={r.value} /></span></li>)}</ul>;
}

/** Each step is drawn to the power 0.3, because reach is thousands of times bigger than sign-ups. The share says the real drop. */
function Funnel({ live }: { live: Live }) {
  const steps = [["Saw it", live.reach], ["Clicked", live.clicks], ["Started the form", live.started], ["Registered", live.registrations]] as const;
  const share = (n: number, of: number) => { const p = of ? (n / of) * 100 : 0; return `${p < 10 ? p.toFixed(1) : Math.round(p)}%`; };
  return <ol className="funnel">{steps.map(([label, n], i) => <li key={label}><div style={{ width: `${Math.max(8, 100 * (n / Math.max(1, live.reach)) ** 0.3)}%` }} /><span>{label}</span><strong className="num"><Count value={n} /></strong><span className="muted">{i ? `${share(n, steps[i - 1][1])} of the step above` : "Bars aren't to scale"}</span></li>)}</ol>;
}

function Growth({ live }: { live: Live }) {
  const [hover, setHover] = useState<number | null>(null);
  // Drawn narrower on phones, so the labels stay readable.
  const W = innerWidth < 600 ? 360 : 680, H = 230, L = 50, R = 14, T = 22, B = 28;
  const top = Math.max(live.goal, live.projected, live.registrations) * 1.1;
  const x = (p: number) => L + p * (W - L - R);
  const y = (v: number) => H - B - (v / top) * (H - T - B);
  const { series, goal, totalDays } = live;
  const path = series.map((p, i) => `${i ? "L" : "M"}${x(p.progress).toFixed(1)} ${y(p.registrations).toFixed(1)}`).join("");
  const end = series.at(-1)!;
  const at = hover === null ? end : series.reduce((a, b) => (Math.abs(b.progress - hover) < Math.abs(a.progress - hover) ? b : a));
  const left = x(at.progress) > W * 0.72;
  // Sit under the rising forecast line, not on it.
  const forecastY = y(live.projected) + 18 + (100 * (y(end.registrations) - y(live.projected))) / Math.max(1, x(1) - x(end.progress));
  const day = (p: number) => Math.min(totalDays, Math.floor(p * totalDays) + 1);
  const move = (e: PointerEvent<SVGSVGElement>) => { const b = e.currentTarget.getBoundingClientRect(); setHover((((e.clientX - b.left) / b.width) * W - L) / (W - L - R)); };
  return (
    <svg className="growth" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${int(end.registrations)} registrations by day ${live.day}, against a goal of ${int(goal)}`} onPointerMove={move} onPointerLeave={() => setHover(null)}>
      {[0, 0.5].map((f) => <g key={f}><path d={`M${L} ${y(goal * f)}H${W - R}`} className="rule" /><text x={L - 8} y={y(goal * f) + 4} textAnchor="end">{int(Math.round(goal * f))}</text></g>)}
      <path d={`M${L} ${y(goal)}H${W - R}`} className="goal-rule" /><text x={L - 8} y={y(goal) + 4} textAnchor="end">{int(goal)}</text><text x={L + 6} y={y(goal) - 7} className="strong">Goal</text>
      <text x={L} y={H - 6}>Launch</text><text x={W - R} y={H - 6} textAnchor="end">Event day</text>
      {!live.ended && live.progress > 0.03 && <><path d={`M${x(end.progress)} ${y(end.registrations)}L${x(1)} ${y(live.projected)}`} className="forecast" />{live.progress < 0.6 && <text x={W - R} y={Math.min(forecastY, H - B - 8)} textAnchor="end">Forecast {int(live.projected)}</text>}</>}
      <path d={path} className="line" />
      {hover !== null && <path d={`M${x(at.progress)} ${T}V${H - B}`} className="cross" />}
      <circle cx={x(at.progress)} cy={y(at.registrations)} r="5" className="dot" />
      <text x={x(at.progress) + (left ? -10 : 10)} y={Math.min(y(at.registrations) + 20, H - B - 6)} textAnchor={left ? "end" : "start"} className="strong">Day {day(at.progress)}: {int(at.registrations)}</text>
    </svg>
  );
}
