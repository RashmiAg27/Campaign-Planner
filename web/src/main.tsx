import "@fontsource-variable/figtree";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { ChatSummary, ChatView, User } from "../../shared/types.ts";
import { api, go } from "./api.ts";
import { AuditLog } from "./Audit.tsx";
import { Icon, Mark } from "./Brand.tsx";
import { Chat } from "./Chat.tsx";
import "./styles.css";

interface Session { locked: boolean; user: User | null; users: User[]; ai: string | null }
const STATUS: Record<ChatSummary["status"], string> = { brief: "Brief", planning: "Planning", approved: "In drafts", launched: "Launched" };
const readRoute = () => {
  const [page, id] = location.hash.replace(/^#\/?/, "").split("/");
  // "live" is the full-screen dashboard for the same conversation.
  return page === "live" || page === "chat" ? { page, id } as const : { page: page === "log" ? "log" as const : "chat" as const, id: undefined };
};

function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => api<Session>("GET", "/session").then(setSession, (e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  const signOut = useCallback(async () => { await api("DELETE", "/session"); load(); }, [load]);
  if (error) return <main className="gate"><h1>The planner didn't load</h1><p>{error}</p></main>;
  if (!session) return null;
  const signIn = async (userId: string) => { history.replaceState(null, "", "#/"); await api("POST", "/session", { userId }); load(); };
  if (session.locked) return <Locked onOpen={load} />;
  if (!session.user) return <SignIn users={session.users} onPick={signIn} />;
  if (session.user.role !== "marketing") return <NoAccess user={session.user} onSignOut={signOut} />;
  return <Shell key={session.user.id} user={session.user} ai={session.ai} onSignOut={signOut} />;
}

function Locked({ onOpen }: { onOpen: () => Promise<void> }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const open = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try { await api("POST", "/unlock", { password }); await onOpen(); } catch (x) { setError((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <main className="gate">
      <Mark />
      <h1>Enter the password to open the demo</h1>
      <form className="unlock" onSubmit={open}>
        <label className="field">Password<input type="password" autoComplete="current-password" autoFocus required maxLength={200} value={password} aria-invalid={error ? true : undefined} aria-describedby="unlock-error" onChange={(e) => setPassword(e.target.value)} /></label>
        <button className="button primary" disabled={busy}>Open</button>
        <p id="unlock-error" role="alert">{error}</p>
      </form>
    </main>
  );
}

function SignIn({ users, onPick }: { users: User[]; onPick: (id: string) => void }) {
  return (
    <main className="gate">
      <Mark />
      <h1>Who's planning today?</h1>
      <ul className="people">
        {users.map((u) => <li key={u.id}><button onClick={() => onPick(u.id)}><b aria-hidden="true">{u.name.split(" ").map((w) => w[0]).join("")}</b><span><strong>{u.name}</strong>{u.title}</span></button></li>)}
      </ul>
      <p className="muted">This is a demo. The people and data are fictional.</p>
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

const linkTo = (c: ChatSummary) => `${c.status === "launched" ? "live" : "chat"}/${c.id}`;

function Shell({ user, ai, onSignOut }: { user: User; ai: string | null; onSignOut: () => void }) {
  const [route, setRoute] = useState(readRoute);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [error, setError] = useState("");
  const [strip, setStrip] = useState<ReactNode>(null);
  const menu = useRef<HTMLDetailsElement>(null);
  const starting = useRef(false);

  const refresh = useCallback(() => api<ChatSummary[]>("GET", "/chats").then((c) => { setChats(c); return c; }), []);
  const start = useCallback(async () => { go(`chat/${(await api<ChatView>("POST", "/chats")).id}`); }, []);

  useEffect(() => {
    const onHash = () => { setRoute(readRoute()); if (menu.current) menu.current.open = false; };
    const onClick = (e: MouseEvent) => { if (menu.current?.open && !menu.current.contains(e.target as Node)) menu.current.open = false; };
    addEventListener("hashchange", onHash);
    addEventListener("click", onClick);
    return () => { removeEventListener("hashchange", onHash); removeEventListener("click", onClick); };
  }, []);
  // With no conversation in the address, open the latest one, or begin the first.
  useEffect(() => {
    if (route.page === "log" || route.id || starting.current) return;
    starting.current = true;
    refresh().then((c) => (c.length ? go(linkTo(c[0])) : start())).catch((e) => setError(e.message)).finally(() => { starting.current = false; });
  }, [route, refresh, start]);

  return (
    <>
      <header className="top">
        <a href="#/" aria-label="Connected University, latest campaign"><Mark /></a>
        {route.page !== "log" && strip}
        <details className="menu" ref={menu} onToggle={(e) => { if (e.currentTarget.open) refresh().catch(() => {}); }}>
          <summary className="round" aria-label="Menu"><Icon name="menu" /></summary>
          <div>
            <button className="button primary" onClick={() => start().catch((e) => setError(e.message))}>New campaign</button>
            <ul>{chats.map((c) => <li key={c.id}><a href={`#/${linkTo(c)}`} aria-current={route.id === c.id ? "page" : undefined}>{c.title}<span className="muted">{STATUS[c.status]}</span></a></li>)}</ul>
            <a href="#/log">Activity log</a>
            <p className="muted">{ai ? `The assistant is ${ai}.` : "The assistant is working offline. Add a Claude or Gemini key to .env for full conversation."}</p>
            <p>{user.name} <button className="link" onClick={onSignOut}>Switch person</button></p>
          </div>
        </details>
      </header>
      {error && <p className="notice" role="alert">{error}</p>}
      {route.page === "log" ? <main className="page"><a href="#/">Back to your campaign</a><AuditLog /></main>
        : route.id && <Chat key={route.id} id={route.id} dash={route.page === "live"} ai={ai} onStrip={setStrip} onSignedOut={onSignOut} />}
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
