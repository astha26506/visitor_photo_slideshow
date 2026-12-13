const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();

const rawDbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'slideshow.db');
const dbPath = path.isAbsolute(rawDbPath) ? rawDbPath : path.resolve(process.cwd(), rawDbPath);

fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const db = new sqlite3.Database(dbPath);

function runAsync(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function onRun(err) {
      if (err) return reject(err);
      resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

function getAsync(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) return reject(err);
      resolve(row);
    });
  });
}

function allAsync(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) return reject(err);
      resolve(rows);
    });
  });
}

async function initDb() {
  await runAsync('PRAGMA journal_mode = WAL;');
  await runAsync('PRAGMA synchronous = NORMAL;');
  await runAsync('PRAGMA busy_timeout = 5000;');
  await runAsync('PRAGMA foreign_keys = ON;');

  await runAsync(`
    CREATE TABLE IF NOT EXISTS visitors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      normalized_name TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  await runAsync(`
    CREATE TABLE IF NOT EXISTS photos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      visitor_id INTEGER NOT NULL,
      filename TEXT NOT NULL UNIQUE,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      public_consent INTEGER NOT NULL DEFAULT 0 CHECK (public_consent IN (0, 1)),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (visitor_id) REFERENCES visitors(id) ON DELETE CASCADE
    );
  `);

  await runAsync(`
    CREATE INDEX IF NOT EXISTS idx_photos_consent_id
    ON photos(public_consent, id);
  `);

  await runAsync(`
    CREATE INDEX IF NOT EXISTS idx_photos_visitor_consent
    ON photos(visitor_id, public_consent, id);
  `);
}

module.exports = {
  db,
  dbPath,
  initDb,
  runAsync,
  getAsync,
  allAsync,
};
