import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/instrument-sans";
import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { PlanSummary, User } from "../../shared/types.ts";
import { api, ApiError, go, type PlanView } from "./api.ts";
import { AuditLog } from "./Audit.tsx";
import { BriefStep } from "./Brief.tsx";
import { CampaignsStep } from "./Campaigns.tsx";
import { ChatPanel } from "./Chat.tsx";
import { DraftsStep } from "./Drafts.tsx";
import { LaunchStep, ResultsStep } from "./Launch.tsx";
import "./styles.css";

const STEPS = ["brief", "campaigns", "drafts", "launch", "results"] as const;
type Step = (typeof STEPS)[number];
const STEP_LABEL: Record<Step, string> = { brief: "Brief", campaigns: "Campaigns", drafts: "Drafts", launch: "Launch", results: "Results" };
const STATUS = { planning: "Planning", approved: "In drafts", launched: "Live" };

type Route = { page: "new" | "audit" } | { page: "plan"; id: string; step?: Step };
function readRoute(): Route {
  const [page, id, step] = location.hash.replace(/^#\/?/, "").split("/");
  if (page === "plan" && id) return { page: "plan", id, step: STEPS.find((s) => s === step) };
  return page === "audit" ? { page } : { page: "new" };
}

function canOpen(step: Step, plan: PlanView) {
  if (step === "drafts") return plan.status !== "planning";
  if (step === "launch") return plan.assets.length > 0;
  if (step === "results") return plan.status === "launched";
  return true;
}
const defaultStep = (plan: PlanView): Step => (plan.status === "launched" ? "results" : plan.status === "approved" ? "drafts" : "campaigns");

function App() {
  const [session, setSession] = useState<{ user: User | null; users: User[]; writer: string } | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => api<NonNullable<typeof session>>("GET", "/session").then(setSession, (e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  if (error) return <main className="gate"><h1>The planner didn't load</h1><p>{error}</p></main>;
  if (!session) return null;
  const signIn = async (userId: string) => { await api("POST", "/session", { userId }); load(); };
  const signOut = async () => { await api("DELETE", "/session"); load(); };
  if (!session.user) return <SignIn users={session.users} onPick={signIn} />;
  if (session.user.role !== "marketing") return <NoAccess user={session.user} onSignOut={signOut} />;
  return <Desk key={session.user.id} user={session.user} writer={session.writer} onSignOut={signOut} />;
}

function SignIn({ users, onPick }: { users: User[]; onPick: (id: string) => void }) {
  return (
    <main className="gate">
      <Mark />
      <h1>Turn an event brief into campaigns that are ready to launch</h1>
      <p>This is a demo with fictional people and data. Choose who you want to be.</p>
      <ul className="people">
        {users.map((u) => (
          <li key={u.id}>
            <button onClick={() => onPick(u.id)}><strong>{u.name}</strong><span>{u.title}</span><span className="muted">{u.role === "marketing" ? "Full access" : "No planner access"}</span></button>
          </li>
        ))}
      </ul>
    </main>
  );
}

function NoAccess({ user, onSignOut }: { user: User; onSignOut: () => void }) {
  return (
    <main className="gate">
      <Mark />
      <h1>The campaign planner is for Marketing</h1>
      <p>You're signed in as {user.name}, an admissions advisor. If you need a campaign for an event, ask Maya Torres at maya.torres@connected.example.edu.</p>
      <button className="button" onClick={onSignOut}>Switch person</button>
    </main>
  );
}

const Mark = () => (
  <div className="mark"><svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="6" fill="#3B2A8C" /><path d="M8 7l18 9-18 9z" fill="#FFC53D" /></svg><span>Connected University</span></div>
);

function Desk({ user, writer, onSignOut }: { user: User; writer: string; onSignOut: () => void }) {
  const [route, setRoute] = useState(readRoute);
  const [plans, setPlans] = useState<PlanSummary[]>([]);
  const [plan, setPlanState] = useState<PlanView | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [chatOpen, setChatOpen] = useState(() => innerWidth > 1280);

  const refreshList = useCallback(() => { api<PlanSummary[]>("GET", "/plans").then(setPlans, () => {}); }, []);
  const setPlan = useCallback((p: PlanView) => { setPlanState(p); refreshList(); }, [refreshList]);

  useEffect(() => {
    const onHash = () => { setRoute(readRoute()); setNotice(""); scrollTo(0, 0); };
    addEventListener("hashchange", onHash);
    refreshList();
    return () => removeEventListener("hashchange", onHash);
  }, [refreshList]);

  const planId = route.page === "plan" ? route.id : null;
  const reload = useCallback(async () => {
    if (!planId) return;
    try { setPlanState(await api("GET", `/plans/${planId}`)); } catch (e) { setPlanState(null); setNotice((e as Error).message); }
  }, [planId]);
  useEffect(() => { setPlanState((p) => (p?.id === planId ? p : null)); reload(); }, [planId, reload]);

  /** Runs one change at a time, shows what went wrong, and reloads if someone else got there first. */
  const run = useCallback(async (label: string, work: () => Promise<PlanView | void>): Promise<boolean> => {
    setBusy(label);
    setNotice("");
    try {
      const next = await work();
      if (next) setPlan(next);
      return true;
    } catch (e) {
      setNotice((e as Error).message);
      if (e instanceof ApiError && e.status === 409) await reload();
      if (e instanceof ApiError && e.status === 401) onSignOut();
      return false;
    } finally { setBusy(""); }
  }, [setPlan, reload, onSignOut]);

  const shown = plan && plan.id === planId ? plan : null;
  const step: Step = shown ? (route.page === "plan" && route.step && canOpen(route.step, shown) ? route.step : defaultStep(shown)) : "brief";
  const stepProps = shown && { plan: shown, run, busy };

  return (
    <div className={`desk ${chatOpen ? "with-chat" : ""}`}>
      <nav className="side" aria-label="Plans">
        <Mark />
        <a className="button primary" href="#/new">New plan</a>
        {!chatOpen && <button className="button" onClick={() => setChatOpen(true)}>Plan by chat</button>}
        <ul>
          {plans.map((p) => (
            <li key={p.id}><a href={`#/plan/${p.id}`} aria-current={p.id === planId ? "page" : undefined}>{p.title}<span className={`status ${p.status}`}>{STATUS[p.status]}</span></a></li>
          ))}
        </ul>
        <div className="side-foot">
          <a href="#/audit" aria-current={route.page === "audit" ? "page" : undefined}>Activity log</a>
          <p><strong>{user.name}</strong><br />{user.title}</p>
          <button className="link" onClick={onSignOut}>Switch person</button>
          <p className="muted">Copy written by {writer === "Templates" ? "templates" : writer}</p>
        </div>
      </nav>

      <main className="work">
        {shown && (
          <header className="plan-head">
            <h1>{shown.brief.title}</h1>
            <ol className="steps">
              {STEPS.map((s) => {
                const open = canOpen(s, shown);
                return <li key={s}>{open ? <a href={`#/plan/${shown.id}/${s}`} aria-current={s === step ? "step" : undefined}>{STEP_LABEL[s]}</a> : <span title="Finish the earlier steps first">{STEP_LABEL[s]}</span>}</li>;
              })}
            </ol>
          </header>
        )}
        {notice && <div className="notice" role="alert">{notice}<button className="link" onClick={() => setNotice("")}>Dismiss</button></div>}
        {route.page === "new" && <BriefStep plan={null} user={user} run={run} busy={busy} onDone={(p) => go(`plan/${p.id}/campaigns`)} />}
        {route.page === "audit" && <AuditLog />}
        {stepProps && step === "brief" && <BriefStep key={stepProps.plan.fingerprint} {...stepProps} user={user} onDone={(p) => go(`plan/${p.id}/campaigns`)} />}
        {stepProps && step === "campaigns" && <CampaignsStep {...stepProps} />}
        {stepProps && step === "drafts" && <DraftsStep key={stepProps.plan.id} {...stepProps} />}
        {stepProps && step === "launch" && <LaunchStep {...stepProps} />}
        {stepProps && step === "results" && <ResultsStep {...stepProps} />}
        {shown && <details className="plan-log"><summary>Activity on this plan</summary><AuditLog planId={shown.id} version={shown.fingerprint + (shown.results?.day ?? "")} /></details>}
      </main>

      {chatOpen && <ChatPanel plan={shown} run={run} onClose={() => setChatOpen(false)} onPlan={(id) => { refreshList(); if (id === planId) reload(); else go(`plan/${id}`); }} />}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
