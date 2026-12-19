import { existsSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { createModel } from "./ai/index.ts";
import { createApp } from "./app.ts";
import { openDb } from "./db.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
if (existsSync(join(root, ".env"))) process.loadEnvFile(join(root, ".env"));

const port = Number(process.env.PORT) || 5173;
const model = createModel();
const minutes = Number(process.env.CAMPAIGN_MINUTES) || 10;
// Railway sets these two itself. Anywhere else the app only accepts visitors from this computer unless HOST says otherwise.
const onRailway = Boolean(process.env.RAILWAY_ENVIRONMENT_NAME);
const disk = process.env.RAILWAY_VOLUME_MOUNT_PATH;
const host = process.env.HOST || (onRailway ? "0.0.0.0" : "127.0.0.1");
const password = process.env.APP_PASSWORD?.trim() ?? "";
if (!["127.0.0.1", "localhost", "::1"].includes(host) && password.length < 10) {
  console.error("This copy would be open to the internet. Set APP_PASSWORD to at least 10 characters, then start it again.");
  process.exit(1);
}
if (onRailway && !disk && !process.env.DB_PATH) console.warn("No volume is attached, so every campaign will be lost at the next deploy or restart.");
const dbPath = process.env.DB_PATH || (disk ? join(disk, "campaigns.db") : join(root, "data", "campaigns.db"));
const app = createApp(openDb(dbPath), model, undefined, minutes * 60_000, password);
const server = createHttpServer(app);

if (process.argv.includes("--production")) {
  app.use(express.static(join(root, "dist")));
  app.use((_req, res) => { res.sendFile(join(root, "dist", "index.html")); });
} else {
  const { createServer } = await import("vite");
  const vite = await createServer({ configFile: join(root, "vite.config.ts"), server: { middlewareMode: true, hmr: { server } }, appType: "spa" });
  app.use(vite.middlewares);
}

server.on("error", (error: NodeJS.ErrnoException) => {
  console.error(error.code === "EADDRINUSE" ? `Port ${port} is in use. Set PORT to another number.` : error);
  process.exit(1);
});
server.listen(port, host, () => console.log(`Campaign planner: http://localhost:${port}\nAssistant: ${model?.name ?? "offline (add a Claude or Gemini key to .env)"}`));
