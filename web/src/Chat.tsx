import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ChatAction, ChatMessage } from "../../shared/types.ts";
import { api, type PlanView } from "./api.ts";
import type { Run } from "./Brief.tsx";

const EXAMPLE = "Plan a webinar for the Online MBA on Jan 14 with $4,000";

export function ChatPanel({ plan, run, onClose, onPlan }: { plan: PlanView | null; run: Run; onClose: () => void; onPlan: (id: string) => void }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState("");
  const [waiting, setWaiting] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { api<ChatMessage[]>("GET", "/chat").then(setMessages, () => {}); }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [messages, waiting]);

  const note = (line: string) => setMessages((m) => [...m, { id: -Date.now(), from: "agent", text: line, action: null, planId: null }]);
  const send = async (message: string) => {
    if (!message.trim() || waiting) return;
    setText("");
    setWaiting(true);
    setMessages((m) => [...m, { id: -Date.now(), from: "user", text: message, action: null, planId: null }]);
    try {
      const reply = await api<{ messages: ChatMessage[]; planId: string | null }>("POST", "/chat", { message, planId: plan?.id ?? null });
      setMessages(reply.messages);
      if (reply.planId) onPlan(reply.planId);
    } catch (e) { note((e as Error).message); } finally { setWaiting(false); }
  };

  /** The button calls the same endpoints as the rest of the app, so every gate and check still applies. */
  const confirmAction = async (a: ChatAction) => {
    setWaiting(true);
    const ok = await run("chat", async () => {
      if (a.type === "launch") return api("POST", `/plans/${a.planId}/launch`, { fingerprint: a.fingerprint, confirm: true });
      if (a.type === "approve_plan") {
        await api("POST", `/plans/${a.planId}/approve`, { fingerprint: a.fingerprint });
        return api("POST", `/plans/${a.planId}/drafts`);
      }
      let latest!: PlanView;
      for (const asset of a.assets!) latest = await api("POST", `/assets/${asset.id}/approve`, { version: asset.version });
      return latest;
    });
    setWaiting(false);
    note(!ok ? "That didn't go through. The reason is at the top of the page." : a.type === "launch" ? "Launched. Results are in the Results step." : a.type === "approve_plan" ? "Plan approved, and the drafts are ready to review. Say “approve the drafts” when you've read them." : "Approved. Say “launch” when you're ready.");
    onPlan(a.planId);
  };

  const last = messages.at(-1);
  return (
    <aside className="chat" aria-label="Plan by chat">
      <header><h2>Plan by chat</h2><button className="link" onClick={onClose}>Close</button></header>
      <div className="messages" role="log">
        {!messages.length && <p className="hint">Describe an event in a sentence. You'll confirm every approval and launch yourself.<br /><button className="link" onClick={() => send(EXAMPLE)}>{EXAMPLE}</button></p>}
        {messages.map((m) => {
          const current = m === last && m.action && plan?.id === m.action.planId && plan.fingerprint === m.action.fingerprint;
          return (
            <div key={m.id} className={`message ${m.from}`}>
              <p>{m.text}</p>
              {current && <button className="button primary" disabled={waiting} onClick={() => confirmAction(m.action!)}>{m.action!.label}</button>}
            </div>
          );
        })}
        {waiting && <p className="hint">Working…</p>}
        <div ref={end} />
      </div>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); send(text); }}>
        <input aria-label="Message" value={text} onChange={(e) => setText(e.target.value)} placeholder={plan ? "Set Meta to $1,500" : "Plan a webinar…"} maxLength={1000} />
        <button className="button" disabled={waiting || !text.trim()}>Send</button>
      </form>
    </aside>
  );
}
