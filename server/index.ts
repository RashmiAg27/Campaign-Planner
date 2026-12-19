import { existsSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { createApp } from "./app.ts";
import { openDb } from "./db.ts";
import { createGenerator } from "./generators/index.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
if (existsSync(join(root, ".env"))) process.loadEnvFile(join(root, ".env"));

const port = Number(process.env.PORT) || 5173;
const generator = createGenerator();
const app = createApp(openDb(process.env.DB_PATH || join(root, "data", "planner.db")), generator);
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
server.listen(port, "127.0.0.1", () => console.log(`Campaign planner: http://localhost:${port}\nCopy is written by: ${generator.name}`));
