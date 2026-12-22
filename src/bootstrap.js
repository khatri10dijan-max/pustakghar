'use strict';
// First-run setup: default categories and the first admin account.
const { db } = require('./db');
const cfg = require('./config');
const auth = require('./auth');
const v = require('./validate');

const DEFAULT_CATEGORIES = [
  'Fiction', 'Non-Fiction', 'Education', 'Business', 'Technology',
  'Religion & Spirituality', 'Children', 'Nepali Literature',
];

function seedCategories() {
  const n = db.prepare('SELECT COUNT(*) AS n FROM categories').get().n;
  if (n > 0) return;
  const ins = db.prepare('INSERT INTO categories (name, slug) VALUES (?, ?)');
  for (const name of DEFAULT_CATEGORIES) ins.run(name, v.slugify(name));
}

async function createAdmin({ name, email, password }) {
  const hash = await auth.hashPassword(password);
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    db.prepare(`UPDATE users SET role='admin', is_active=1, password_hash=?, name=? WHERE id=?`).run(hash, name, existing.id);
    return existing.id;
  }
  return Number(db.prepare(`INSERT INTO users (name, email, password_hash, role) VALUES (?,?,?, 'admin')`).run(name, email, hash).lastInsertRowid);
}

async function ensureAdminFromEnv() {
  const hasAdmin = db.prepare(`SELECT 1 FROM users WHERE role='admin' AND is_active=1`).get();
  if (hasAdmin) return;
  if (!cfg.admin.email || !cfg.admin.password) {
    console.log('\n  No admin account yet. Set ADMIN_EMAIL and ADMIN_PASSWORD in .env, then restart,');
    console.log('  or run:  npm run create-admin\n');
    return;
  }
  const email = v.email(cfg.admin.email);
  const password = v.password(cfg.admin.password);
  await createAdmin({ name: cfg.admin.name, email, password });
  console.log(`\n  Admin account created for ${email}.`);
  console.log('  IMPORTANT: now delete the ADMIN_PASSWORD line from your .env file.\n');
}

module.exports = { seedCategories, ensureAdminFromEnv, createAdmin };
