import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { CHANNEL_IDS, CHANNELS, THEME_IDS } from "../shared/channels.ts";
import { checkAsset, findPromise } from "../shared/checks.ts";
import { eventInstant } from "../shared/dates.ts";
import { allocate, totals } from "../shared/planning.ts";
import type { Asset, Brief, FormContent } from "../shared/types.ts";
import { createApp } from "../server/app.ts";
import { parseBrief } from "../server/chat.ts";
import { openDb, type Db } from "../server/db.ts";
import { ClaudeGenerator } from "../server/generators/claude.ts";
import { createGenerator, generate } from "../server/generators/index.ts";
import { templateGenerator } from "../server/generators/template.ts";

const NOW = new Date("2026-12-19T15:00:00Z");
const brief: Brief = {
  eventType: "Webinar", program: "Online MBA", title: "Online MBA Evening Webinar", date: "2027-01-14", time: "18:00", timezone: "America/New_York",
  audience: "Working professionals", goal: 60, budget: 4000, channels: [...CHANNEL_IDS],
};

let server: Server;
let db: Db;
let base: string;
before(async () => {
  db = openDb(":memory:");
  server = createApp(db, templateGenerator, () => NOW).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
after(() => { server.close(); server.closeAllConnections(); });

type Call = (method: string, path: string, body?: unknown) => Promise<{ status: number; body: any }>;
const caller = (cookie = ""): Call => async (method, path, body) => {
  const res = await fetch(base + path, { method, headers: { cookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text };
};
async function signIn(userId: string) {
  const res = await fetch(`${base}/session`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId }) });
  return caller(res.headers.get("set-cookie")!.split(";")[0]);
}
async function withDrafts(call: Call, overrides: Partial<Brief> = {}) {
  const { body: plan } = await call("POST", "/plans", { ...brief, ...overrides });
  await call("POST", `/plans/${plan.id}/approve`, { fingerprint: plan.fingerprint });
  return (await call("POST", `/plans/${plan.id}/drafts`)).body;
}
async function approveAll(call: Call, plan: any) {
  for (const a of plan.assets) assert.equal((await call("POST", `/assets/${a.id}/approve`, { version: a.version })).status, 200);
  return (await call("GET", `/plans/${plan.id}`)).body;
}
const ad = (plan: any, channel: string): Asset => plan.assets.find((a: Asset) => a.channel === channel);
const form = (plan: any): Asset => plan.assets.find((a: Asset) => a.type === "form");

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
    const content = await templateGenerator.form({ brief, theme: "stories", attempt: 0 });
    const rules = (c: FormContent) => checkAsset({ type: "form", channel: null, content: c }).map((i) => i.rule);
    assert.deepEqual(rules(content), []);
    assert.deepEqual(rules({ ...content, fields: content.fields.filter((f) => f.purpose !== "email_consent") }), ["consent"]);
    assert.deepEqual(rules({ ...content, fields: content.fields.map((f) => (f.purpose ? { ...f, label: "I agree to the terms" } : f)) }), ["consent"]);
  });

  test("every template passes the checks, for every message, channel and rewrite, with long inputs", async () => {
    const long = { ...brief, eventType: "Counseling session", program: "Undergraduate Admissions and Transfer", title: "Connected University Fall Open Day for Future Undergraduate Students", audience: "High school juniors and seniors".padEnd(190, " and friends") };
    for (const b of [brief, long]) for (const theme of THEME_IDS) for (let attempt = 0; attempt < 6; attempt++) {
      const ctx = { brief: b, theme, attempt };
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
      ["GET", "/plans"], ["POST", "/plans", brief], ["GET", `/plans/${plan.id}`], ["PATCH", `/plans/${plan.id}`, { theme: "careers" }], ["PUT", `/plans/${plan.id}/brief`, brief],
      ["PATCH", `/plans/${plan.id}/options/${plan.options[0].id}`, { budget: 1 }], ["POST", `/plans/${plan.id}/approve`, { fingerprint: plan.fingerprint }], ["POST", `/plans/${plan.id}/reopen`],
      ["POST", `/plans/${plan.id}/drafts`], ["POST", `/plans/${plan.id}/launch`, { fingerprint: plan.fingerprint, confirm: true }], ["POST", `/plans/${plan.id}/advance`, { days: 1 }],
      ["PUT", `/assets/${asset.id}`, { version: 1, content: asset.content }], ["POST", `/assets/${asset.id}/approve`, { version: 1 }], ["POST", `/assets/${asset.id}/regenerate`, { version: 1 }],
      ["GET", `/assets/${asset.id}/artwork.svg`], ["GET", "/audit"], ["GET", "/chat"], ["POST", "/chat", { message: "launch", planId: plan.id }],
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
    let { body: plan } = await maya("POST", "/plans", brief);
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
    const { body: plan } = await maya("POST", "/plans", brief);
    assert.equal((await maya("POST", `/plans/${plan.id}/drafts`)).status, 409);
    await maya("POST", `/plans/${plan.id}/approve`, { fingerprint: plan.fingerprint });
    assert.equal((await maya("PATCH", `/plans/${plan.id}/options/${plan.options[0].id}`, { budget: 1 })).status, 409);
  });

  test("you can't approve a plan that changed after you reviewed it", async () => {
    const maya = await signIn("u_maya");
    const { body: plan } = await maya("POST", "/plans", brief);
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

    const done = (await maya("POST", `/plans/${plan.id}/advance`, { days: 90 })).body.results;
    assert.equal(done.day, done.totalDays);
    assert.equal(done.registrations, done.channels.reduce((s: number, c: any) => s + c.registrations, 0));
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

describe("chat", () => {
  test("reads the brief from plain language", () => {
    const parsed = parseBrief("Plan a webinar for the Online MBA on Jan 14 with $4,000", NOW);
    assert.ok("brief" in parsed);
    assert.deepEqual([parsed.brief.eventType, parsed.brief.program, parsed.brief.date, parsed.brief.budget], ["Webinar", "Online MBA", "2027-01-14", 4000]);
    assert.ok(totals(Object.values(allocate(parsed.brief, "balanced"))).registrations >= parsed.brief.goal, "the assumed goal is affordable");
    const big = parseBrief("Plan an open day for undergraduate admissions on March 6 2027 with $1.3M and 5,000 registrations", NOW);
    assert.ok("brief" in big);
    assert.deepEqual([big.brief.budget, big.brief.goal, big.brief.date], [1_300_000, 5000, "2027-03-06"]);
  });
  test("never approves or launches by itself: it only offers a button", async () => {
    const maya = await signIn("u_maya");
    const say = async (message: string, planId: string | null) => (await maya("POST", "/chat", { message, planId })).body;
    const planned = await say("Plan a webinar for the Online MBA on Jan 14 with $4,000", null);
    assert.equal(planned.messages.at(-1).action.type, "approve_plan");
    await say("approve the plan", planned.planId);
    let plan = (await maya("GET", `/plans/${planned.planId}`)).body;
    assert.equal(plan.status, "planning");
    await maya("POST", `/plans/${plan.id}/approve`, { fingerprint: planned.messages.at(-1).action.fingerprint });
    plan = (await maya("POST", `/plans/${plan.id}/drafts`)).body;
    assert.equal((await say("launch it", plan.id)).messages.at(-1).action, null);
    await approveAll(maya, plan);
    const offer = (await say("launch it", plan.id)).messages.at(-1);
    assert.equal(offer.action.type, "launch");
    assert.equal((await maya("GET", `/plans/${plan.id}`)).body.status, "approved");
  });
});

describe("text providers", () => {
  test("templates are the default, and a missing key falls back to them", () => {
    assert.equal(createGenerator({}).name, "Templates");
    assert.equal(createGenerator({ TEXT_PROVIDER: "claude" }).name, "Templates");
    assert.equal(createGenerator({ TEXT_PROVIDER: "claude", ANTHROPIC_API_KEY: "test" }).name, "Claude");
  });
  test("a Claude reply is used, and a refusal or failure falls back to templates", async () => {
    const copy = Object.fromEntries(CHANNELS.google_search.fields.map((f) => [f.key, "From the model"]));
    const fake = (reply: object) => new ClaudeGenerator({ messages: { parse: async () => reply } } as any);
    const ctx = { brief, theme: "stories" as const, attempt: 0 };
    const ok = await generate(fake({ stop_reason: "end_turn", parsed_output: copy }), (g) => g.adCopy(ctx, "google_search"));
    assert.deepEqual([ok.by, ok.value.headline1], ["Claude", "From the model"]);
    const refused = await generate(fake({ stop_reason: "refusal", parsed_output: null }), (g) => g.adCopy(ctx, "google_search"));
    assert.match(refused.by, /Templates, because Claude/);
  });
});
