import { useEffect, useState } from "react";
import { APPROACH_IDS, APPROACHES, CHANNELS, STYLE_IDS, STYLES, THEME_IDS, THEMES } from "../../shared/channels.ts";
import { allocate, estimate, totals } from "../../shared/planning.ts";
import type { CampaignOption, StyleId } from "../../shared/types.ts";
import { api, CHANNEL_COLOR, go, int, usd, type PlanView } from "./api.ts";
import type { Run } from "./Brief.tsx";
import { GoalBar } from "./GoalBar.tsx";

export function CampaignsStep({ plan, run, busy }: { plan: PlanView; run: Run; busy: string }) {
  const { brief, options } = plan;
  const locked = plan.status !== "planning";
  const sum = totals(options);
  const over = sum.budget - brief.budget;
  const cprs = Object.fromEntries(options.map((o) => [o.channel, o.cpr]));
  const patch = (body: object) => run("plan", () => api("PATCH", `/plans/${plan.id}`, body));
  const patchOption = (o: CampaignOption, body: object) => run("option", () => api("PATCH", `/plans/${plan.id}/options/${o.id}`, body));
  const approve = async () => {
    const ok = await run("approve", async () => {
      await api("POST", `/plans/${plan.id}/approve`, { fingerprint: plan.fingerprint });
      return api("POST", `/plans/${plan.id}/drafts`);
    });
    if (ok) go(`plan/${plan.id}/drafts`);
  };

  return (
    <>
      <GoalBar label="estimated registrations" goal={brief.goal} parts={options.filter((o) => o.selected).map((o) => ({ channel: o.channel, value: estimate(o.budget, o.cpr) }))} />

      <fieldset disabled={locked || busy === "approve"} className="plain">
        <section>
          <h2>Choose an approach</h2>
          <div className="choices three" role="radiogroup" aria-label="Approach">
            {APPROACH_IDS.map((id) => {
              const t = totals(Object.values(allocate(brief, id, cprs)));
              return (
                <button key={id} type="button" role="radio" aria-checked={plan.approach === id} onClick={() => patch({ approach: id })}>
                  <strong>{APPROACHES[id].label}</strong><span>{APPROACHES[id].summary}</span>
                  <span className="figures">{usd(t.budget)} for about {int(t.registrations)}</span>
                </button>
              );
            })}
          </div>
          {plan.approach === "custom" && <p className="hint">You've adjusted the plan below. Choosing an approach resets the budgets.</p>}
        </section>

        <section>
          <h2>Pick the campaigns</h2>
          <div className="table-wrap">
            <table className="options">
              <thead><tr><th>Campaign</th><th>Audience and reason</th><th>Budget</th><th>Cost per registration</th><th>Estimate</th></tr></thead>
              <tbody>
                {options.map((o) => {
                  const spec = CHANNELS[o.channel];
                  const connected = brief.channels.includes(o.channel);
                  return (
                    <tr key={o.id} className={o.selected ? "" : "off"}>
                      <td><label className="pick"><input type="checkbox" checked={o.selected} disabled={!connected} onChange={(e) => patchOption(o, { selected: e.target.checked })} /><span><strong><i style={{ background: CHANNEL_COLOR[o.channel] }} />{spec.label}</strong>{connected ? spec.method : `${spec.tool} isn't connected`}<br />{spec.format}</span></label></td>
                      <td><strong>{o.audience}</strong><p>{o.reason}</p></td>
                      <td><NumberInput label={`${spec.label} budget`} value={o.budget} onCommit={(budget) => patchOption(o, { budget })} /></td>
                      <td><NumberInput label={`${spec.label} cost per registration`} value={o.cpr} decimal onCommit={(cpr) => patchOption(o, { cpr })} /></td>
                      <td className="num">{int(estimate(o.budget, o.cpr))}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot><tr><td colSpan={2}>{sum.count} selected</td><td className={over > 0 ? "short" : ""}>{usd(sum.budget)}</td><td /><td className="num">{int(sum.registrations)}</td></tr></tfoot>
            </table>
          </div>
          <p className={over > 0 ? "hint short" : "hint"}>{over > 0 ? `That's ${usd(over)} over your ${usd(brief.budget)} budget. Lower a budget or deselect a campaign.` : `${usd(-over)} of your ${usd(brief.budget)} budget is unspent. Costs per registration are planning assumptions, so replace them with your own.`}</p>
        </section>

        <section>
          <h2>Set the message and artwork</h2>
          <div className="choices four" role="radiogroup" aria-label="Message">
            {THEME_IDS.map((id) => <button key={id} type="button" role="radio" aria-checked={plan.theme === id} onClick={() => patch({ theme: id })}><strong>{THEMES[id].label}</strong><span>{THEMES[id].summary}</span></button>)}
          </div>
          <div className="choices three swatches" role="radiogroup" aria-label="Artwork">
            {STYLE_IDS.map((id) => <button key={id} type="button" role="radio" aria-checked={plan.style === id} onClick={() => patch({ style: id })}><StyleSketch id={id} /><strong>{STYLES[id].label}</strong></button>)}
          </div>
        </section>
      </fieldset>

      <div className="actions sticky">
        {!locked && <><button className="button primary" onClick={approve} disabled={!!busy || over > 0 || !sum.count}>{busy === "approve" ? "Writing drafts…" : "Approve plan and write drafts"}</button>
          <span className="muted">{sum.count} campaigns, {usd(sum.budget)}{sum.registrations < brief.goal && sum.count > 0 && `. This falls ${int(brief.goal - sum.registrations)} short of the goal`}</span></>}
        {plan.status === "approved" && <>
          {plan.assets.length ? <a className="button primary" href={`#/plan/${plan.id}/drafts`}>Review drafts</a> : <a className="button primary" href={`#/plan/${plan.id}/drafts`}>Go to drafts</a>}
          <button className="button" disabled={!!busy} onClick={() => confirm("Reopen this plan? Its drafts and their approvals will be discarded.") && run("reopen", () => api("POST", `/plans/${plan.id}/reopen`))}>Reopen plan</button>
          <span className="muted">Approved by {plan.approvedBy}</span></>}
        {plan.status === "launched" && <span className="muted">Approved by {plan.approvedBy}. This plan is live, so it can't change.</span>}
      </div>
    </>
  );
}

/** Saves when you leave the field or press Enter, not on each keystroke. */
function NumberInput({ value, onCommit, label, decimal }: { value: number; onCommit: (n: number) => void; label: string; decimal?: boolean }) {
  const format = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const [text, setText] = useState(format(value));
  useEffect(() => setText(format(value)), [value]);
  const commit = () => {
    const n = Number(text.replace(/[$,\s]/g, ""));
    if (!text.trim() || !Number.isFinite(n) || n < 0) return setText(format(value));
    const next = decimal ? Math.round(n * 100) / 100 : Math.round(n);
    if (next !== value) onCommit(next);
    setText(format(next));
  };
  return <span className="money"><input aria-label={label} inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} /></span>;
}

const StyleSketch = ({ id }: { id: StyleId }) => (
  <svg viewBox="0 0 120 48" aria-hidden="true">
    <rect width="120" height="48" fill="#3B2A8C" />
    {id === "campus" && <><circle cx="66" cy="17" r="13" fill="#FFC53D" />{[0, 1, 2, 3, 4].map((i) => <g key={i}><rect x={i * 24} y={[24, 16, 26, 20, 14][i]} width="24" height="34" fill={i % 2 ? "#EEEAFB" : "#6B4FD8"} /><path d={`M${i * 24 + 7} 48v-7a5 5 0 0 1 10 0v7z`} fill="#3B2A8C" /></g>)}</>}
    {id === "pennant" && <><path d="M0 3l92 8-92 8z" fill="#FFC53D" /><path d="M120 18l-78 7 78 7z" fill="#EEEAFB" /><path d="M0 31l84 7-84 7z" fill="#6B4FD8" /></>}
    {id === "network" && <><path d="M16 34L40 14 66 30 96 12 108 36 66 30M40 14L96 12" fill="none" stroke="#EEEAFB" strokeOpacity=".5" strokeWidth="1.5" />{[[16, 34, 5], [40, 14, 7], [66, 30, 9], [96, 12, 5], [108, 36, 6]].map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} fill={["#FFC53D", "#EEEAFB", "#6B4FD8"][i % 3]} />)}</>}
  </svg>
);
