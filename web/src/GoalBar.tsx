import { CHANNELS } from "../../shared/channels.ts";
import type { ChannelId } from "../../shared/types.ts";
import { CHANNEL_COLOR, int } from "./api.ts";

/** The plan at a glance: what each channel brings in, laid end to end against the goal. */
export function GoalBar({ parts, goal, label, running }: { parts: { channel: ChannelId; value: number }[]; goal: number; label: string; running?: boolean }) {
  const shown = parts.filter((p) => p.value > 0);
  const total = shown.reduce((s, p) => s + p.value, 0);
  const scale = Math.max(goal * 1.15, total * 1.02);
  const gap = total - goal;
  return (
    <section className="goal" aria-label={`${label}: ${int(total)} against a goal of ${int(goal)}`}>
      <p className="goal-line"><strong>{int(total)}</strong> {label}, <span className={gap >= 0 ? "good" : running ? "" : "short"}>{gap === 0 ? "exactly the goal" : running && gap < 0 ? `${int(-gap)} to go` : `${int(Math.abs(gap))} ${gap > 0 ? "over" : "short of"} the goal`}</span></p>
      <div className="track">
        {shown.map((p) => (
          <div key={p.channel} className="part" tabIndex={0} style={{ width: `${(p.value / scale) * 100}%`, background: CHANNEL_COLOR[p.channel] }}>
            <span className="tip">{CHANNELS[p.channel].label}: {int(p.value)}</span>
          </div>
        ))}
        <div className="flag" style={{ left: `${(goal / scale) * 100}%` }}><span>Goal {int(goal)}</span></div>
      </div>
      <ul className="legend">
        {shown.map((p) => <li key={p.channel}><i style={{ background: CHANNEL_COLOR[p.channel] }} />{CHANNELS[p.channel].label} <b>{int(p.value)}</b></li>)}
      </ul>
    </section>
  );
}
