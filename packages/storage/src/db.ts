import fs from "node:fs"
import path from "node:path"
import type sqlite from "node-sqlite3-wasm"
import { SCHEMA_VERSION, BOOK_RECOVERY_PENDING_FILE } from "@adt/types"
import { BookBusyError, ownsBookWriter, withBookWriter } from "./book-writer.js"

import { HISTORY_EVIDENCE_SQL, initHistoryEvidence } from "./history-schema.js"
import { captureLegacyHistory } from "./history-evidence.js"
import { openCoordinatedDatabase } from "./database-admission.js"

const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS schema_version (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS pages (
  page_id TEXT PRIMARY KEY,
  page_number INTEGER NOT NULL,
  text TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS node_data (
  node TEXT NOT NULL,
  item_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  data TEXT,
  PRIMARY KEY (node, item_id, version)
);

-- Which version of each (node, item_id) is currently active. Decoupled from
-- MAX(version) so a user can switch back to an older version without a new row.
-- Absent pointer falls back to MAX(version).
CREATE TABLE IF NOT EXISTS node_current (
  node TEXT NOT NULL,
  item_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  PRIMARY KEY (node, item_id)
);

CREATE TABLE IF NOT EXISTS images (
  image_id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL REFERENCES pages(page_id),
  path TEXT NOT NULL,
  hash TEXT NOT NULL DEFAULT '',
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('page', 'extract', 'crop', 'segment', 'upload', 'translate')),
  render_method TEXT CHECK (render_method IN ('vector', 'page-crop', 'raster') OR render_method IS NULL),
  bounds_x REAL,
  bounds_y REAL,
  bounds_w REAL,
  bounds_h REAL
);

CREATE TABLE IF NOT EXISTS llm_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT NOT NULL DEFAULT '',
  timestamp TEXT NOT NULL,
  step TEXT NOT NULL DEFAULT '',
  item_id TEXT NOT NULL DEFAULT '',
  success INTEGER NOT NULL DEFAULT 1,
  error_count INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS step_runs (
  step TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('running', 'done', 'error', 'skipped')),
  started_at TEXT,
  completed_at TEXT,
  error TEXT,
  message TEXT,
  warnings TEXT
);

CREATE TABLE IF NOT EXISTS sign_language_videos (
  video_id TEXT PRIMARY KEY,
  section_id TEXT,
  path TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
`

/** Every table a book database has today: the base schema plus history evidence. */
export const BOOK_TABLES: readonly string[] = [...`${SCHEMA_SQL}${HISTORY_EVIDENCE_SQL}`.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map(match => match[1])

export function assertRecoveryCopyReady(bookDir: string): void {
  if (fs.existsSync(path.join(bookDir, BOOK_RECOVERY_PENDING_FILE))) {
    throw new BookBusyError("This recovery copy has not been validated. Use the preserved original book to start a new recovery copy.")
  }
}

export function openBookDb(dbPath: string): sqlite.Database {
  const bookDir = path.dirname(dbPath)
  assertRecoveryCopyReady(bookDir)
  if (fs.existsSync(path.join(bookDir, ".sectioning-transition.json")) && !ownsBookWriter(bookDir)) {
    throw new BookBusyError("Sectioning configuration recovery is pending. Reopen the book configuration to reconcile it before reading completion state.")
  }
  const db = openCoordinatedDatabase(dbPath)
  try {
    db.exec("PRAGMA busy_timeout = 1000")
    db.exec("PRAGMA foreign_keys = ON")
    initSchema(db)
    return db
  } catch (err) {
    // Close the handle so it doesn't leak and hold a permanent lock
    try { db.close() } catch { /* best-effort */ }
    throw err
  }
}

/** Open a book database read-only: no schema init, no migrations, no writes.
 * It goes through the coordinated constructor like every other open, so the
 * connection holds the shared process lease until it is closed. Throws when
 * the file does not exist, and BOOK_BUSY for an unvalidated recovery copy. */
export function openBookDbReadOnly(dbPath: string): sqlite.Database {
  assertRecoveryCopyReady(path.dirname(dbPath))
  return openCoordinatedDatabase(dbPath, { readOnly: true, fileMustExist: true })
}

/** Read a book database's schema version without opening it for writing and
 * without running migrations. Null means the file has no schema table. */
export function readBookSchemaVersion(dbPath: string): number | null {
  const db = openCoordinatedDatabase(dbPath, { readOnly: true, fileMustExist: true })
  try {
    const tables = db.all(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='schema_version'"
    )
    if (tables.length === 0) return null
    const rows = db.all("SELECT version FROM schema_version WHERE id = 1") as Array<{ version: number }>
    return rows[0]?.version ?? null
  } finally {
    try { db.close() } catch { /* best-effort */ }
  }
}

function initSchema(db: sqlite.Database): void {
  const tables = db.all(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='schema_version'"
  )

  db.exec(SCHEMA_SQL)

  if (tables.length === 0) {
    upsertSchemaVersion(db, SCHEMA_VERSION)
    initHistoryEvidence(db, captureLegacyHistory)
    return
  }

  const rows = db.all("SELECT version FROM schema_version WHERE id = 1") as Array<{
    version: number
  }>
  const existing = rows[0]?.version ?? 0

  if (existing === SCHEMA_VERSION) {
    initHistoryEvidence(db, captureLegacyHistory)
    cleanupDeprecatedSchema(db)
    addMissingColumns(db)
    return
  }

  let version = existing

  // Migrate v5 → v6: add 'segment' to images.source CHECK constraint
  if (version === 5) {
    migrateV5toV6(db)
    version = 6
  }

  // Migrate v6 → v7: add step_completions table with backfill
  if (version === 6) {
    migrateV6toV7(db)
    version = 7
  }

  // Migrate v7 → v8: replace step_completions with step_runs
  if (version === 7) {
    migrateV7toV8(db)
    version = 8
  }

  // Migrate v8 → v9: add 'upload' to images.source CHECK constraint
  if (version === 8) {
    migrateV8toV9(db)
    version = 9
  }

  // Migrate v9 → v10: add render_method and alt_image_id columns to images
  if (version === 9) {
    migrateV9toV10(db)
    version = 10
  }

  // Migrate v10 → v11: add sign_language_videos table
  if (version === 10) {
    migrateV10toV11(db)
    version = 11
  }

  // Migrate v11 → v12: add 'translate' to images.source CHECK constraint
  if (version === 11) {
    migrateV11toV12(db)
    version = 12
  }

  // Migrate v12 → v13: add bounds_* columns to images for per-image page placement
  if (version === 12) {
    migrateV12toV13(db)
    version = 13
  }

  // Migrate v13 → v14: add node_current pointer table, backfilled to MAX(version)
  if (version === 13) {
    migrateV13toV14(db)
    version = 14
  }

  if (version === SCHEMA_VERSION) {
    cleanupDeprecatedSchema(db)
    addMissingColumns(db)
    upsertSchemaVersion(db, SCHEMA_VERSION)
    initHistoryEvidence(db, captureLegacyHistory)
    return
  }

  db.close()
  throw new Error(
    `Schema version mismatch: found v${existing}, expected v${SCHEMA_VERSION}`
  )
}

/**
 * Migrate v5 → v6: widen images.source CHECK to include 'segment'.
 * SQLite doesn't support ALTER CHECK, so we recreate the table.
 */
function migrateV5toV6(db: sqlite.Database): void {
  db.exec("BEGIN IMMEDIATE")
  try {
    db.exec(`
      CREATE TABLE images_new (
        image_id TEXT PRIMARY KEY,
        page_id TEXT NOT NULL REFERENCES pages(page_id),
        path TEXT NOT NULL,
        hash TEXT NOT NULL DEFAULT '',
        width INTEGER NOT NULL,
        height INTEGER NOT NULL,
        source TEXT NOT NULL CHECK (source IN ('page', 'extract', 'crop', 'segment'))
      );
      INSERT INTO images_new SELECT * FROM images;
      DROP TABLE images;
      ALTER TABLE images_new RENAME TO images;
    `)
    db.exec("COMMIT")
  } catch (err) {
    db.exec("ROLLBACK")
    throw err
  }
}

/**
 * Migrate v6 → v7: add step_completions table and backfill from existing node_data.
 * After this migration, step completion is tracked explicitly rather than inferred.
 */
function migrateV6toV7(db: sqlite.Database): void {
  db.exec("BEGIN IMMEDIATE")
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS step_completions (
        step TEXT PRIMARY KEY,
        completed_at TEXT NOT NULL
      )
    `)

    // Backfill: infer completion from existing data so previously-processed
    // books don't appear incomplete. This mapping is only used once during
    // migration — runtime code uses step_completions directly.
    const nodeRows = db.all("SELECT DISTINCT node FROM node_data") as Array<{ node: string }>
    const nodes = new Set(nodeRows.map((r) => r.node))
    const now = new Date().toISOString()

    // Most step names match their node_data node name directly
    const directSteps = [
      "metadata", "book-summary", "book-outline", "image-filtering", "image-segmentation",
      "image-cropping", "page-sectioning",
      "web-rendering", "quiz-generation", "image-captioning", "glossary",
      "text-catalog", "easy-read", "tts",
    ]
    for (const step of directSteps) {
      if (nodes.has(step)) {
        db.run("INSERT INTO step_completions (step, completed_at) VALUES (?, ?)", [step, now])
      }
    }

    // Steps where DB node name differs from PIPELINE step name
    if (nodes.has("text-catalog-translation")) {
      db.run("INSERT INTO step_completions (step, completed_at) VALUES (?, ?)", ["catalog-translation", now])
    }

    // extract step: check pages table
    const pageRows = db.all("SELECT COUNT(*) as count FROM pages") as Array<{ count: number }>
    if ((pageRows[0]?.count ?? 0) > 0) {
      db.run("INSERT INTO step_completions (step, completed_at) VALUES (?, ?)", ["extract", now])
    }

    // image-meaningfulness: runs inline with image-filtering
    if (nodes.has("image-filtering")) {
      db.run("INSERT OR IGNORE INTO step_completions (step, completed_at) VALUES (?, ?)", ["image-meaningfulness", now])
    }

    // translation: now stored under page-sectioning node as a new version
    if (nodes.has("page-sectioning")) {
      db.run("INSERT OR IGNORE INTO step_completions (step, completed_at) VALUES (?, ?)", ["translation", now])
    }

    db.exec("COMMIT")
  } catch (err) {
    db.exec("ROLLBACK")
    throw err
  }
}

/**
 * Migrate v7 → v8: replace step_completions with step_runs.
 * The new table tracks the full step lifecycle (running, done, error, skipped)
 * with error messages and progress.
 */
function migrateV7toV8(db: sqlite.Database): void {
  db.exec("BEGIN IMMEDIATE")
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS step_runs (
        step TEXT PRIMARY KEY,
        status TEXT NOT NULL CHECK (status IN ('running', 'done', 'error', 'skipped')),
        started_at TEXT,
        completed_at TEXT,
        error TEXT,
        message TEXT
      )
    `)

    // Migrate existing completion data
    const rows = db.all("SELECT name FROM sqlite_master WHERE type='table' AND name='step_completions'")
    if (rows.length > 0) {
      db.exec(`
        INSERT INTO step_runs (step, status, completed_at)
          SELECT step, 'done', completed_at FROM step_completions
      `)
      db.exec("DROP TABLE step_completions")
    }

    db.exec("COMMIT")
  } catch (err) {
    db.exec("ROLLBACK")
    throw err
  }
}

/**
 * Migrate v8 → v9: widen images.source CHECK to include 'upload'.
 * SQLite doesn't support ALTER CHECK, so we recreate the table.
 */
function migrateV8toV9(db: sqlite.Database): void {
  db.exec("BEGIN IMMEDIATE")
  try {
    db.exec(`
      CREATE TABLE images_new (
        image_id TEXT PRIMARY KEY,
        page_id TEXT NOT NULL REFERENCES pages(page_id),
        path TEXT NOT NULL,
        hash TEXT NOT NULL DEFAULT '',
        width INTEGER NOT NULL,
        height INTEGER NOT NULL,
        source TEXT NOT NULL CHECK (source IN ('page', 'extract', 'crop', 'segment', 'upload'))
      );
      INSERT INTO images_new SELECT * FROM images;
      DROP TABLE images;
      ALTER TABLE images_new RENAME TO images;
    `)
    db.exec("COMMIT")
  } catch (err) {
    db.exec("ROLLBACK")
    throw err
  }
}

/**
 * Migrate v9 → v10: add render_method column to images.
 * Simple ALTER TABLE — no CHECK constraint changes needed.
 */
function migrateV9toV10(db: sqlite.Database): void {
  db.exec("BEGIN IMMEDIATE")
  try {
    db.exec(`
      ALTER TABLE images ADD COLUMN render_method TEXT
        CHECK (render_method IN ('vector', 'page-crop', 'raster') OR render_method IS NULL);
    `)
    db.exec("COMMIT")
  } catch (err) {
    db.exec("ROLLBACK")
    throw err
  }
}

/**
 * Migrate v10 → v11: add sign_language_videos table.
 */
function migrateV10toV11(db: sqlite.Database): void {
  db.exec("BEGIN IMMEDIATE")
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS sign_language_videos (
        video_id TEXT PRIMARY KEY,
        section_id TEXT,
        path TEXT NOT NULL,
        original_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        created_at TEXT NOT NULL
      )
    `)
    db.exec("COMMIT")
  } catch (err) {
    db.exec("ROLLBACK")
    throw err
  }
}

/**
 * Migrate v11 → v12: widen images.source CHECK to include 'translate'.
 * SQLite doesn't support ALTER CHECK, so we recreate the table.
 */
function migrateV11toV12(db: sqlite.Database): void {
  db.exec("BEGIN IMMEDIATE")
  try {
    db.exec(`
      CREATE TABLE images_new (
        image_id TEXT PRIMARY KEY,
        page_id TEXT NOT NULL REFERENCES pages(page_id),
        path TEXT NOT NULL,
        hash TEXT NOT NULL DEFAULT '',
        width INTEGER NOT NULL,
        height INTEGER NOT NULL,
        source TEXT NOT NULL CHECK (source IN ('page', 'extract', 'crop', 'segment', 'upload', 'translate')),
        render_method TEXT CHECK (render_method IN ('vector', 'page-crop', 'raster') OR render_method IS NULL)
      );
      INSERT INTO images_new SELECT * FROM images;
      DROP TABLE images;
      ALTER TABLE images_new RENAME TO images;
    `)
    db.exec("COMMIT")
  } catch (err) {
    db.exec("ROLLBACK")
    throw err
  }
}

/**
 * Migrate v12 → v13: add per-image page-placement columns. Used by
 * fixed-layout rendering to position each image at its PDF coordinates;
 * NULL for images without a recorded placement (legacy rows, vector
 * figures that don't map to a single quad).
 */
function migrateV12toV13(db: sqlite.Database): void {
  db.exec("BEGIN IMMEDIATE")
  try {
    db.exec(`
      ALTER TABLE images ADD COLUMN bounds_x REAL;
      ALTER TABLE images ADD COLUMN bounds_y REAL;
      ALTER TABLE images ADD COLUMN bounds_w REAL;
      ALTER TABLE images ADD COLUMN bounds_h REAL;
    `)
    db.exec("COMMIT")
  } catch (err) {
    db.exec("ROLLBACK")
    throw err
  }
}

/**
 * Migrate v13 → v14: add the node_current pointer table and backfill each
 * entity's current version to its highest existing version, so behavior is
 * unchanged on upgrade (current == latest until the user switches).
 */
function migrateV13toV14(db: sqlite.Database): void {
  db.exec("BEGIN IMMEDIATE")
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS node_current (
        node TEXT NOT NULL,
        item_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        PRIMARY KEY (node, item_id)
      );
      INSERT OR REPLACE INTO node_current (node, item_id, version)
        SELECT node, item_id, MAX(version) FROM node_data GROUP BY node, item_id;
    `)
    db.exec("COMMIT")
  } catch (err) {
    db.exec("ROLLBACK")
    throw err
  }
}

/**
 * Add nullable columns a book written by an older app lacks, in place and
 * without a schema version bump: a bump makes every older app refuse the book
 * ("Schema version mismatch" above), while an older app names its columns
 * explicitly and keeps reading and writing a book that has extra ones.
 * Only for additive, nullable columns that older apps can ignore.
 */
function addMissingColumns(db: sqlite.Database): void {
  const stepRunColumns = db.all("PRAGMA table_info(step_runs)") as Array<{ name: string }>
  // Typed step warnings (SPEC-0021, §Step warnings).
  if (!stepRunColumns.some((column) => column.name === "warnings")) {
    db.exec("ALTER TABLE step_runs ADD COLUMN warnings TEXT")
  }
}

/** Remove deprecated schema artifacts from older builds. */
function cleanupDeprecatedSchema(db: sqlite.Database): void {
  db.exec("DROP TABLE IF EXISTS debug_images")
}

function upsertSchemaVersion(db: sqlite.Database, version: number): void {
  db.run(
    `INSERT INTO schema_version (id, version) VALUES (1, ?)
     ON CONFLICT (id) DO UPDATE SET version = excluded.version`,
    [version]
  )
}

/**
 * On server startup, scan all book DBs and mark any steps left in 'running'
 * state as 'error' with an 'Interrupted' message. This handles the case where
 * the server was killed mid-run. This is telemetry housekeeping only: it must
 * not migrate content/history for every book before the server can listen.
 */
export function cleanupInterruptedSteps(booksDir: string): void {
  const resolvedDir = path.resolve(booksDir)
  if (!fs.existsSync(resolvedDir)) return

  let entries: string[]
  try {
    entries = fs.readdirSync(resolvedDir)
  } catch {
    return
  }

  const now = new Date().toISOString()

  for (const entry of entries) {
    const bookDir = path.join(resolvedDir, entry)
    const dbPath = path.join(bookDir, `${entry}.db`)
    if (!fs.existsSync(dbPath)) continue

    // A CLI or another API process may still be writing. SQLite owns journal
    // recovery: deleting WAL/journal files here can discard committed content.
    try {
      withBookWriter(bookDir, () => {
        // Shared admission coordinates every supported reader and owns any
        // proven-dead mutex recovery. Startup never removes a mutex separately.
        let db: sqlite.Database | null = null
        try {
          db = openCoordinatedDatabase(dbPath, { fileMustExist: true })
          db.exec("PRAGMA busy_timeout = 1000")
          // Check if step_runs table exists (handles pre-v8 DBs gracefully)
          const tables = db.all(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='step_runs'"
          )
          if (tables.length === 0) return

          const result = db.run(
            "UPDATE step_runs SET status = 'error', error = 'Interrupted', completed_at = ? WHERE status = 'running'",
            [now]
          )
          if (result.changes > 0) {
            console.log(`[startup] ${entry}: marked ${result.changes} interrupted step(s) as errored`)
          }

        } catch (err) {
          console.error(`[startup] ${entry}: failed to clean up interrupted steps:`, err)
        } finally {
          db?.close()
        }
      })
    } catch (error) {
      // Busy or uncertain owners are preserved, regardless of heartbeat age.
      if (error instanceof BookBusyError) continue
      // One unwritable or corrupt book directory must not stop the API for
      // every other book.
      console.error(`[startup] ${entry}: skipped interrupted-step cleanup:`, error instanceof Error ? error.message : error)
    }
  }
}
