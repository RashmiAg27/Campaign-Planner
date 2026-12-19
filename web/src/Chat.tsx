import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { Card, ChatMessage, ChatView, Plan } from "../../shared/types.ts";
import { api, ApiError, int } from "./api.ts";
import { BriefCard, CampaignCard, ConceptsCard, ConfirmCard, DesignsCard, LaunchCard, QuestionCard } from "./Cards.tsx";
import { LiveCard } from "./Live.tsx";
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

export function Chat({ id, ai, onStrip, onSignedOut }: { id: string; ai: string | null; onStrip: (s: ReactNode) => void; onSignedOut: () => void }) {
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
  useEffect(() => {
    onStrip(live ? <a className="strip" href="#live" onClick={(e) => { e.preventDefault(); document.getElementById("live")?.scrollIntoView({ behavior: "smooth" }); }}><b className={live.ended ? "" : "pulse"} />{live.ended ? "Finished" : "Live"}: {int(live.registrations)} of {int(live.goal)}</a> : null);
    return () => onStrip(null);
  }, [live, onStrip]);

  const count = view?.messages.length ?? 0;
  useLayoutEffect(() => {
    if (!scrollNext.current || (!count && !pending)) return;
    scrollNext.current = false;
    latest.current?.scrollIntoView({ block: "start" });
  }, [count, pending]);

  if (!view) return <main className="thread">{error && <p className="notice" role="alert">{error}</p>}</main>;

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const message = text.trim();
    if (!message || pending) return;
    setText("");
    if (!(await run(() => api("POST", `/chats/${id}/messages`, { message }), { said: message, doing: "Thinking" }))) setText((t) => t || message);
  };
  const { messages, stage } = view;
  const lastSaid = messages.findLastIndex((m) => m.from === "user");

  return (
    <>
      <main className="thread">
        <ol className="messages" aria-live={isLive ? "off" : "polite"}>
          {messages.map((m, i) => (
            <li key={m.id} className={m.from} ref={!pending && i === Math.max(lastSaid, 0) ? latest : undefined}>
              <p>{m.text}</p>
              {m.card && <CardFor message={m} card={m.card} last={messages.findLastIndex((x) => x.card?.type === m.card!.type) === i} view={view} run={run} busy={!!pending} />}
            </li>
          ))}
          {pending?.said && <li className="user" ref={latest}><p>{pending.said}</p></li>}
          {pending && <li className="agent typing" ref={pending.said ? undefined : latest}><p>{pending.doing}<b /><b /><b /></p></li>}
        </ol>
      </main>
      <form className="composer" onSubmit={send}>
        {error && <p className="notice" role="alert">{error}<button type="button" className="link" onClick={() => setError("")}>Dismiss</button></p>}
        <div>
          <input aria-label="Message" autoComplete="off" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder={PLACEHOLDER[stage] ?? (stage === "ask:eventType" ? "Try “open day for undergraduates on March 6, 5,000 registrations, $1.3M”" : "Or type your answer")} />
          <button className="button primary" disabled={!!pending || !text.trim()}>Send</button>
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
    case "live": return plan.live ? <LiveCard {...props} live={plan.live} /> : null;
  }
  return <Fragment />;
}
