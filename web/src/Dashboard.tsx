import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { CHANNELS } from "../../shared/channels.ts";
import type { ChannelLive, Live, Plan } from "../../shared/types.ts";
import { api, CHANNEL_COLOR, int, usd } from "./api.ts";
import { Icon } from "./Brand.tsx";
import type { Run } from "./Chat.tsx";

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
      const t = Math.min(1, Math.max(0, (now - start) / ms));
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
const percent = (n: number, of: number) => { const p = of ? (n / of) * 100 : 0; return `${p > 0 && p < 10 ? p.toFixed(1) : Math.round(p)}%`; };
const short = (n: number) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : n >= 10_000 ? `${Math.round(n / 1000)}K` : int(Math.round(n)));

/** Charts are drawn at their real size, so text stays the same size on every screen. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current!;
    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    setWidth(el.clientWidth);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, width] as const;
}

const Panel = ({ title, span, aside, children }: { title: string; span: string; aside?: ReactNode; children: ReactNode }) => (
  <section className={`panel ${span}`}><header><h2>{title}</h2>{aside}</header>{children}</section>
);

export function Dashboard({ plan, live, run, busy }: { plan: Plan; live: Live; run: Run; busy: boolean }) {
  const [view, setView] = useState<"now" | "forecast">("now");
  const s = live.suggestion;
  const history = (key: "reach" | "clicks" | "spend") => live.series.map((p) => p[key]);
  const slices = (key: "registrations" | "spend") => live.channels.map((c) => ({ key: c.channel as string, label: CHANNELS[c.channel].label, color: CHANNEL_COLOR[c.channel], value: c[key] }));
  return (
    <main className="dash">
      <header className="dash-head">
        <h1>{plan.concept?.name ?? plan.brief.title}<span>{plan.brief.title}</span></h1>
        <p className="status"><b className={live.ended ? "" : "pulse"} />{live.ended ? "Finished" : `Live, day ${live.day} of ${live.totalDays}`}<span>Simulated data, sped up</span></p>
      </header>

      <div className="sheet">
      <div className="kpis">
        <Goal live={live} />
        <Kpi label="People reached" values={history("reach")}><Count value={live.reach} /></Kpi>
        <Kpi label="Clicks" values={history("clicks")}><Count value={live.clicks} /></Kpi>
        <Kpi label={`Spent of ${usd(live.budget)}`} values={history("spend")}><Count value={live.spend} money /></Kpi>
        <Kpi label="Cost per registration" values={live.series.filter((p) => p.registrations >= 10).map((p) => p.spend / p.registrations)}>{live.registrations ? <Count value={live.spend / live.registrations} money /> : "None yet"}</Kpi>
      </div>
      <section className="insight" aria-label="What stands out"><p>{live.insight}</p>
        {s && <button className="button slim" disabled={busy} onClick={() => run(() => api<Plan>("POST", `/plans/${plan.id}/shift`, { requestId: requestId(), ...s }), { said: `Move ${usd(s.amount)} from ${CHANNELS[s.from].label} to ${CHANNELS[s.to].label}` })}>Move {usd(s.amount)} from {CHANNELS[s.from].label} to {CHANNELS[s.to].label}</button>}
      </section>

      <Panel title="Registrations over time" span="w8" aside={
        <div className="segment" role="group" aria-label="Period"><button aria-pressed={view === "now"} onClick={() => setView("now")}>So far</button><button aria-pressed={view === "forecast"} onClick={() => setView("forecast")}>Forecast</button></div>}>
        {view === "now" ? <Lines live={live} /> : <Forecast live={live} />}
      </Panel>
      <Panel title="Where registrations come from" span="w4"><Donut slices={slices("registrations")} total={<Count value={live.registrations} />} caption="registrations" show={int} /></Panel>

      <Panel title="Channels" span="w8"><ChannelRows plan={plan} live={live} run={run} busy={busy} /></Panel>
      <Panel title="Where the money has gone" span="w4"><Donut slices={[...slices("spend"), { key: "left", label: "Not spent yet", color: "#dcd7ec", value: Math.max(0, live.budget - live.spend) }]} total={percent(live.spend, live.budget)} caption="of budget spent" show={usd} /></Panel>

      <Panel title="From seeing it to signing up" span="w4"><Funnel live={live} /></Panel>
      <Panel title="Where people are" span="w4"><Bars rows={live.places.map((p) => ({ label: p.name, value: p.registrations }))} /></Panel>
      <Panel title="Latest sign-ups" span="w4">
        {live.latest.length ? <ul className="latest">{live.latest.map((l) => <li key={l.id}><i style={{ background: CHANNEL_COLOR[l.channel] }} /><strong>{l.place}</strong><span>{CHANNELS[l.channel].label}</span></li>)}</ul> : <p className="muted">The first sign-ups will show up here.</p>}
      </Panel>
      </div>
    </main>
  );
}

/** The logo's ring, filling up as registrations come in. The gold dot leads the way. */
function Goal({ live }: { live: Live }) {
  const done = Math.min(1, live.registrations / live.goal);
  const R = 40, C = 2 * Math.PI * R;
  return (
    <div className="kpi goal">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r={R} className="dial-track" />
        <circle cx="50" cy="50" r={R} className="dial-fill" strokeDasharray={`${done * C} ${C}`} transform="rotate(-90 50 50)" />
        <g className="dial-dot" style={{ transform: `rotate(${done * 360}deg)` }}><circle cx="50" cy={50 - R} r="7" /></g>
      </svg>
      <div><span>Registrations</span><strong><Count value={live.registrations} /><em>of {int(live.goal)}</em></strong><small>{percent(live.registrations, live.goal)} of goal{!live.ended && live.progress >= 0.03 ? `, on pace for ${int(live.projected)}` : ""}</small></div>
    </div>
  );
}

function Kpi({ label, values, children }: { label: string; values: number[]; children: ReactNode }) {
  const W = 200, H = 40;
  const top = Math.max(...values, 0), low = Math.min(...values, top);
  const points = values.map((v, i) => `${((i / Math.max(1, values.length - 1)) * W).toFixed(1)} ${(H - 3 - ((v - low) / Math.max(1e-9, top - low)) * (H - 6)).toFixed(1)}`);
  return (
    <div className="kpi"><div><span>{label}</span><strong>{children}</strong></div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">{points.length > 1 && top > low && <><path d={`M${points.join("L")}L${W} ${H}L0 ${H}z`} className="spark-fill" /><path d={`M${points.join("L")}`} className="spark" /></>}</svg>
    </div>
  );
}

/** Round, whole-number gridlines that fit the data. */
function ticks(max: number) {
  const raw = max / 4, base = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 2.5, 5, 10].map((m) => m * base).find((m) => m >= raw && Number.isInteger(m)) ?? 1);
  return Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => i * step);
}

function Lines({ live }: { live: Live }) {
  const [ref, W] = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const H = 236, L = 44, R = 8, T = 12, B = 28;
  const { series, channels, totalDays } = live;
  const top = Math.max(6, ...channels.map((c) => c.registrations)) * 1.08;
  const x = (i: number) => L + (i / (series.length - 1)) * (W - L - R);
  const y = (v: number) => H - B - (v / top) * (H - T - B);
  const line = (n: number) => `M${series.map((p, i) => `${x(i).toFixed(1)} ${y(p.channels[n]).toFixed(1)}`).join("L")}`;
  const day = (p: number) => Math.min(totalDays, Math.floor(p * totalDays) + 1);
  const move = (e: PointerEvent<SVGSVGElement>) => { const b = e.currentTarget.getBoundingClientRect(); setAt(Math.round(Math.min(1, Math.max(0, (e.clientX - b.left - L) / (W - L - R))) * (series.length - 1))); };
  const step = (e: KeyboardEvent) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (by) { e.preventDefault(); setAt((i) => Math.min(series.length - 1, Math.max(0, (i ?? series.length - 1) + by))); }
  };
  const point = at === null ? null : series[at];
  return (
    <div className="plot" ref={ref}>
      <ul className="key">{channels.map((c) => <li key={c.channel}><i style={{ background: CHANNEL_COLOR[c.channel] }} />{CHANNELS[c.channel].label}</li>)}</ul>
      {W > 0 && <svg width={W} height={H} tabIndex={0} role="img" aria-label={`Registrations by channel since launch, ${int(live.registrations)} in all. Use the left and right arrow keys to read each day.`} onKeyDown={step} onBlur={() => setAt(null)} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
        {ticks(top).map((v) => <g key={v}><path d={`M${L} ${y(v)}H${W - R}`} className="rule" /><text x={L - 10} y={y(v) + 4} textAnchor="end">{short(v)}</text></g>)}
        {channels.map((c, n) => <path key={c.channel} d={line(n)} className="series" stroke={CHANNEL_COLOR[c.channel]} />)}
        <text x={L} y={H - 6}>Launch</text><text x={W - R} y={H - 6} textAnchor="end">{live.ended ? "Event day" : `Day ${live.day}`}</text>
        {at !== null && <path d={`M${x(at)} ${T}V${H - B}`} className="cross" />}
        {channels.map((c, n) => { const i = at ?? series.length - 1; return <circle key={c.channel} cx={x(i)} cy={y(series[i].channels[n])} r="4" className="end" fill={CHANNEL_COLOR[c.channel]} />; })}
      </svg>}
      {point && at !== null && <div className="tip" style={at > series.length / 2 ? { right: W - x(at) + 12 } : { left: x(at) + 12 }}>
        <strong>Day {day(point.progress)}: {int(point.registrations)} in all</strong>
        {channels.map((c, n) => <span key={c.channel}><i style={{ background: CHANNEL_COLOR[c.channel] }} />{CHANNELS[c.channel].label}<b>{int(point.channels[n])}</b></span>)}
      </div>}
    </div>
  );
}

function Forecast({ live }: { live: Live }) {
  const [ref, W] = useWidth();
  const H = 232, L = 52, R = 12, T = 30, B = 28;
  const top = Math.max(live.goal, live.projected, live.registrations) * 1.08;
  const x = (p: number) => L + p * (W - L - R);
  const y = (v: number) => H - B - (v / top) * (H - T - B);
  const end = live.series.at(-1)!;
  const path = live.series.map((p) => `${x(p.progress).toFixed(1)} ${y(p.registrations).toFixed(1)}`).join("L");
  const left = x(end.progress) > W * 0.65;
  const ready = !live.ended && live.progress >= 0.03;
  return (
    <div className="plot" ref={ref}>
      {W > 0 && <svg width={W} height={H} role="img" aria-label={`${int(live.registrations)} registrations by day ${live.day}, on pace for ${int(live.projected)} against a goal of ${int(live.goal)}`}>
        {[0, 0.5].map((f) => <g key={f}><path d={`M${L} ${y(live.goal * f)}H${W - R}`} className="rule" /><text x={L - 10} y={y(live.goal * f) + 4} textAnchor="end">{short(live.goal * f)}</text></g>)}
        <path d={`M${L} ${y(live.goal)}H${W - R}`} className="goal-rule" /><text x={L + 2} y={y(live.goal) - 9} className="strong">Goal: {int(live.goal)}</text>
        <path d={`M${path}L${x(end.progress)} ${y(0)}L${x(0)} ${y(0)}z`} className="spark-fill" />
        {ready && <><path d={`M${x(end.progress)} ${y(end.registrations)}L${x(1)} ${y(live.projected)}`} className="forecast" /><circle cx={x(1)} cy={y(live.projected)} r="5" className="dot" /></>}
        <path d={`M${path}`} className="line" /><circle cx={x(end.progress)} cy={y(end.registrations)} r="6" className="dot" />
        <text x={x(end.progress) + (left ? -12 : 12)} y={Math.min(y(end.registrations) + 22, H - B - 8)} textAnchor={left ? "end" : "start"} className="strong">Day {live.day}: {int(live.registrations)}</text>
        <text x={L} y={H - 6}>Launch</text><text x={W - R} y={H - 6} textAnchor="end">Event day</text>
      </svg>}
      {ready && <p className="muted">The dashed line leads to the forecast of {int(live.projected)}.</p>}
    </div>
  );
}

interface Slice { key: string; label: string; color: string; value: number }
function Donut({ slices, total, caption, show }: { slices: Slice[]; total: ReactNode; caption: string; show: (n: number) => string }) {
  const [on, setOn] = useState<string | null>(null);
  const sum = slices.reduce((s, c) => s + c.value, 0);
  const R = 76, C = 2 * Math.PI * R;
  let from = 0;
  const picked = slices.find((s) => s.key === on);
  const hover = (key: string) => ({ onPointerEnter: () => setOn(key), onPointerLeave: () => setOn(null) });
  return (
    <div className="donut">
      <div className="dial">
        <svg viewBox="0 0 180 180" aria-hidden="true">
          {!sum && <circle cx="90" cy="90" r={R} className="slice" stroke="#eeebf7" />}
          {sum > 0 && slices.map((s) => {
            const size = (s.value / sum) * C;
            const start = from;
            from += size;
            return <circle key={s.key} cx="90" cy="90" r={R} className={`slice ${on && on !== s.key ? "dim" : ""}`} stroke={s.color} strokeDasharray={`${Math.max(0, size - 2)} ${C}`} strokeDashoffset={-start} transform="rotate(-90 90 90)" {...hover(s.key)} />;
          })}
        </svg>
        <p>{picked ? <><strong>{percent(picked.value, sum)}</strong>{picked.label}</> : <><strong>{total}</strong>{caption}</>}</p>
      </div>
      <ul>{slices.map((s) => <li key={s.key} {...hover(s.key)}><i style={{ background: s.color }} /><span>{s.label}</span><strong>{show(Math.round(s.value))}</strong><span className="muted">{percent(s.value, sum)}</span></li>)}</ul>
    </div>
  );
}

function ChannelRows({ plan, live, run, busy }: { plan: Plan; live: Live; run: Run; busy: boolean }) {
  const verdict = (c: ChannelLive) => {
    if (c.paused) return <span className="pill">Paused</span>;
    if (!c.cpr || c.registrations < 5) return <span className="pill">Too early to judge</span>;
    const pct = Math.round((c.cpr / c.plannedCpr - 1) * 100);
    return pct === 0 ? <span className="pill">On plan</span> : <span className={`pill ${pct < 0 ? "under" : "over"}`}><Icon name={pct < 0 ? "down" : "up"} />{Math.abs(pct)}% {pct < 0 ? "under" : "over"} plan</span>;
  };
  return (
    <ul className="rows">{live.channels.map((c) => {
      const name = CHANNELS[c.channel].label;
      const color = CHANNEL_COLOR[c.channel];
      return (
        <li key={c.channel} className={c.paused ? "paused" : ""}>
          <span className="name"><i style={{ background: color }} />{name}</span>
          <strong className="sum"><Count value={c.registrations} /></strong>
          <span className="each">{c.cpr ? `${usd(c.cpr)} each` : ""}</span>
          <span className="spent"><span className="bar"><span style={{ width: `${Math.min(100, (c.spend / Math.max(1, c.budget)) * 100)}%`, background: color }} /></span><span className="muted">{usd(c.spend)} of {usd(c.budget)}</span></span>
          {verdict(c)}
          {!live.ended && <button className="round" disabled={busy} title={`${c.paused ? "Resume" : "Pause"} ${name}`} aria-label={`${c.paused ? "Resume" : "Pause"} ${name}`} onClick={() => run(() => api<Plan>("POST", `/plans/${plan.id}/pause`, { requestId: requestId(), channel: c.channel, paused: !c.paused }), { said: `${c.paused ? "Resume" : "Pause"} ${name}` })}><Icon name={c.paused ? "play" : "pause"} /></button>}
        </li>
      );
    })}</ul>
  );
}

function Bars({ rows }: { rows: { label: string; value: number }[] }) {
  const most = Math.max(1, ...rows.map((r) => r.value));
  return <ul className="bars">{rows.map((r) => <li key={r.label}><span>{r.label}</span><span className="bar"><span style={{ width: `${(r.value / most) * 100}%` }} /></span><strong><Count value={r.value} /></strong></li>)}</ul>;
}

/** Each step is drawn to the power 0.3, because reach is thousands of times bigger than sign-ups. The share says the real drop. */
function Funnel({ live }: { live: Live }) {
  const steps = [["Saw it", live.reach], ["Clicked", live.clicks], ["Started the form", live.started], ["Registered", live.registrations]] as const;
  return <ol className="funnel">{steps.map(([label, n], i) => <li key={label}><span>{label}</span><span className="muted">{i ? `${percent(n, steps[i - 1][1])} of the step above` : "Bars aren't to scale"}</span><strong><Count value={n} /></strong><div style={{ width: `${Math.max(4, 100 * (n / Math.max(1, live.reach)) ** 0.3)}%` }} /></li>)}</ol>;
}
