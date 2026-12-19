import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

const SCHEMA = `
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('marketing','advisor')), title TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('planning','approved','launched')),
  brief TEXT NOT NULL, concepts TEXT NOT NULL, concept TEXT, design TEXT, design_round INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL,
  approved_by TEXT REFERENCES users(id), approved_at TEXT,
  launched_at TEXT
);
CREATE TABLE IF NOT EXISTS options (
  id TEXT PRIMARY KEY, plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  channel TEXT NOT NULL, audience TEXT NOT NULL, reason TEXT NOT NULL,
  budget INTEGER NOT NULL CHECK (budget >= 0), cpr REAL NOT NULL CHECK (cpr > 0),
  selected INTEGER NOT NULL, position INTEGER NOT NULL, UNIQUE (plan_id, channel)
);
CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY, plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('ad','landing_page','form','brochure')), channel TEXT,
  content TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('draft','approved')),
  version INTEGER NOT NULL, attempt INTEGER NOT NULL, generated_by TEXT NOT NULL,
  approved_by TEXT REFERENCES users(id), position INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS launches (
  id TEXT PRIMARY KEY, plan_id TEXT NOT NULL REFERENCES plans(id), channel TEXT NOT NULL,
  external_id TEXT NOT NULL, budget INTEGER NOT NULL, target INTEGER NOT NULL,
  url TEXT NOT NULL, launched_at TEXT NOT NULL, UNIQUE (plan_id, channel)
);
CREATE TABLE IF NOT EXISTS adjustments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, plan_id TEXT NOT NULL REFERENCES plans(id), channel TEXT NOT NULL,
  request_id TEXT NOT NULL, at TEXT NOT NULL, budget_change INTEGER NOT NULL DEFAULT 0, paused INTEGER,
  UNIQUE (plan_id, request_id, channel)
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, plan_id TEXT, at TEXT NOT NULL,
  user_id TEXT NOT NULL, user_name TEXT NOT NULL, role TEXT NOT NULL,
  action TEXT NOT NULL, target TEXT NOT NULL, detail TEXT
);
CREATE INDEX IF NOT EXISTS audit_plan ON audit(plan_id, id);
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'The audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'The audit log is append-only'); END;
CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), draft TEXT NOT NULL, plan_id TEXT REFERENCES plans(id),
  stage TEXT NOT NULL DEFAULT '', milestone INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL REFERENCES chats(id),
  sender TEXT NOT NULL, text TEXT NOT NULL, card TEXT, at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_chat ON messages(chat_id, id);
`;

const USERS = [
  ["u_maya", "Maya Torres", "maya.torres@connected.example.edu", "marketing", "Campaign owner, Marketing"],
  ["u_sam", "Sam Whitfield", "sam.whitfield@connected.example.edu", "marketing", "Content lead, Marketing"],
  ["u_jordan", "Jordan Lee", "jordan.lee@connected.example.edu", "advisor", "Admissions advisor"],
];

export type Db = DatabaseSync;

export function openDb(path: string): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  if (path !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
  db.exec(SCHEMA);
  const insert = db.prepare("INSERT OR IGNORE INTO users (id, name, email, role, title) VALUES (?, ?, ?, ?, ?)");
  for (const user of USERS) insert.run(...user);
  return db;
}

/** The work is synchronous, so nothing else in this process can interleave with it. */
export function transaction<T>(db: Db, work: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
