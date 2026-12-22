'use strict';
// SQLite database (Node's built-in "node:sqlite"). Creates all tables on first run.
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const cfg = require('./config');

fs.mkdirSync(cfg.dataDir, { recursive: true, mode: 0o700 });
fs.mkdirSync(cfg.pdfDir, { recursive: true, mode: 0o700 });
fs.mkdirSync(cfg.coverDir, { recursive: true, mode: 0o700 });

const db = new DatabaseSync(cfg.dbFile);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer','admin')),
  is_active     INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf       TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS categories (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  slug       TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS books (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  title           TEXT NOT NULL,
  author          TEXT NOT NULL,
  description     TEXT NOT NULL DEFAULT '',
  category_id     INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  price           INTEGER NOT NULL DEFAULT 0 CHECK (price >= 0),   -- whole Nepali rupees
  price_usd_cents INTEGER,                                          -- optional fixed USD price
  cover_file      TEXT,
  pdf_file        TEXT,
  pdf_size        INTEGER NOT NULL DEFAULT 0,
  pages           INTEGER,
  language        TEXT NOT NULL DEFAULT 'English',
  is_published    INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS orders (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  total      INTEGER NOT NULL,                                      -- whole Nepali rupees
  currency   TEXT NOT NULL DEFAULT 'NPR',
  status     TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed','cancelled')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  paid_at    TEXT
);

CREATE TABLE IF NOT EXISTS order_items (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id       INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  book_id        INTEGER NOT NULL REFERENCES books(id) ON DELETE RESTRICT,
  title_snapshot TEXT NOT NULL,
  price          INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id     INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  gateway      TEXT NOT NULL CHECK (gateway IN ('esewa','khalti','stripe','free')),
  amount       INTEGER NOT NULL,                                    -- smallest unit (paisa / cents)
  currency     TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'initiated' CHECK (status IN ('initiated','completed','failed')),
  provider_ref TEXT,                                                -- transaction_uuid / pidx / session id
  reference    TEXT,                                                -- gateway's final transaction id
  raw          TEXT,                                                -- gateway verification response
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  verified_at  TEXT
);

CREATE TABLE IF NOT EXISTS messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  email      TEXT NOT NULL,
  subject    TEXT NOT NULL,
  body       TEXT NOT NULL,
  is_read    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_books_pub      ON books(is_published, id);
CREATE INDEX IF NOT EXISTS idx_orders_user    ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_items_order    ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_items_book     ON order_items(book_id);
CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_ref ON payments(gateway, provider_ref) WHERE provider_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sessions_user  ON sessions(user_id);
`);

/** Run fn inside a transaction. Rolls back if fn throws. */
function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch (_) { /* ignore */ }
    throw e;
  }
}

module.exports = { db, tx };
