import { randomBytes } from "node:crypto";
import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import type { User } from "../shared/types.ts";
import { Chat } from "./chat.ts";
import type { Db } from "./db.ts";
import type { TextGenerator } from "./generators/types.ts";
import { HttpError, Planner } from "./planner.ts";
import { advanceSchema, briefSchema, chatSchema, fingerprintSchema, launchSchema, optionPatchSchema, planPatchSchema, versionSchema } from "./schemas.ts";

const COOKIE = "planner_session";

function parse<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  throw new HttpError(422, result.error.issues[0].message, result.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })));
}

export function createApp(db: Db, generator: TextGenerator, now: () => Date = () => new Date()) {
  const app = express();
  const planner = new Planner(db, generator, now);
  const chat = new Chat(db, planner, now);
  const api = express.Router();
  app.disable("x-powered-by");
  api.use(express.json({ limit: "200kb" }));

  const token = (req: Request) => req.headers.cookie?.split("; ").find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  const userFor = (req: Request) => {
    const t = token(req);
    return t ? (db.prepare("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?").get(t) as unknown as User | undefined) : undefined;
  };

  // Sign-in is the only part that isn't limited to Marketing. It is a demo: pick a person, no password.
  api.get("/session", (req, res) => {
    res.json({ user: userFor(req) ?? null, users: db.prepare("SELECT * FROM users ORDER BY rowid").all(), writer: generator.name });
  });
  api.post("/session", (req, res) => {
    const { userId } = parse(z.strictObject({ userId: z.string() }), req.body);
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(userId);
    if (!user) throw new HttpError(404, "That person doesn't exist.");
    const value = randomBytes(32).toString("base64url");
    db.prepare("INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)").run(value, userId, now().toISOString());
    res.cookie(COOKIE, value, { httpOnly: true, sameSite: "strict", path: "/" }).json({ user });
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
  api.patch("/plans/:id", (req, res) => { res.json(planner.updatePlan(me(res), req.params.id, parse(planPatchSchema, req.body))); });
  api.put("/plans/:id/brief", async (req, res) => { res.json(await planner.updateBrief(me(res), req.params.id, parse(briefSchema, req.body))); });
  api.patch("/plans/:id/options/:optionId", (req, res) => { res.json(planner.updateOption(me(res), req.params.id, req.params.optionId, parse(optionPatchSchema, req.body))); });
  api.post("/plans/:id/approve", (req, res) => { res.json(planner.approvePlan(me(res), req.params.id, parse(fingerprintSchema, req.body).fingerprint)); });
  api.post("/plans/:id/reopen", (req, res) => { res.json(planner.reopen(me(res), req.params.id)); });
  api.post("/plans/:id/drafts", async (req, res) => { res.json(await planner.createDrafts(me(res), req.params.id)); });
  api.post("/plans/:id/launch", (req, res) => { res.json(planner.launch(me(res), req.params.id, parse(launchSchema, req.body).fingerprint)); });
  api.post("/plans/:id/advance", (req, res) => { res.json(planner.advance(me(res), req.params.id, parse(advanceSchema, req.body).days)); });

  api.put("/assets/:id", (req, res) => {
    const { version, content } = parse(z.strictObject({ version: z.number().int(), content: z.unknown() }), req.body);
    res.json(planner.editAsset(me(res), req.params.id, version, content));
  });
  api.post("/assets/:id/regenerate", async (req, res) => { res.json(await planner.regenerateAsset(me(res), req.params.id, parse(versionSchema, req.body).version)); });
  api.post("/assets/:id/approve", (req, res) => { res.json(planner.approveAsset(me(res), req.params.id, parse(versionSchema, req.body).version)); });
  api.get("/assets/:id/artwork.svg", (req, res) => {
    res.set({ "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'", "Cache-Control": "private, no-cache" }).type("image/svg+xml").send(planner.artwork(req.params.id));
  });

  api.get("/audit", (req, res) => { res.json(planner.audit(typeof req.query.planId === "string" ? req.query.planId : undefined)); });
  api.get("/chat", (_req, res) => { res.json(chat.history(me(res))); });
  api.post("/chat", async (req, res) => {
    const { message, planId } = parse(chatSchema, req.body);
    res.json(await chat.send(me(res), message, planId ?? null));
  });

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
