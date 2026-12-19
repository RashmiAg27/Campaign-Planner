import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { Card, ChatMessage, ChatView, Plan } from "../../shared/types.ts";
import { api, ApiError, go, int } from "./api.ts";
import { Icon, Ring } from "./Brand.tsx";
import { BriefCard, CampaignCard, ConceptsCard, ConfirmCard, DesignsCard, LaunchCard, QuestionCard } from "./Cards.tsx";
import { Dashboard } from "./Dashboard.tsx";
import { ReviewCard } from "./Review.tsx";

/**
 * Runs one change. A change to the conversation returns it whole. A change to the plan is followed
 * by a sync, so the agent can say what comes next. `said` shows as the person's own message.
 */
export type Run = (work: () => Promise<ChatView | Plan>, options?: { said?: string; doing?: string }) => Promise<boolean>;
export interface CardProps { view: ChatView; plan: Plan; run: Run; busy: boolean }

const PLACEHOLDER: Record<string, string> = {
  brief: "Or tell me what to change", concepts: "Ask about these, or say which one you like", campaign: "Try “add a webinar about housing”",
  designs: "Name a design, or ask for more", review: "Try “rewrite the email draft”", launch: "Ask anything, or say “launch”", live: "Try “which channel is doing best?”",
};

const ASKS = ["Which channel is doing best?", "Will we hit the goal?", "What should I do next?", "Where are people from?"];

export function Chat({ id, dash, ai, onStrip, onSignedOut }: { id: string; dash: boolean; ai: string | null; onStrip: (s: ReactNode) => void; onSignedOut: () => void }) {
  const [view, setView] = useState<ChatView | null>(null);
  const [pending, setPending] = useState<{ said?: string; doing: string } | null>(null);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const working = useRef(false);
  const latest = useRef<HTMLLIElement>(null);
  const scrollNext = useRef(true);

  const fail = useCallback((e: unknown) => {
    if (e instanceof ApiError && e.status === 401) return onSignedOut();
    setError((e as Error).message);
  }, [onSignedOut]);

  useEffect(() => { api<ChatView>("GET", `/chats/${id}`).then(setView, fail); }, [id, fail]);

  const run: Run = useCallback(async (work, { said, doing = "Working on it" } = {}) => {
    if (working.current) return false;
    working.current = true;
    setError("");
    setPending({ said, doing });
    scrollNext.current = !!said;
    try {
      let next = await work();
      if (!("messages" in next)) next = await api<ChatView>("POST", `/chats/${id}/sync`, said ? { note: said } : {});
      setView((before) => { if ((next as ChatView).messages.length > (before?.messages.length ?? 0)) scrollNext.current = true; return next as ChatView; });
      return true;
    } catch (e) {
      fail(e);
      if (e instanceof ApiError && e.status !== 401) await api<ChatView>("GET", `/chats/${id}`).then(setView, () => {});
      return false;
    } finally {
      working.current = false;
      setPending(null);
    }
  }, [id, fail]);

  // While a campaign is live, keep reading it. The server works out the numbers from the clock.
  const isLive = !!view?.plan?.live && !view.plan.live.ended;
  useEffect(() => {
    if (!isLive) return;
    const timer = setInterval(() => {
      if (working.current || document.hidden) return;
      api<ChatView>("POST", `/chats/${id}/sync`, {}).then((next) => { if (!working.current) setView(next); }, () => {});
    }, 1500);
    return () => clearInterval(timer);
  }, [isLive, id]);

  const live = view?.plan?.live;
  const launched = !!live;
  const showDash = dash && launched;
  const count = view?.messages.length ?? 0;

  // Launching opens the dashboard. A dashboard link for something not launched goes to the conversation.
  const wasLive = useRef<boolean | null>(null);
  const loaded = !!view;
  useEffect(() => {
    if (!loaded) return;
    if (launched && wasLive.current === false) go(`live/${id}`);
    if (!launched && dash) go(`chat/${id}`);
    wasLive.current = launched;
  }, [loaded, launched, dash, id]);
  // The dashboard shows only what was said since it opened.
  const [seen, setSeen] = useState(0);
  const counted = useRef(0);
  counted.current = count;
  useLayoutEffect(() => { setSeen(counted.current); if (showDash) scrollTo(0, 0); else scrollNext.current = true; }, [showDash]);

  useEffect(() => {
    onStrip(launched ? <nav className="segment" aria-label="View"><a href={`#/live/${id}`} aria-current={dash ? "page" : undefined}>Dashboard</a><a href={`#/chat/${id}`} aria-current={dash ? undefined : "page"}>Conversation</a></nav> : null);
    return () => onStrip(null);
  }, [launched, dash, id, onStrip]);

  useLayoutEffect(() => {
    if (showDash) return;
    if (!scrollNext.current || (!count && !pending)) return;
    scrollNext.current = false;
    latest.current?.scrollIntoView({ block: "start" });
  }, [count, pending, showDash]);

  if (!view) return <main className="thread">{error && <p className="notice" role="alert">{error}</p>}</main>;

  const say = async (message: string) => {
    if (!message || pending) return;
    setText("");
    if (!(await run(() => api("POST", `/chats/${id}/messages`, { message }), { said: message, doing: "Thinking" }))) setText((t) => t || message);
  };
  const send = (e: FormEvent) => { e.preventDefault(); say(text.trim()); };
  const { messages, stage } = view;
  const lastSaid = messages.findLastIndex((m) => m.from === "user");

  const typing = pending && <li className="agent typing" ref={pending.said ? undefined : latest}><span className="avatar"><Ring className="spin" /></span><p>{pending.doing}</p></li>;
  // On the dashboard, the latest exchange sits just above the chat bar.
  const fresh = pending?.said ? [] : messages.slice(Math.max(seen, lastSaid));
  const talking = showDash && (!!pending || fresh.length > 0);

  return (
    <>
      {showDash ? <Dashboard plan={view.plan!} live={live} run={run} busy={!!pending} /> : <main className="thread">
        <ol className="messages" aria-live={isLive ? "off" : "polite"}>
          {messages.map((m, i) => (
            <li key={m.id} className={m.from} ref={!pending && i === Math.max(lastSaid, 0) ? latest : undefined}>
              {m.from === "agent" && <span className="avatar"><Ring /></span>}
              <p>{m.text}</p>
              {m.card && <div className="attach"><CardFor message={m} card={m.card} last={messages.findLastIndex((x) => x.card?.type === m.card!.type) === i} view={view} run={run} busy={!!pending} /></div>}
            </li>
          ))}
          {pending?.said && <li className="user" ref={latest}><p>{pending.said}</p></li>}
          {typing}
        </ol>
      </main>}
      <form className={`composer ${showDash ? "docked" : ""}`} onSubmit={send}>
        {talking && <section className="tray" aria-label="Assistant" aria-live="polite">
          {!pending && <button type="button" className="round quiet" aria-label="Close" onClick={() => setSeen(count)}><Icon name="close" /></button>}
          <ol className="messages">
            {fresh.map((m) => <li key={m.id} className={m.from}>{m.from === "agent" && <span className="avatar"><Ring /></span>}<p>{m.text}</p>{m.card?.type === "confirm" && <div className="attach"><ConfirmCard card={m.card} message={m} view={view} run={run} busy={!!pending} /></div>}</li>)}
            {pending?.said && <li className="user"><p>{pending.said}</p></li>}
            {typing}
          </ol>
        </section>}
        {showDash && !talking && <div className="asks">{ASKS.map((q) => <button type="button" key={q} className="chip" onPointerDown={(e) => e.preventDefault()} onClick={() => say(q)}>{q}</button>)}</div>}
        {error && <p className="notice" role="alert">{error}<button type="button" className="link" onClick={() => setError("")}>Dismiss</button></p>}
        <div className="bar-in">
          <textarea aria-label="Message" rows={1} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); say(text.trim()); } }} placeholder={PLACEHOLDER[stage] ?? (stage === "ask:eventType" ? "Try “open day for undergraduates on March 6, 5,000 registrations, $1.3M”" : "Or type your answer")} />
          <button className="send" aria-label="Send" disabled={!!pending || !text.trim()}><Icon name="send" /></button>
        </div>
        {!ai && <small>Working offline with a simpler assistant. Add a Claude or Gemini key for full conversation.</small>}
      </form>
    </>
  );
}

/** Only the newest card of each kind stays usable, so there is never an old copy to act on by mistake. */
function CardFor({ message, card, last, view, run, busy }: { message: ChatMessage; card: Card; last: boolean; view: ChatView; run: Run; busy: boolean }) {
  const { plan, stage } = view;
  if (card.type === "confirm") return <ConfirmCard card={card} message={message} view={view} run={run} busy={busy} />;
  if (!last) return null;
  if (card.type === "question") return stage === `ask:${card.field}` ? <QuestionCard key={card.field} field={card.field} view={view} run={run} busy={busy} /> : null;
  if (card.type === "brief") return !plan || plan.status === "planning" ? <BriefCard view={view} run={run} busy={busy} /> : null;
  if (!plan) return null;
  const props = { view, plan, run, busy };
  switch (card.type) {
    case "concepts": return plan.status === "planning" ? <ConceptsCard {...props} /> : null;
    case "campaign": return plan.status === "planning" && plan.concept ? <CampaignCard {...props} /> : null;
    case "designs": return plan.status === "approved" ? <DesignsCard {...props} /> : null;
    case "review": return plan.assets.length ? <ReviewCard {...props} /> : null;
    case "launch": return stage === "launch" ? <LaunchCard {...props} /> : null;
    case "live": return plan.live ? <a className="live-link" href={`#/live/${view.id}`}><b className={plan.live.ended ? "" : "pulse"} /><span><strong>{int(plan.live.registrations)}</strong> of {int(plan.live.goal)} registrations</span><span className="button primary">Open dashboard</span></a> : null;
  }
  return <Fragment />;
}
