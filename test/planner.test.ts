import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { CHANNEL_IDS, CHANNELS, DESIGN_IDS } from "../shared/channels.ts";
import { checkAsset, findPromise } from "../shared/checks.ts";
import { eventInstant } from "../shared/dates.ts";
import { allocate, totals } from "../shared/planning.ts";
import type { Asset, Brief, ChannelId, Concept, FormContent, Launch } from "../shared/types.ts";
import { createApp } from "../server/app.ts";
import { readBrief } from "../server/agent/brief.ts";
import { ClaudeModel } from "../server/ai/claude.ts";
import { GeminiModel } from "../server/ai/gemini.ts";
import { createModel } from "../server/ai/index.ts";
import type { Conversation, Model } from "../server/ai/types.ts";
import { renderArt } from "../server/creative.ts";
import { openDb, type Db } from "../server/db.ts";
import { createGenerator, generate } from "../server/generators/index.ts";
import { templateGenerator } from "../server/generators/template.ts";
import { readLive } from "../server/simulate.ts";

const NOW = new Date("2026-12-19T15:00:00Z");
const brief: Brief = {
  eventType: "Webinar", program: "Online MBA", title: "Online MBA Evening Webinar", date: "2027-01-14", time: "18:00", timezone: "America/New_York",
  audience: "Working professionals", goal: 60, budget: 4000, channels: [...CHANNEL_IDS],
};

const RUN = 600_000;
let server: Server;
let db: Db;
let base: string;
let clock = NOW;
/** Swapped in by tests that need an AI. Null is the offline assistant. */
let ai: Model | null = null;
const swappable: Model = {
  name: "Claude",
  json: async (...args) => { if (!ai) throw new Error("Claude is off"); return ai.json(...args); },
  converse: async (c) => { if (!ai) throw new Error("Claude is off"); return ai.converse(c); },
};
let aiBase: string;
let aiServer: Server;
async function listen(model: Model | null, database: Db) {
  const s = createApp(database, model, () => clock, RUN).listen(0, "127.0.0.1");
  await new Promise((r) => s.once("listening", r));
  return { s, url: `http://127.0.0.1:${(s.address() as AddressInfo).port}/api` };
}
before(async () => {
  db = openDb(":memory:");
  ({ s: server, url: base } = await listen(null, db));
  ({ s: aiServer, url: aiBase } = await listen(swappable, openDb(":memory:")));
});
after(() => { for (const s of [server, aiServer]) { s.close(); s.closeAllConnections(); } });

type Call = (method: string, path: string, body?: unknown) => Promise<{ status: number; body: any }>;
const caller = (cookie = "", url = base): Call => async (method, path, body) => {
  const res = await fetch(url + path, { method, headers: { cookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text };
};
async function signIn(userId: string, url = base) {
  const res = await fetch(`${url}/session`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId }) });
  return caller(res.headers.get("set-cookie")!.split(";")[0], url);
}
async function withConcept(call: Call, overrides: Partial<Brief> = {}) {
  const { body: plan } = await call("POST", "/plans", { ...brief, ...overrides });
  return (await call("PUT", `/plans/${plan.id}/concept`, { conceptId: plan.concepts[0].id })).body;
}
async function withDrafts(call: Call, overrides: Partial<Brief> = {}) {
  const plan = await withConcept(call, overrides);
  await call("POST", `/plans/${plan.id}/approve`, { fingerprint: plan.fingerprint });
  await call("PUT", `/plans/${plan.id}/design`, { design: "campus" });
  return (await call("POST", `/plans/${plan.id}/drafts`)).body;
}
async function approveAll(call: Call, plan: any) {
  for (const a of plan.assets) assert.equal((await call("POST", `/assets/${a.id}/approve`, { version: a.version })).status, 200);
  return (await call("GET", `/plans/${plan.id}`)).body;
}
const ad = (plan: any, channel: string): Asset => plan.assets.find((a: Asset) => a.channel === channel);
async function launched(call: Call) {
  const plan = await approveAll(call, await withDrafts(call));
  return (await call("POST", `/plans/${plan.id}/launch`, { fingerprint: plan.fingerprint, confirm: true })).body;
}
const form = (plan: any): Asset => plan.assets.find((a: Asset) => a.type === "form");

describe("shared password", () => {
  const open = async (url: string, password: string, ip = "203.0.113.1") => fetch(`${url}/unlock`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip, "x-forwarded-proto": "https" }, body: JSON.stringify({ password }) });
  const withLock = async (password: string, work: (url: string) => Promise<void>) => {
    const s = createApp(openDb(":memory:"), null, () => clock, RUN, password).listen(0, "127.0.0.1");
    await new Promise((r) => s.once("listening", r));
    try { await work(`http://127.0.0.1:${(s.address() as AddressInfo).port}/api`); } finally { s.close(); s.closeAllConnections(); }
  };

  test("nothing works until the password is entered, including sign-in", () => withLock("correct horse battery", async (url) => {
    const anon = caller("", url);
    assert.deepEqual((await anon("GET", "/session")).body, { locked: true, user: null, users: [], ai: null });
    assert.equal((await anon("POST", "/session", { userId: "u_maya" })).status, 401);
    assert.equal((await anon("GET", "/plans")).status, 401);
    assert.equal((await caller("planner_door=guess", url)("GET", "/plans")).body.error, "Enter the password first.");
    assert.equal((await open(url, "wrong")).status, 401);
    const res = await open(url, "correct horse battery");
    assert.equal(res.status, 204);
    const set = res.headers.get("set-cookie")!;
    assert.match(set, /HttpOnly/); assert.match(set, /Secure/); assert.ok(!set.includes("horse"));
    const door = set.split(";")[0];
    const signed = await fetch(`${url}/session`, { method: "POST", headers: { cookie: door, "content-type": "application/json" }, body: JSON.stringify({ userId: "u_maya" }) });
    const session = signed.headers.get("set-cookie")!.split(";")[0];
    assert.equal((await caller(`${door}; ${session}`, url)("GET", "/plans")).status, 200);
    assert.equal((await caller(session, url)("GET", "/plans")).status, 401, "a session alone isn't enough");
  }));

  test("guessing is limited for each visitor", () => withLock("correct horse battery", async (url) => {
    for (let i = 0; i < 10; i++) assert.equal((await open(url, `guess ${i}`)).status, 401);
    assert.equal((await open(url, "correct horse battery")).status, 429);
    assert.equal((await open(url, "correct horse battery", "203.0.113.2")).status, 204);
  }));
});

describe("content checks", () => {
  const google = { headline1: "Online MBA", headline2: "Meet students", headline3: "Register", description1: "Join us.", description2: "It's free." };
  const check = (content: object) => checkAsset({ type: "ad", channel: "google_search", content: { ...google, ...content } });

  test("Google limits are exact: 30 and 90 pass, 31 and 91 fail", () => {
    assert.deepEqual(check({ headline1: "a".repeat(30), description1: "b".repeat(90) }), []);
    assert.deepEqual(check({ headline1: "a".repeat(31), description1: "b".repeat(91) }).map((i) => [i.field, i.rule]), [["headline1", "length"], ["description1", "length"]]);
  });

  test("promises of admission or outcomes are caught, even when disguised", () => {
    for (const text of ["Guaranteed admission!", "You will be admitted", "You'll get accepted", "You're in!", "100% job placement", "Land your dream job", "Double your salary", "Graduates will earn a higher salary",
      "guar\u200Banteed entry", "Guaranteed   admission", "You\u2019ll be accepted", "Not only guaranteed admission, but aid too", "Admission is automatic"]) {
      assert.ok(findPromise(text), `should block: ${text}`);
    }
  });

  test("honest copy is not flagged", () => {
    for (const text of ["Attending does not guarantee admission.", "We can't guarantee a place.", "Explore career paths", "You will receive a confirmation email", "Once you are admitted, housing opens", "Talk with our admissions team", "Learn how to apply for aid"]) {
      assert.equal(findPromise(text), null, `should allow: ${text}`);
    }
  });

  test("a form needs a real email-consent checkbox", async () => {
    const content = await templateGenerator.form({ brief, concept: (await templateGenerator.concepts(brief))[0], attempt: 0 });
    const rules = (c: FormContent) => checkAsset({ type: "form", channel: null, content: c }).map((i) => i.rule);
    assert.deepEqual(rules(content), []);
    assert.deepEqual(rules({ ...content, fields: content.fields.filter((f) => f.purpose !== "email_consent") }), ["consent"]);
    assert.deepEqual(rules({ ...content, fields: content.fields.map((f) => (f.purpose ? { ...f, label: "I agree to the terms" } : f)) }), ["consent"]);
  });

  test("every template passes the checks, for every message, channel and rewrite, with long inputs", async () => {
    const long = { ...brief, eventType: "Counseling session", program: "Undergraduate Admissions and Transfer", title: "Connected University Fall Open Day for Future Undergraduate Students", audience: "High school juniors and seniors".padEnd(190, " and friends") };
    for (const b of [brief, long]) for (const concept of await templateGenerator.concepts(b)) for (let attempt = 0; attempt < 6; attempt++) {
      const ctx = { brief: b, concept, attempt };
      const { theme } = concept;
      for (const words of [concept.name, concept.pitch, concept.strength, concept.offer, concept.eligibility, ...concept.items.flatMap((i) => [i.title, i.detail])]) assert.equal(findPromise(words), null, words);
      assert.deepEqual(checkAsset({ type: "brochure", channel: null, content: await templateGenerator.brochure(ctx) }), []);
      for (const channel of CHANNEL_IDS) assert.deepEqual(checkAsset({ type: "ad", channel, content: await templateGenerator.adCopy(ctx, channel) }), [], `${channel} ${theme} ${attempt}`);
      assert.deepEqual(checkAsset({ type: "landing_page", channel: null, content: await templateGenerator.landingPage(ctx) }), []);
      assert.deepEqual(checkAsset({ type: "form", channel: null, content: await templateGenerator.form(ctx) }), []);
    }
  });
});

describe("role access", () => {
  test("an advisor is refused on every planner route, and refused writes are logged", async () => {
    const maya = await signIn("u_maya");
    const jordan = await signIn("u_jordan");
    const plan = await withDrafts(maya);
    const asset = plan.assets[0];
    const routes: [string, string, unknown?][] = [
      ["GET", "/plans"], ["POST", "/plans", brief], ["GET", `/plans/${plan.id}`], ["PUT", `/plans/${plan.id}/concept`, { conceptId: "idea_1" }], ["PATCH", `/plans/${plan.id}/concept`, { name: "x" }], ["PUT", `/plans/${plan.id}/design`, { design: "mosaic" }], ["POST", `/plans/${plan.id}/more-designs`], ["GET", `/plans/${plan.id}/designs/mosaic`], ["PUT", `/plans/${plan.id}/brief`, brief],
      ["PATCH", `/plans/${plan.id}/options/${plan.options[0].id}`, { budget: 1 }], ["POST", `/plans/${plan.id}/approve`, { fingerprint: plan.fingerprint }], ["POST", `/plans/${plan.id}/reopen`],
      ["POST", `/plans/${plan.id}/drafts`], ["POST", `/plans/${plan.id}/launch`, { fingerprint: plan.fingerprint, confirm: true }], ["POST", `/plans/${plan.id}/shift`, { requestId: "a", from: "meta", to: "email", amount: 1 }], ["POST", `/plans/${plan.id}/pause`, { requestId: "a", channel: "meta", paused: true }],
      ["PUT", `/assets/${asset.id}`, { version: 1, content: asset.content }], ["POST", `/assets/${asset.id}/approve`, { version: 1 }], ["POST", `/assets/${asset.id}/regenerate`, { version: 1 }],
      ["GET", `/assets/${asset.id}/artwork.svg`], ["GET", "/audit"], ["GET", "/chats"], ["POST", "/chats"], ["POST", "/chats/x/messages", { message: "launch" }], ["POST", "/chats/x/confirm", { messageId: 1 }], ["POST", "/chats/x/sync", {}],
    ];
    for (const [method, path, body] of routes) assert.equal((await jordan(method, path, body)).status, 403, `${method} ${path}`);
    assert.equal((await maya("GET", `/plans/${plan.id}`)).body.fingerprint, plan.fingerprint);
    assert.ok((await maya("GET", "/audit")).body.some((e: any) => e.userName === "Jordan Lee" && e.action === "Access denied"));
  });

  test("signed-out and forged sessions are refused", async () => {
    assert.equal((await caller()("GET", "/plans")).status, 401);
    assert.equal((await caller("planner_session=u_maya")("GET", "/plans")).status, 401);
  });
});

describe("approval gates", () => {
  test("a plan over budget or with nothing selected can't be approved", async () => {
    const maya = await signIn("u_maya");
    let plan = await withConcept(maya);
    assert.ok(plan.options.length >= 4 && plan.options.length <= 6);
    plan = (await maya("PATCH", `/plans/${plan.id}/options/${plan.options[0].id}`, { budget: 5000, selected: true })).body;
    const over = await maya("POST", `/plans/${plan.id}/approve`, { fingerprint: plan.fingerprint });
    assert.equal(over.status, 422);
    assert.match(over.body.error, /over budget/);
    for (const o of plan.options) plan = (await maya("PATCH", `/plans/${plan.id}/options/${o.id}`, { selected: false })).body;
    assert.match((await maya("POST", `/plans/${plan.id}/approve`, { fingerprint: plan.fingerprint })).body.error, /at least one/);
  });

  test("drafts need an approved plan, and an approved plan is locked", async () => {
    const maya = await signIn("u_maya");
    const plan = await withConcept(maya);
    assert.equal((await maya("POST", `/plans/${plan.id}/drafts`)).status, 409);
    await maya("POST", `/plans/${plan.id}/approve`, { fingerprint: plan.fingerprint });
    assert.match((await maya("POST", `/plans/${plan.id}/drafts`)).body.error, /Choose a design/);
    assert.equal((await maya("PATCH", `/plans/${plan.id}/concept`, { name: "New name" })).status, 409);
    assert.equal((await maya("PATCH", `/plans/${plan.id}/options/${plan.options[0].id}`, { budget: 1 })).status, 409);
  });

  test("you can't approve a plan that changed after you reviewed it", async () => {
    const maya = await signIn("u_maya");
    const plan = await withConcept(maya);
    await maya("PATCH", `/plans/${plan.id}/options/${plan.options[0].id}`, { budget: 700 });
    assert.equal((await maya("POST", `/plans/${plan.id}/approve`, { fingerprint: plan.fingerprint })).status, 409);
  });

  test("the server blocks approval of copy that breaks a check, and logs why", async () => {
    const maya = await signIn("u_maya");
    const plan = await withDrafts(maya);
    const google = ad(plan, "google_search");
    const edited = await maya("PUT", `/assets/${google.id}`, { version: 1, content: { ...google.content, headline1: "x".repeat(31), description1: "Guaranteed admission" } });
    assert.equal(edited.status, 200);
    const refused = await maya("POST", `/assets/${google.id}/approve`, { version: 2 });
    assert.equal(refused.status, 422);
    assert.deepEqual(refused.body.issues.map((i: any) => i.rule), ["length", "promise"]);
    const f = form(plan);
    const content = f.content as FormContent;
    await maya("PUT", `/assets/${f.id}`, { version: 1, content: { ...content, fields: content.fields.filter((x) => !x.purpose) } });
    assert.equal((await maya("POST", `/assets/${f.id}/approve`, { version: 2 })).body.issues[0].rule, "consent");
    assert.equal((await maya("GET", `/audit?planId=${plan.id}`)).body.filter((e: any) => e.action === "Approval blocked").length, 2);
  });

  test("editing or regenerating an approved asset removes its approval, and stale approvals fail", async () => {
    const maya = await signIn("u_maya");
    let plan = await withDrafts(maya);
    const email = ad(plan, "email");
    await maya("POST", `/assets/${email.id}/approve`, { version: 1 });
    plan = (await maya("PUT", `/assets/${email.id}`, { version: 1, content: { ...email.content, subject: "New subject" } })).body;
    assert.equal(ad(plan, "email").status, "draft");
    assert.equal((await maya("POST", `/assets/${email.id}/approve`, { version: 1 })).status, 409);
    await maya("POST", `/assets/${email.id}/approve`, { version: 2 });
    plan = (await maya("POST", `/assets/${email.id}/regenerate`, { version: 2 })).body;
    assert.equal(ad(plan, "email").status, "draft");
    assert.notDeepEqual(ad(plan, "email").content, email.content);
  });
});

describe("launch", () => {
  test("launch waits for every approval, needs confirmation, and happens once", async () => {
    const maya = await signIn("u_maya");
    let plan = await withDrafts(maya);
    const go = (body: object) => maya("POST", `/plans/${plan.id}/launch`, body);
    for (const a of plan.assets.slice(1)) await maya("POST", `/assets/${a.id}/approve`, { version: 1 });
    plan = (await maya("GET", `/plans/${plan.id}`)).body;
    const early = await go({ fingerprint: plan.fingerprint, confirm: true });
    assert.equal(early.status, 409);
    assert.match(early.body.error, /waiting for approval/);
    plan = await approveAll(maya, plan);
    assert.equal((await go({ fingerprint: plan.fingerprint })).status, 422);
    const live = await go({ fingerprint: plan.fingerprint, confirm: true });
    assert.equal(live.status, 200);
    assert.deepEqual(live.body.launches.map((l: any) => l.channel), plan.options.filter((o: any) => o.selected).map((o: any) => o.channel));
    assert.equal((await go({ fingerprint: live.body.fingerprint, confirm: true })).status, 409);
    assert.equal((await maya("PUT", `/assets/${plan.assets[0].id}`, { version: 1, content: plan.assets[0].content })).status, 409);
  });

  test("the checks run again at launch, even if an asset was marked approved some other way", async () => {
    const maya = await signIn("u_maya");
    let plan = await approveAll(maya, await withDrafts(maya));
    const email = ad(plan, "email");
    db.prepare("UPDATE assets SET content = ? WHERE id = ?").run(JSON.stringify({ ...email.content, subject: "Guaranteed admission" }), email.id);
    plan = (await maya("GET", `/plans/${plan.id}`)).body;
    const res = await maya("POST", `/plans/${plan.id}/launch`, { fingerprint: plan.fingerprint, confirm: true });
    assert.equal(res.status, 409);
    assert.match(res.body.error, /promises/);
  });

  test("approvals, edits and launches are logged with user, time and action, and can't be altered", async () => {
    const sam = await signIn("u_sam");
    let plan = await withDrafts(sam);
    const email = ad(plan, "email");
    plan = (await sam("PUT", `/assets/${email.id}`, { version: 1, content: { ...email.content, subject: "Join us" } })).body;
    plan = await approveAll(sam, plan);
    await sam("POST", `/plans/${plan.id}/launch`, { fingerprint: plan.fingerprint, confirm: true });
    const log = (await sam("GET", `/audit?planId=${plan.id}`)).body;
    for (const action of ["Approved plan", "Edited asset", "Approved asset", "Launched plan"]) {
      const entry = log.find((e: any) => e.action === action);
      assert.equal(entry?.userName, "Sam Whitfield", action);
      assert.equal(entry.at, NOW.toISOString());
    }
    assert.equal(log.find((e: any) => e.action === "Edited asset").detail.changes.subject.to, "Join us");
    assert.throws(() => db.exec("UPDATE audit SET user_name = 'x'"), /append-only/);
    assert.throws(() => db.exec("DELETE FROM audit"), /append-only/);
  });
});

describe("planning", () => {
  test("allocations stay inside the budget, and don't spend what the goal doesn't need", () => {
    for (const approach of ["balanced", "reach", "low_cost"] as const) {
      assert.ok(totals(Object.values(allocate(brief, approach))).budget <= brief.budget);
      const big = totals(Object.values(allocate({ ...brief, program: "Undergraduate Admissions", goal: 5000, budget: 1_300_000 }, approach)));
      assert.ok(big.registrations >= 5000, `${approach} reaches the goal`);
      assert.ok(big.budget < 1_300_000 / 2, `${approach} leaves budget unspent`);
    }
  });
  test("channels without a connected tool get no budget and can't be selected", async () => {
    const maya = await signIn("u_maya");
    const { body: plan } = await maya("POST", "/plans", { ...brief, channels: ["email", "meta"] });
    const linkedin = plan.options.find((o: any) => o.channel === "linkedin");
    assert.equal(linkedin.selected, false);
    assert.match((await maya("PATCH", `/plans/${plan.id}/options/${linkedin.id}`, { selected: true })).body.error, /isn't connected/);
  });
  test("event times respect the time zone, including daylight saving", () => {
    assert.equal(eventInstant({ date: "2027-01-14", time: "18:00", timezone: "America/New_York" }).toISOString(), "2027-01-14T23:00:00.000Z");
    assert.equal(eventInstant({ date: "2027-07-14", time: "18:00", timezone: "America/New_York" }).toISOString(), "2027-07-14T22:00:00.000Z");
  });
  test("past events and bad briefs are refused", async () => {
    const maya = await signIn("u_maya");
    for (const bad of [{ date: "2026-12-01" }, { date: "2027-02-30" }, { goal: 0 }, { budget: -5 }, { title: " " }]) assert.equal((await maya("POST", "/plans", { ...brief, ...bad })).status, 422, JSON.stringify(bad));
  });
});

describe("campaigns and designs", () => {
  test("campaigns differ in what they include, and every one includes the event itself", async () => {
    const maya = await signIn("u_maya");
    const { body: plan } = await maya("POST", "/plans", brief);
    const concepts: Concept[] = plan.concepts;
    assert.ok(concepts.length >= 3);
    for (const c of concepts) {
      assert.ok(c.items.some((i) => i.title === brief.title) && c.items.length >= 3 && c.offer && c.eligibility, c.name);
    }
    assert.equal(new Set(concepts.map((c) => c.items.map((i) => i.title).join())).size, concepts.length);
    assert.match((await maya("POST", `/plans/${plan.id}/approve`, { fingerprint: plan.fingerprint })).body.error, /Choose a campaign/);
  });
  test("a campaign can be changed, but not approved while it makes a promise", async () => {
    const maya = await signIn("u_maya");
    let plan = await withConcept(maya);
    plan = (await maya("PATCH", `/plans/${plan.id}/concept`, { add: { kind: "webinar", title: "Housing explained", detail: "With the housing team" } })).body;
    assert.ok(plan.concept.items.some((i: any) => i.title === "Housing explained"));
    plan = (await maya("PATCH", `/plans/${plan.id}/concept`, { remove: plan.concept.items[0].id, offer: "Guaranteed admission for everyone" })).body;
    const refused = await maya("POST", `/plans/${plan.id}/approve`, { fingerprint: plan.fingerprint });
    assert.equal(refused.status, 422);
    assert.match(refused.body.error, /promises/);
  });
  test("a brochure is drafted only when the campaign includes one", async () => {
    const maya = await signIn("u_maya");
    const has = (p: any) => p.assets.some((a: Asset) => a.type === "brochure");
    assert.ok(has(await withDrafts(maya)));
    let plan = await withConcept(maya);
    plan = (await maya("PATCH", `/plans/${plan.id}/concept`, { remove: plan.concept.items.find((i: any) => i.kind === "brochure").id })).body;
    await maya("POST", `/plans/${plan.id}/approve`, { fingerprint: plan.fingerprint });
    await maya("PUT", `/plans/${plan.id}/design`, { design: "sunrise" });
    assert.equal(has((await maya("POST", `/plans/${plan.id}/drafts`)).body), false);
  });
  test("changing the design withdraws approval from drafts with artwork, and only those", async () => {
    const maya = await signIn("u_maya");
    let plan = await approveAll(maya, await withDrafts(maya));
    plan = (await maya("PUT", `/plans/${plan.id}/design`, { design: "mosaic" })).body;
    assert.deepEqual(plan.assets.filter((a: Asset) => a.status === "approved").map((a: Asset) => a.channel ?? a.type).sort(), ["form", "google_search"]);
  });
  test("designs are distinct, repeatable and safe to show", () => {
    const art = (design: (typeof DESIGN_IDS)[number], round = 0) => renderArt({ design, round, headline: '<script>"&', detail: "d", cta: "Go", width: 1080, height: 1080, seed: 3 });
    assert.equal(new Set(DESIGN_IDS.flatMap((d) => [art(d), art(d, 1)])).size, DESIGN_IDS.length * 2);
    assert.equal(art("campus"), art("campus"));
    assert.ok(!art("campus").includes("<script"));
  });
});

describe("live results", () => {
  test("numbers move with the clock, never fall, and stop at the event", async () => {
    const maya = await signIn("u_maya");
    const plan = await launched(maya);
    let last = plan.live;
    assert.equal(last.registrations, 0);
    try {
      for (const share of [0.1, 0.3, 0.31, 0.6, 1, 2]) {
        clock = new Date(NOW.getTime() + share * RUN);
        const { live } = (await maya("GET", `/plans/${plan.id}`)).body;
        for (const key of ["registrations", "spend", "reach", "clicks"]) assert.ok(live[key] >= last[key], `${key} at ${share}`);
        assert.equal(live.registrations, live.channels.reduce((s: number, c: any) => s + c.registrations, 0));
        assert.equal(live.registrations, live.places.reduce((s: number, p: any) => s + p.registrations, 0));
        const end = live.series.at(-1);
        assert.deepEqual([end.registrations, end.clicks, end.reach], [live.registrations, live.clicks, live.reach]);
        assert.deepEqual(end.channels, live.channels.map((c: any) => c.registrations));
        assert.ok(live.spend <= live.budget + 0.01);
        assert.deepEqual((await maya("GET", `/plans/${plan.id}`)).body.live, live, "a reload shows the same numbers");
        last = live;
      }
      assert.ok(last.ended && last.registrations > 0 && Math.abs(last.spend - last.budget) < 0.01);
      assert.equal((await maya("POST", `/plans/${plan.id}/pause`, { requestId: "late", channel: "meta", paused: true })).status, 409);
    } finally { clock = NOW; }
  });
  test("moving budget keeps the total, changes the forecast, respects what's left, and happens once", async () => {
    const maya = await signIn("u_maya");
    const plan = await launched(maya);
    const shift = (body: object) => maya("POST", `/plans/${plan.id}/shift`, { requestId: "one", from: "meta", to: "email", amount: 100, ...body });
    try {
      clock = new Date(NOW.getTime() + 0.4 * RUN);
      const before = (await maya("GET", `/plans/${plan.id}`)).body.live;
      const channel = (live: any, id: ChannelId) => live.channels.find((c: any) => c.channel === id);
      assert.equal((await shift({ amount: 1_000_000 })).status, 422);
      const { live } = (await shift({})).body;
      assert.equal(live.budget, before.budget);
      assert.equal(live.registrations, before.registrations, "what already happened doesn't change");
      assert.ok(channel(live, "email").projected > channel(before, "email").projected);
      assert.ok(channel(live, "meta").projected < channel(before, "meta").projected);
      assert.equal((await shift({})).status, 409);
      await maya("POST", `/plans/${plan.id}/pause`, { requestId: "two", channel: "linkedin", paused: true });
      clock = new Date(NOW.getTime() + 0.8 * RUN);
      const later = (await maya("GET", `/plans/${plan.id}`)).body.live;
      assert.equal(channel(later, "linkedin").spend, channel(live, "linkedin").spend);
      assert.ok(channel(later, "meta").spend > channel(live, "meta").spend);
      assert.ok((await maya("GET", `/audit?planId=${plan.id}`)).body.some((e: any) => e.action === "Moved live budget"));
    } finally { clock = NOW; }
  });
  test("a suggested move is always one that can be made", () => {
    for (let n = 0; n < 60; n++) {
      const launches: Launch[] = CHANNEL_IDS.map((c) => ({ id: `l${n}${c}`, channel: c, externalId: "", budget: 6000, target: Math.floor(6000 / CHANNELS[c].cpr), launchedAt: NOW.toISOString(), url: "" }));
      const live = readLive({ brief, launches, adjustments: [], now: new Date(NOW.getTime() + 0.5 * RUN), runMs: RUN });
      const s = live.suggestion;
      if (!s) continue;
      const from = live.channels.find((c) => c.channel === s.from)!;
      assert.ok(s.from !== s.to && s.amount <= from.budget - from.spend);
    }
  });
});

describe("the conversation", () => {
  const last = (view: any) => view.messages.at(-1);
  test("reads a brief from plain language, and a bare answer to the current question", () => {
    const big = readBrief("Open day for undergraduates on March 6 2027 with $1.3M and 5,000 registrations", NOW);
    assert.deepEqual(big, { eventType: "Open day", program: "Undergraduate Admissions", date: "2027-03-06", budget: 1_300_000, goal: 5000 });
    assert.deepEqual(readBrief("a webinar for the Online MBA on Jan 14 at 6:30pm, $4k", NOW), { eventType: "Webinar", program: "Online MBA", date: "2027-01-14", time: "18:30", budget: 4000 });
    assert.deepEqual(readBrief("5,000", NOW, "goal"), { goal: 5000 });
    assert.deepEqual(readBrief("about 20k", NOW, "budget"), { budget: 20_000 });
    assert.deepEqual(readBrief("everything except LinkedIn", NOW, "channels").channels, CHANNEL_IDS.filter((c) => c !== "linkedin"));
    assert.deepEqual(readBrief("what do you suggest?", NOW, "goal"), {});
  });

  test("goes from a sentence to a live campaign, with a button before every approval and launch", async () => {
    const maya = await signIn("u_maya");
    let { body: view } = await maya("POST", "/chats");
    const id = view.id;
    const say = async (message: string) => (view = (await maya("POST", `/chats/${id}/messages`, { message })).body);
    const press = async () => { const { status, body } = await maya("POST", `/chats/${id}/confirm`, { messageId: last(view).id }); assert.equal(status, 200, body.error); return (view = body); };
    assert.deepEqual(last(view).card, { type: "question", field: "eventType" });
    await say("A webinar for the Online MBA on Jan 14 with $4,000 and 60 registrations");
    assert.deepEqual(last(view).card, { type: "question", field: "audience" });
    view = (await maya("POST", `/chats/${id}/answer`, { patch: { audience: "Working professionals" }, label: "Working professionals" })).body;
    assert.deepEqual(last(view).card, { type: "question", field: "channels" });
    await say("all of them");
    assert.equal(last(view).card.type, "brief");
    await say("show me campaigns");
    assert.equal(last(view).card.type, "concepts");
    await say("the second one");
    assert.equal(view.plan.concept.id, "idea_2");
    const { offer } = view.plan.concept;
    await say("what does the offer include?");
    assert.equal(view.plan.concept.offer, offer, "a question changes nothing");
    assert.ok(last(view).text.includes(offer));
    await say("add a webinar about employer support");
    assert.ok(view.plan.concept.items.some((i: any) => i.title === "Employer support"));
    await say("approve it");
    assert.deepEqual([last(view).card.type, view.plan.status], ["confirm", "planning"]);
    await press();
    assert.deepEqual([last(view).card.type, view.plan.status], ["designs", "approved"]);
    await say("mosaic please");
    assert.equal(last(view).card.type, "review");
    await say("launch it");
    assert.equal(last(view).card, null);
    assert.match(last(view).text, /waiting for approval/);
    await say("approve the drafts");
    assert.ok(view.plan.assets.every((a: Asset) => a.status === "draft"));
    await press();
    await say("launch it");
    assert.deepEqual([last(view).card.type, view.plan.status], ["confirm", "approved"]);
    const button = last(view).id;
    await press();
    assert.deepEqual([last(view).card.type, view.plan.status], ["live", "launched"]);
    assert.equal((await maya("POST", `/chats/${id}/confirm`, { messageId: button })).status, 409);
    try {
      clock = new Date(NOW.getTime() + 0.5 * RUN);
      view = (await maya("POST", `/chats/${id}/sync`, {})).body;
      assert.match(last(view).text, /^Halfway/);
      const count = view.messages.length;
      assert.equal((await maya("POST", `/chats/${id}/sync`, {})).body.messages.length, count, "an update is posted once");
      await say("how much have we spent?");
      assert.ok(last(view).text.includes(`$${Math.round(view.plan.live.spend).toLocaleString("en-US")}`));
      await say("write me a poem");
      assert.match(last(view).text, /can't answer that offline/);
      await say("pause email");
      assert.equal(view.plan.live.channels.find((c: any) => c.channel === "email").paused, false);
      await press();
      assert.equal(view.plan.live.channels.find((c: any) => c.channel === "email").paused, true);
    } finally { clock = NOW; }
  });

  test("a confirm button stops working if the campaign changed after it was shown", async () => {
    const maya = await signIn("u_maya");
    let { body: view } = await maya("POST", "/chats");
    await maya("POST", `/chats/${view.id}/answer`, { patch: brief, label: "All of it" });
    view = (await maya("POST", `/chats/${view.id}/campaigns`)).body;
    await maya("PUT", `/plans/${view.plan.id}/concept`, { conceptId: "idea_1" });
    view = (await maya("POST", `/chats/${view.id}/messages`, { message: "approve" })).body;
    await maya("PATCH", `/plans/${view.plan.id}/concept`, { offer: "Something else" });
    assert.equal((await maya("POST", `/chats/${view.id}/confirm`, { messageId: last(view).id })).status, 409);
  });

  test("past dates are refused, and conversations are private", async () => {
    const maya = await signIn("u_maya");
    const { body: view } = await maya("POST", "/chats");
    assert.equal((await maya("POST", `/chats/${view.id}/answer`, { patch: { date: "2026-01-01" }, label: "Jan 1" })).status, 422);
    assert.equal((await (await signIn("u_sam"))("GET", `/chats/${view.id}`)).status, 404);
  });
});

describe("with an AI", () => {
  const scripted = (converse: (c: Conversation) => Promise<string>): Model => ({ name: "Claude", json: async () => { throw new Error("Claude is off"); }, converse });
  const start = async () => {
    const maya = await signIn("u_maya", aiBase);
    const { body: view } = await maya("POST", "/chats");
    await maya("POST", `/chats/${view.id}/answer`, { patch: brief, label: "All of it" });
    const { body } = await maya("POST", `/chats/${view.id}/campaigns`);
    return { maya, id: view.id, say: async (message: string) => (await maya("POST", `/chats/${view.id}/messages`, { message })).body, plan: body.plan };
  };

  test("the AI changes the campaign through tools, but can't approve it", async () => {
    const { say } = await start();
    const results: any[] = [];
    ai = scripted(async ({ run, turns }) => {
      assert.match(turns.at(-1)!.text, /<state>/);
      for (const [tool, input] of [["choose_campaign", { id: "idea_1" }], ["edit_campaign", { offer: "Coffee with an alum" }], ["approve_plan", {}], ["set_channel", { channel: "fax" }], ["ask_to_confirm", { action: "approve_campaign" }]] as const) results.push(JSON.parse(await run(tool, input)));
      return "I've set the offer. Press the button when you're ready.";
    });
    const view = await say("Go with the first and offer coffee with an alum, then approve it");
    assert.deepEqual(results.map((r) => r.ok), [true, true, false, false, true]);
    assert.deepEqual([view.plan.concept.offer, view.plan.status], ["Coffee with an alum", "planning"]);
    assert.equal(view.messages.at(-1).card.type, "confirm");
  });
  test("if the AI fails before doing anything, the offline assistant answers. If it fails halfway, nothing is repeated", async () => {
    const { say } = await start();
    ai = scripted(async () => { throw new Error("secret internal detail"); });
    let view = await say("the first one");
    assert.equal(view.plan.concept.id, "idea_1");
    assert.match(view.messages.at(-1).text, /couldn't use Claude/);
    assert.ok(!view.messages.at(-1).text.includes("secret"));
    ai = scripted(async ({ run }) => { await run("edit_campaign", { add: [{ kind: "webinar", title: "Only once", detail: "d" }] }); throw new Error("dropped"); });
    view = await say("add a webinar called Only once");
    assert.equal(view.plan.concept.items.filter((i: any) => i.title === "Only once").length, 1);
  });
  test("Claude and Gemini run the same loop: call a tool, return its result, then answer", async () => {
    const turns = [{ from: "agent" as const, text: "Hi" }, { from: "user" as const, text: "Pause email" }];
    const { TOOL_SPECS: tools } = await import("../server/agent/tools.ts");
    const calls: unknown[] = [];
    const conversation: Conversation = { system: "s", turns, tools, run: async (...args) => { calls.push(args); return "done"; } };
    const sent: any[] = [];
    const claude = new ClaudeModel({ messages: { create: async (body: any) => {
      sent.push(structuredClone(body));
      return sent.length === 1 ? { stop_reason: "tool_use", content: [{ type: "thinking", thinking: "", signature: "x" }, { type: "tool_use", id: "t1", name: "more_designs", input: {} }] } : { stop_reason: "end_turn", content: [{ type: "text", text: "Answer" }] };
    } } } as any);
    assert.equal(await claude.converse(conversation), "Answer");
    assert.equal(sent[0].messages[0].role, "user");
    assert.equal(sent[1].messages[1].content[0].type, "thinking");
    assert.deepEqual(sent[1].messages[2].content, [{ type: "tool_result", tool_use_id: "t1", content: "done" }]);
    for (const t of sent[0].tools) assert.equal(t.input_schema.type, "object", t.name);

    const asked: any[] = [];
    const content = { role: "model", parts: [{ functionCall: { id: "g1", name: "more_designs", args: {} }, thoughtSignature: "y" }] };
    const gemini = new GeminiModel({ models: { generateContent: async (body: any) => {
      asked.push(structuredClone(body));
      return asked.length === 1 ? { functionCalls: [content.parts[0].functionCall], candidates: [{ content }] } : { text: "Answer" };
    } } } as any, "test");
    assert.equal(await gemini.converse(conversation), "Answer");
    assert.deepEqual(asked[1].contents.slice(1), [content, { role: "user", parts: [{ functionResponse: { id: "g1", name: "more_designs", response: { output: "done" } } }] }]);
    assert.equal(calls.length, 2);
  });
});

describe("text providers", () => {
  test("the provider follows the keys, and no key means offline", () => {
    assert.equal(createModel({}), null);
    assert.equal(createModel({ AI_PROVIDER: "gemini" }), null);
    assert.equal(createModel({ ANTHROPIC_API_KEY: "test", AI_PROVIDER: "offline" }), null);
    assert.equal(createModel({ ANTHROPIC_API_KEY: "test", GEMINI_API_KEY: "test" })?.name, "Claude");
    assert.equal(createModel({ GEMINI_API_KEY: "test" })?.name, "Gemini");
    assert.equal(createGenerator(null).name, "Templates");
  });
  test("Gemini is called on v1beta, where its current models are", async (t) => {
    let url = "";
    t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
      url = String(input instanceof Request ? input.url : input);
      return Response.json({ candidates: [{ content: { role: "model", parts: [{ text: "Hello" }] } }] });
    });
    assert.equal(await createModel({ GEMINI_API_KEY: "test" })!.converse({ system: "", turns: [{ from: "user", text: "Hi" }], tools: [], run: async () => "" }), "Hello");
    assert.match(url, /\/v1beta\/models\/gemini-flash-latest:generateContent/);
  });
  test("when Gemini's main model is busy the backup answers, and a bad key is not retried", async (t) => {
    t.mock.method(console, "warn", () => {});
    const asked: string[] = [];
    let status = 503;
    t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
      const model = /models\/([^:]+):/.exec(String(input instanceof Request ? input.url : input))![1];
      asked.push(model);
      return model === "gemini-flash-latest" ? Response.json({ error: { code: status, message: "no" } }, { status })
        : Response.json({ candidates: [{ content: { role: "model", parts: [{ text: "Hello" }] } }] });
    });
    const talk = { system: "", turns: [{ from: "user" as const, text: "Hi" }], tools: [], run: async () => "" };
    const busy = createModel({ GEMINI_API_KEY: "test" })!;
    assert.equal(await busy.converse(talk), "Hello");
    assert.equal(await busy.converse(talk), "Hello");
    assert.deepEqual(asked.splice(0), ["gemini-flash-latest", "gemini-flash-lite-latest", "gemini-flash-lite-latest"]);
    status = 403;
    await assert.rejects(createModel({ GEMINI_API_KEY: "test" })!.converse(talk));
    assert.deepEqual(asked, ["gemini-flash-latest"]);
  });
  test("a campaign's drafts are written in one request, each in its own place", async () => {
    let requests = 0;
    const copy = (fields: { key: string }[], text: string) => Object.fromEntries(fields.map((f) => [f.key, text]));
    const field = { id: "same", label: "Email", type: "email", required: true, purpose: "none", choices: [] };
    const reply = { email: copy(CHANNELS.email.fields, "An email"), meta: copy(CHANNELS.meta.fields, "An ad"), form: { title: "T", intro: "I", submitLabel: "S", thankYou: "Y", fields: [field, { ...field, type: "checkbox", purpose: "email_consent" }] } };
    const generator = createGenerator({ name: "Gemini", json: async (_s, _p, schema) => { requests++; return schema.parse(reply) as any; }, converse: async () => "" });
    const ctx = { brief, concept: (await templateGenerator.concepts(brief))[0], attempt: 0 };
    const { value, by } = await generate(generator, (g) => g.drafts(ctx, [{ type: "ad", channel: "meta" }, { type: "ad", channel: "email" }, { type: "form", channel: null }]));
    assert.deepEqual([requests, by], [1, "Gemini"]);
    assert.deepEqual(value.slice(0, 2), [reply.meta, reply.email]);
    assert.deepEqual((value[2] as any).fields.map((f: any) => [f.id, f.purpose]), [["field_1", undefined], ["field_2", "email_consent"]]);
  });
  test("an AI draft is used, and a refusal falls back to templates", async () => {
    const copy = Object.fromEntries(CHANNELS.google_search.fields.map((f) => [f.key, "From the model"]));
    const fake = (reply: object) => createGenerator(new ClaudeModel({ messages: { parse: async () => reply } } as any));
    const ctx = { brief, concept: (await templateGenerator.concepts(brief))[0], attempt: 0 };
    const ok = await generate(fake({ stop_reason: "end_turn", parsed_output: copy }), (g) => g.adCopy(ctx, "google_search"));
    assert.deepEqual([ok.by, ok.value.headline1], ["Claude", "From the model"]);
    const refused = await generate(fake({ stop_reason: "refusal", parsed_output: null }), (g) => g.adCopy(ctx, "google_search"));
    assert.match(refused.by, /Templates, because Claude/);
  });
});
