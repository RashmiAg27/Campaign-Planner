import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { DESIGNS } from "../shared/channels.ts";
import type { User } from "../shared/types.ts";
import { Conversations } from "./agent/conversation.ts";
import type { Model } from "./ai/types.ts";
import type { Db } from "./db.ts";
import { createGenerator } from "./generators/index.ts";
import { HttpError, Planner } from "./planner.ts";
import { answerSchema, briefSchema, chooseConceptSchema, conceptPatchSchema, confirmSchema, designSchema, fingerprintSchema, launchSchema, messageSchema, optionPatchSchema, pauseSchema, shiftSchema, syncSchema, versionSchema } from "./schemas.ts";

const COOKIE = "planner_session";
const DOOR_COOKIE = "planner_door";
/** Wrong passwords allowed per visitor each minute. */
const MAX_TRIES = 10;
const sign = (password: string, text: string) => createHmac("sha256", password).update(text).digest();
const sendArt = (res: Response, svg: string) => {
  res.set({ "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'", "Cache-Control": "private, no-cache" }).type("image/svg+xml").send(svg);
};

function parse<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  throw new HttpError(422, result.error.issues[0].message, result.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })));
}

/**
 * `model` is Claude, Gemini or null for offline. `runMs` is how long a simulated campaign takes to play out.
 * `password` is one shared password in front of everything, for a public copy. Without it there is no lock.
 */
export function createApp(db: Db, model: Model | null, now: () => Date = () => new Date(), runMs?: number, password = "") {
  const app = express();
  const planner = new Planner(db, createGenerator(model), now, runMs);
  const chats = new Conversations(db, planner, model, now);
  const api = express.Router();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  api.use(express.json({ limit: "200kb" }));

  const cookie = (req: Request, name: string) => req.headers.cookie?.split("; ").find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
  const token = (req: Request) => cookie(req, COOKIE);
  const userFor = (req: Request) => {
    const t = token(req);
    return t ? (db.prepare("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?").get(t) as unknown as User | undefined) : undefined;
  };

  // The shared password. The cookie is derived from it, so changing the password locks everyone out again.
  const pass = password ? sign(password, "open").toString("base64url") : "";
  const isOpen = (req: Request) => {
    const given = Buffer.from(cookie(req, DOOR_COOKIE) ?? ""), wanted = Buffer.from(pass);
    return !password || (given.length === wanted.length && timingSafeEqual(given, wanted));
  };
  let tries = new Map<string, number>(), minute = 0;
  api.post("/unlock", (req, res) => {
    const given = parse(z.strictObject({ password: z.string().max(200) }), req.body).password;
    const thisMinute = Math.floor(now().getTime() / 60_000), who = req.ip ?? "";
    if (thisMinute !== minute) { minute = thisMinute; tries = new Map(); }
    if ((tries.get(who) ?? 0) >= MAX_TRIES) throw new HttpError(429, "Too many tries. Wait a minute, then try again.");
    if (password && !timingSafeEqual(sign(password, given), sign(password, password))) {
      tries.set(who, (tries.get(who) ?? 0) + 1);
      throw new HttpError(401, "That password isn't right.");
    }
    res.cookie(DOOR_COOKIE, pass, { httpOnly: true, sameSite: "strict", secure: req.secure, path: "/", maxAge: 30 * 86_400_000 }).status(204).end();
  });
  api.use((req, res, next) => {
    if (isOpen(req)) return next();
    if (req.method === "GET" && req.path === "/session") return void res.json({ locked: true, user: null, users: [], ai: null });
    throw new HttpError(401, "Enter the password first.");
  });

  // Sign-in is the only part that isn't limited to Marketing. It is a demo: pick a person, no password.
  api.get("/session", (req, res) => {
    res.json({ locked: false, user: userFor(req) ?? null, users: db.prepare("SELECT * FROM users ORDER BY rowid").all(), ai: model?.name ?? null });
  });
  api.post("/session", (req, res) => {
    const { userId } = parse(z.strictObject({ userId: z.string() }), req.body);
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(userId);
    if (!user) throw new HttpError(404, "That person doesn't exist.");
    const value = randomBytes(32).toString("base64url");
    db.prepare("INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)").run(value, userId, now().toISOString());
    res.cookie(COOKIE, value, { httpOnly: true, sameSite: "strict", secure: req.secure, path: "/" }).json({ user });
  });
  api.delete("/session", (req, res) => {
    db.prepare("DELETE FROM sessions WHERE token = ?").run(token(req) ?? "");
    res.clearCookie(COOKIE, { path: "/" }).status(204).end();
  });

  // Everything below this line needs the Marketing role, including routes added later.
  api.use((req, res, next) => {
    const user = userFor(req);
    if (!user) throw new HttpError(401, "Sign in first.");
    if (user.role !== "marketing") {
      if (req.method !== "GET") planner.log(user, "Access denied", `${req.method} ${req.path}`.slice(0, 200), null);
      throw new HttpError(403, "Only Marketing can use the campaign planner.");
    }
    res.locals.user = user;
    next();
  });
  const me = (res: Response) => res.locals.user as User;

  api.get("/plans", (_req, res) => { res.json(planner.list()); });
  api.post("/plans", async (req, res) => { res.status(201).json(await planner.create(me(res), parse(briefSchema, req.body))); });
  api.get("/plans/:id", (req, res) => { res.json(planner.get(req.params.id)); });
  api.put("/plans/:id/concept", (req, res) => { res.json(planner.chooseConcept(me(res), req.params.id, parse(chooseConceptSchema, req.body).conceptId)); });
  api.patch("/plans/:id/concept", (req, res) => { res.json(planner.updateConcept(me(res), req.params.id, parse(conceptPatchSchema, req.body))); });
  api.put("/plans/:id/design", (req, res) => { res.json(planner.chooseDesign(me(res), req.params.id, parse(designSchema, req.body).design)); });
  api.post("/plans/:id/more-designs", (req, res) => { res.json(planner.moreDesigns(me(res), req.params.id)); });
  api.get("/plans/:id/designs/:design", (req, res) => { sendArt(res, planner.designPreview(req.params.id, parse(designSchema, { design: req.params.design }).design)); });
  api.put("/plans/:id/brief", async (req, res) => { res.json(await planner.updateBrief(me(res), req.params.id, parse(briefSchema, req.body))); });
  api.patch("/plans/:id/options/:optionId", (req, res) => { res.json(planner.updateOption(me(res), req.params.id, req.params.optionId, parse(optionPatchSchema, req.body))); });
  api.post("/plans/:id/approve", (req, res) => { res.json(planner.approvePlan(me(res), req.params.id, parse(fingerprintSchema, req.body).fingerprint)); });
  api.post("/plans/:id/reopen", (req, res) => { res.json(planner.reopen(me(res), req.params.id)); });
  api.post("/plans/:id/drafts", async (req, res) => { res.json(await planner.createDrafts(me(res), req.params.id)); });
  api.post("/plans/:id/launch", (req, res) => { res.json(planner.launch(me(res), req.params.id, parse(launchSchema, req.body).fingerprint)); });
  api.post("/plans/:id/shift", (req, res) => {
    const { requestId, ...shift } = parse(shiftSchema, req.body);
    res.json(planner.shiftBudget(me(res), req.params.id, requestId, shift));
  });
  api.post("/plans/:id/pause", (req, res) => {
    const { requestId, channel, paused } = parse(pauseSchema, req.body);
    res.json(planner.setPaused(me(res), req.params.id, requestId, channel, paused));
  });

  api.put("/assets/:id", (req, res) => {
    const { version, content } = parse(z.strictObject({ version: z.number().int(), content: z.unknown() }), req.body);
    res.json(planner.editAsset(me(res), req.params.id, version, content));
  });
  api.post("/assets/:id/regenerate", async (req, res) => { res.json(await planner.regenerateAsset(me(res), req.params.id, parse(versionSchema, req.body).version)); });
  api.post("/assets/:id/approve", (req, res) => { res.json(planner.approveAsset(me(res), req.params.id, parse(versionSchema, req.body).version)); });
  api.get("/assets/:id/artwork.svg", (req, res) => {
    sendArt(res, planner.artwork(req.params.id));
  });

  api.get("/audit", (req, res) => { res.json(planner.audit(typeof req.query.planId === "string" ? req.query.planId : undefined)); });

  // The conversation. Each person sees only their own.
  api.get("/chats", (_req, res) => { res.json(chats.list(me(res))); });
  api.post("/chats", (_req, res) => { res.status(201).json(chats.create(me(res))); });
  api.get("/chats/:id", (req, res) => { res.json(chats.view(me(res), req.params.id)); });
  api.post("/chats/:id/messages", async (req, res) => { res.json(await chats.send(me(res), req.params.id, parse(messageSchema, req.body).message)); });
  api.post("/chats/:id/answer", async (req, res) => {
    const { patch, label } = parse(answerSchema, req.body);
    res.json(await chats.act(me(res), req.params.id, "update_brief", patch, label));
  });
  api.post("/chats/:id/campaigns", async (req, res) => { res.json(await chats.act(me(res), req.params.id, "suggest_campaigns", {}, "Show me campaigns")); });
  api.post("/chats/:id/design", async (req, res) => {
    const { design } = parse(designSchema, req.body);
    res.json(await chats.act(me(res), req.params.id, "choose_design", { design }, `Use ${DESIGNS[design].label}`));
  });
  api.post("/chats/:id/confirm", (req, res) => { res.json(chats.confirm(me(res), req.params.id, parse(confirmSchema, req.body).messageId)); });
  api.post("/chats/:id/sync", (req, res) => { res.json(chats.sync(me(res), req.params.id, parse(syncSchema, req.body ?? {}).note)); });

  api.use(() => { throw new HttpError(404, "Not found."); });
  api.use((error: any, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof HttpError) return void res.status(error.status).json({ error: error.message, issues: error.issues ?? [] });
    if (error?.type === "entity.parse.failed" || error?.type === "entity.too.large") return void res.status(error.status).json({ error: "The request body couldn't be read.", issues: [] });
    console.error(error);
    res.status(500).json({ error: "Something went wrong on the server. Your last change wasn't saved.", issues: [] });
  });
  app.use("/api", api);
  return app;
}
