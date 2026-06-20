/**
 * db.js — SQLite via sql.js (pure WebAssembly, no native compilation)
 *
 * Exports the `db` object with a compatibility shim for better-sqlite3 API.
 * The DB is loaded asynchronously at startup via `db.initPromise`.
 */

const initSqlJs = require('sql.js');
const bcrypt    = require('bcrypt');
const path      = require('path');
const fs        = require('fs');

const DB_PATH      = path.join(__dirname, '..', 'prod.db');
const UPLOADS_DIR  = path.join(__dirname, '..', 'uploads');
const ARCHIVES_DIR = path.join(__dirname, '..', 'archives');

// Ensure directories exist
[UPLOADS_DIR, ARCHIVES_DIR].forEach(d => {
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
});

let sqlDb = null;
let isReady = false;

// ─── Persist in-memory DB to disk ────────────────────────────────────────────
function persist() {
  if (!sqlDb) return;
  const data = sqlDb.export();
  fs.writeFileSync(DB_PATH, Buffer.from(data));
}

function toArr(args) {
  if (!args.length) return [];
  if (args.length === 1 && Array.isArray(args[0])) return args[0];
  return Array.from(args);
}

// ─── Compatibility shim (better-sqlite3-style API) ────────────────────────────
const db = {
  prepare(sql) {
    if (!isReady) throw new Error("Database not ready yet");
    const stmt = sqlDb.prepare(sql);
    return {
      run(...args) {
        stmt.run(toArr(args));
        stmt.reset();
        const changes = sqlDb.getRowsModified();
        const rowid = sqlDb.exec('SELECT last_insert_rowid()')[0]?.values[0][0] ?? null;
        persist();
        return { lastInsertRowid: rowid, changes };
      },
      get(...args) {
        stmt.bind(toArr(args));
        if (!stmt.step()) { stmt.reset(); return undefined; }
        const row = stmt.getAsObject();
        stmt.reset();
        return row;
      },
      all(...args) {
        const rows = [];
        stmt.bind(toArr(args));
        while (stmt.step()) rows.push(stmt.getAsObject());
        stmt.reset();
        return rows;
      }
    };
  },
  exec(sql) {
    if (!isReady) throw new Error("Database not ready yet");
    sqlDb.run(sql);
    persist();
  },
  run(sql, ...args) {
    if (!isReady) throw new Error("Database not ready yet");
    sqlDb.run(sql, toArr(args));
    persist();
  },
  DB_PATH
};

// ─── Schema ──────────────────────────────────────────────────────────────────
function initSchema() {
  const tables = [
    `CREATE TABLE IF NOT EXISTS seasons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      started_at DATETIME NOT NULL DEFAULT (datetime('now')),
      ended_at DATETIME, archive_path TEXT, created_by INTEGER
    )`,
    `CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('operator','pilot','supervisor','coordinator')),
      full_name TEXT NOT NULL, photo_path TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS machines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL, pilot_id INTEGER REFERENCES users(id),
      is_active INTEGER NOT NULL DEFAULT 1
    )`,
    `CREATE TABLE IF NOT EXISTS lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL, machine_id INTEGER NOT NULL REFERENCES machines(id),
      is_active INTEGER NOT NULL DEFAULT 1,
      active_today INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE IF NOT EXISTS operator_line_assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      operator_id INTEGER NOT NULL REFERENCES users(id),
      line_id INTEGER NOT NULL REFERENCES lines(id),
      assigned_by INTEGER NOT NULL REFERENCES users(id),
      assigned_date DATE NOT NULL DEFAULT (date('now')),
      UNIQUE(operator_id, line_id, assigned_date)
    )`,
    `CREATE TABLE IF NOT EXISTS programs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      clamshell_weight TEXT NOT NULL,
      top_label_image_path TEXT,
      bottom_label_image_path TEXT,
      created_at DATETIME NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS line_programs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      program_id INTEGER NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
      line_id INTEGER NOT NULL REFERENCES lines(id),
      operator_id INTEGER NOT NULL REFERENCES users(id),
      date DATE NOT NULL,
      target_qty INTEGER,
      is_started INTEGER NOT NULL DEFAULT 0,
      started_at DATETIME,
      season_id INTEGER REFERENCES seasons(id),
      created_at DATETIME NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS production_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      line_id INTEGER NOT NULL REFERENCES lines(id),
      operator_id INTEGER NOT NULL REFERENCES users(id),
      program_id INTEGER REFERENCES programs(id),
      started_at DATETIME NOT NULL DEFAULT (datetime('now')),
      ended_at DATETIME, season_id INTEGER REFERENCES seasons(id)
    )`,
    `CREATE TABLE IF NOT EXISTS stop_types (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'operational',
      icon TEXT,
      is_maintenance INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_by INTEGER REFERENCES users(id),
      created_at DATETIME NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS downtime_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER REFERENCES production_sessions(id),
      line_id INTEGER NOT NULL REFERENCES lines(id),
      stop_type_id INTEGER NOT NULL REFERENCES stop_types(id),
      started_at DATETIME NOT NULL DEFAULT (datetime('now')),
      ended_at DATETIME, duration_minutes REAL,
      photo_path TEXT, notes TEXT,
      logged_by INTEGER NOT NULL REFERENCES users(id),
      modified_by INTEGER REFERENCES users(id), modified_at DATETIME,
      season_id INTEGER REFERENCES seasons(id),
      escalated_pilot INTEGER NOT NULL DEFAULT 0,
      escalated_supervisor INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE IF NOT EXISTS escalation_config (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      machine_id INTEGER NOT NULL REFERENCES machines(id),
      threshold_minutes INTEGER NOT NULL DEFAULT 30,
      set_by INTEGER REFERENCES users(id),
      updated_at DATETIME NOT NULL DEFAULT (datetime('now')),
      UNIQUE(machine_id)
    )`,
    `CREATE TABLE IF NOT EXISTS alert_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      downtime_id INTEGER NOT NULL REFERENCES downtime_logs(id),
      level TEXT NOT NULL CHECK(level IN ('pilot','supervisor')),
      sent_at DATETIME NOT NULL DEFAULT (datetime('now')),
      acknowledged_at DATETIME,
      acknowledged_by INTEGER REFERENCES users(id)
    )`,
    `CREATE TABLE IF NOT EXISTS kpi_config (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      machine_id INTEGER NOT NULL REFERENCES machines(id),
      use_technical_only INTEGER NOT NULL DEFAULT 0,
      set_by INTEGER REFERENCES users(id),
      updated_at DATETIME NOT NULL DEFAULT (datetime('now')),
      UNIQUE(machine_id)
    )`,
    `CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity TEXT NOT NULL, entity_id INTEGER NOT NULL, action TEXT NOT NULL,
      changed_by INTEGER NOT NULL REFERENCES users(id),
      old_value TEXT, new_value TEXT,
      changed_at DATETIME NOT NULL DEFAULT (datetime('now'))
    )`
  ];

  // Drop old programs table if it is the old schema (has machine_id column)
  try {
    const hasOldTable = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='programs'").get();
    if (hasOldTable) {
      const columns = db.prepare("PRAGMA table_info(programs)").all();
      const hasBottom = columns.some(c => c.name === 'bottom_label_image_path');
      if (!hasBottom) {
        console.log("⚠️ Dropping old programs table to apply new top/bottom label schema...");
        db.exec("DROP TABLE IF EXISTS programs");
      }
    }
  } catch (e) {
    console.error("Migration check error:", e);
  }

  // Check and add icon column to stop_types if missing
  try {
    const hasStopTypes = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='stop_types'").get();
    if (hasStopTypes) {
      const columns = db.prepare("PRAGMA table_info(stop_types)").all();
      const hasIcon = columns.some(c => c.name === 'icon');
      if (!hasIcon) {
        console.log("⚠️ Adding icon column to stop_types table...");
        db.exec("ALTER TABLE stop_types ADD COLUMN icon TEXT");
      }
    }
  } catch (e) {
    console.error("Migration error adding icon to stop_types:", e);
  }

  tables.forEach(sql => db.exec(sql));

  // Correct any existing duration parsing timezone bugs in database
  try {
    db.exec(`
      UPDATE downtime_logs 
      SET duration_minutes = ROUND((julianday(ended_at) - julianday(started_at)) * 24.0 * 60.0, 2)
      WHERE ended_at IS NOT NULL AND started_at IS NOT NULL
    `);
    console.log("📂 Database migration: Recalculated all existing downtime durations.");
  } catch (e) {
    console.error("Migration error updating durations:", e);
  }
}

// ─── Seed ─────────────────────────────────────────────────────────────────────
function seedDefaults() {
  const check = (sql) => {
    const res = sqlDb.exec(sql);
    return res.length > 0 && res[0].values.length > 0;
  };

  if (!check("SELECT id FROM users WHERE role='supervisor' LIMIT 1")) {
    const hash = bcrypt.hashSync('Admin@1234', 10);
    db.run("INSERT INTO users (username,password_hash,role,full_name,is_active) VALUES ('admin',?,'supervisor','System Administrator',1)", [hash]);
    console.log('✅ Default supervisor: admin / Admin@1234');
  }

  if (!check("SELECT id FROM stop_types LIMIT 1")) {
    const types = [
      ['Mechanical Failure','technical',1], ['Electrical Failure','technical',1],
      ['Material Shortage','operational',0], ['Quality Issue','quality',0],
      ['Planned Maintenance','technical',1], ['Operator Break','operational',0],
      ['Shift Change','operational',0], ['Setup / Changeover','operational',0],
    ];
    types.forEach(([n,c,m]) => db.run("INSERT INTO stop_types (name,category,is_maintenance) VALUES (?,?,?)",[n,c,m]));
    console.log('✅ Default stop types seeded');
  }

  if (!check("SELECT id FROM seasons WHERE ended_at IS NULL LIMIT 1")) {
    db.run("INSERT INTO seasons (name,started_at) VALUES ('Season 1',datetime('now'))");
    console.log('✅ Default season: Season 1');
  }
}

// ─── Main async init ─────────────────────────────────────────────────────────
db.initPromise = initSqlJs().then(SQL => {
  if (fs.existsSync(DB_PATH)) {
    const buf = fs.readFileSync(DB_PATH);
    sqlDb = new SQL.Database(buf);
    console.log('📂 Loaded database from', DB_PATH);
  } else {
    sqlDb = new SQL.Database();
    console.log('🆕 Creating new database at', DB_PATH);
  }
  isReady = true;
  initSchema();
  seedDefaults();
});

module.exports = db;
