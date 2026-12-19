import { useEffect, useState } from "react";
import type { AuditEntry } from "../../shared/types.ts";
import { api } from "./api.ts";

const words = (key: string) => key.replace(/([A-Z])/g, " $1").toLowerCase();
const show = (v: unknown): string => {
  if (v === undefined || v === null || v === "") return "nothing";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "number") return v.toLocaleString("en-US");
  const s = Array.isArray(v) ? (v.every((x) => typeof x === "string") ? v.join(", ") : `${v.length} fields`) : String(v);
  return s.length > 90 ? `${s.slice(0, 88)}…` : s;
};
function describe(detail: AuditEntry["detail"]) {
  if (!detail) return [];
  const { changes, ...rest } = detail as { changes?: Record<string, { from: unknown; to: unknown }> } & Record<string, unknown>;
  return [...Object.entries(changes ?? {}).map(([k, c]) => `${words(k)}: ${show(c.from)} changed to ${show(c.to)}`), ...Object.entries(rest).map(([k, v]) => `${words(k)}: ${show(v)}`)];
}

export function AuditLog({ planId, version }: { planId?: string; version?: string }) {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { api<AuditEntry[]>("GET", `/audit${planId ? `?planId=${planId}` : ""}`).then(setEntries, (e) => setError(e.message)); }, [planId, version]);
  return (
    <section className="audit">
      {!planId && <header className="page-head"><h1>Activity log</h1><p>Every approval, edit and launch, newest first. Entries can't be changed or deleted.</p></header>}
      {error && <p className="error">{error}</p>}
      {entries && !entries.length && <p>Nothing has happened yet. Create a plan to get started.</p>}
      {!!entries?.length && (
        <div className="table-wrap"><table className="compact">
          <thead><tr><th>Time</th><th>Person</th><th>Action</th><th>Details</th></tr></thead>
          <tbody>{entries.map((e) => (
            <tr key={e.id}><td className="nowrap">{new Date(e.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" })}</td><td className="nowrap">{e.userName}<br /><span className="muted">{e.role === "marketing" ? "Marketing" : "Advisor"}</span></td>
              <td><strong>{e.action}</strong><br />{e.target}</td><td className="details">{!planId && e.planTitle && e.planTitle !== e.target && <p>{e.planTitle}</p>}{describe(e.detail).map((d) => <p key={d} className="muted">{d}</p>)}</td></tr>
          ))}</tbody>
        </table></div>
      )}
    </section>
  );
}
