import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import type { ModelRow, Status } from "./services/status.ts";

let db: Database.Database | undefined;

function conn(): Database.Database {
  if (!db) throw new Error("Database not open — call openDbs() first");
  return db;
}

// dbDir ':memory:' is supported for unit tests.
export function openDbs(dbDir: string = process.env.DB_DIR ?? "data"): void {
  if (db) return;
  let path = ":memory:";
  if (dbDir !== ":memory:") {
    mkdirSync(dbDir, { recursive: true });
    path = `${dbDir}/app.db`;
  }
  db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  db.exec(`
    CREATE TABLE IF NOT EXISTS models (
      company TEXT NOT NULL,
      model TEXT NOT NULL,
      catalogue_status TEXT NOT NULL DEFAULT 'UNKNOWN',
      provider_count INTEGER NOT NULL DEFAULT 0,
      catalogue_checked_at TEXT,
      inference_status TEXT NOT NULL DEFAULT 'UNKNOWN',
      inference_checked_at TEXT,
      last_catalogue_error TEXT,
      last_inference_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (company, model)
    );
    CREATE INDEX IF NOT EXISTS idx_models_catalogue_checked ON models (catalogue_checked_at);
    CREATE INDEX IF NOT EXISTS idx_models_inference_checked ON models (inference_checked_at);
  `);
}

export function closeDbs(): void {
  if (!db) return;
  try {
    db.pragma("wal_checkpoint(TRUNCATE)");
  } finally {
    db.close();
    db = undefined;
  }
}

export function pingDb(): boolean {
  try {
    conn().prepare("SELECT 1").get();
    return true;
  } catch {
    return false;
  }
}

export function dbGetModel(
  company: string,
  model: string,
): ModelRow | undefined {
  return conn()
    .prepare("SELECT * FROM models WHERE company = ? AND model = ?")
    .get(company, model) as ModelRow | undefined;
}

// Only call for models confirmed present in the catalogue.
export function dbInsertModel(
  company: string,
  model: string,
  nowIso: string,
): void {
  conn()
    .prepare(
      "INSERT OR IGNORE INTO models (company, model, created_at, updated_at) VALUES (?, ?, ?, ?)",
    )
    .run(company, model, nowIso, nowIso);
}

export function dbSaveCatalogueResult(
  company: string,
  model: string,
  status: Status,
  providerCount: number,
  nowIso: string,
): void {
  const d = conn();
  d.transaction(() => {
    d.prepare(
      `UPDATE models SET catalogue_status = ?, provider_count = ?, catalogue_checked_at = ?,
         last_catalogue_error = NULL, updated_at = ? WHERE company = ? AND model = ?`,
    ).run(status, providerCount, nowIso, nowIso, company, model);
  })();
}

// Never touches status or catalogue_checked_at: a failed lookup is not evidence about the model.
export function dbRecordCatalogueError(
  company: string,
  model: string,
  error: string,
  nowIso: string,
): void {
  conn()
    .prepare(
      "UPDATE models SET last_catalogue_error = ?, updated_at = ? WHERE company = ? AND model = ?",
    )
    .run(error, nowIso, company, model);
}

// Always advances inference_checked_at, success or failure.
export function dbSaveInferenceResult(
  company: string,
  model: string,
  status: Status,
  error: string | null,
  nowIso: string,
): void {
  const d = conn();
  d.transaction(() => {
    d.prepare(
      `UPDATE models SET inference_status = ?, inference_checked_at = ?, last_inference_error = ?,
         updated_at = ? WHERE company = ? AND model = ?`,
    ).run(status, nowIso, error, nowIso, company, model);
  })();
}

export function dbListModels(): ModelRow[] {
  return conn()
    .prepare("SELECT * FROM models ORDER BY company, model")
    .all() as ModelRow[];
}

// "Recent" = either check completed at or after sinceIso.
export function dbListRecentModels(sinceIso: string): ModelRow[] {
  return conn()
    .prepare(
      `SELECT * FROM models
       WHERE catalogue_checked_at >= ? OR inference_checked_at >= ?
       ORDER BY company, model`,
    )
    .all(sinceIso, sinceIso) as ModelRow[];
}
