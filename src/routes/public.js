'use strict';
// Public pages' data: categories, book search, book details, contact form, covers.
const path = require('path');
const cfg = require('../config');
const { db } = require('../db');
const { router, sendFile, HttpError } = require('../http');
const { rateLimit } = require('../auth');
const { publicBook, userOwnsBook, SAFE_NAME } = require('../books');
const payments = require('../payments');
const v = require('../validate');

const COLS = `b.id, b.title, b.author, b.description, b.price, b.price_usd_cents, b.cover_file,
              b.pages, b.language, b.created_at, b.category_id, c.name AS category_name`;
const FROM = 'FROM books b LEFT JOIN categories c ON c.id = b.category_id WHERE b.is_published = 1';

const likeEscape = (s) => s.replace(/[\\%_]/g, (m) => '\\' + m);

router.get('/api/config', (req, res) => {
  res.json({
    siteName: cfg.siteName,
    gateways: payments.listGateways().filter((g) => g.enabled),
  });
});

router.get('/api/categories', (req, res) => {
  const rows = db.prepare(
    `SELECT c.id, c.name, c.slug,
            (SELECT COUNT(*) FROM books b WHERE b.category_id = c.id AND b.is_published = 1) AS book_count
       FROM categories c ORDER BY c.name`
  ).all();
  res.json({ categories: rows });
});

router.get('/api/books', (req, res) => {
  const where = [];
  const args = [];
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (q) {
    where.push(`(b.title LIKE ? ESCAPE '\\' OR b.author LIKE ? ESCAPE '\\')`);
    args.push(`%${likeEscape(q)}%`, `%${likeEscape(q)}%`);
  }
  if (req.query.category && /^\d+$/.test(req.query.category)) {
    where.push('b.category_id = ?');
    args.push(Number(req.query.category));
  }
  if (req.query.min && /^\d+$/.test(req.query.min)) { where.push('b.price >= ?'); args.push(Number(req.query.min)); }
  if (req.query.max && /^\d+$/.test(req.query.max)) { where.push('b.price <= ?'); args.push(Number(req.query.max)); }
  if (req.query.ids) {
    const ids = String(req.query.ids).split(',').filter((x) => /^\d+$/.test(x)).slice(0, 50).map(Number);
    if (!ids.length) return res.json({ books: [], total: 0, page: 1, pages: 1 });
    where.push(`b.id IN (${ids.map(() => '?').join(',')})`);
    args.push(...ids);
  }
  const sorts = { new: 'b.id DESC', price_asc: 'b.price ASC, b.id DESC', price_desc: 'b.price DESC, b.id DESC', title: 'b.title COLLATE NOCASE ASC' };
  const order = sorts[req.query.sort] || sorts.new;
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 12, 1), 48);
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const extra = where.length ? ' AND ' + where.join(' AND ') : '';

  const total = db.prepare(`SELECT COUNT(*) AS n ${FROM}${extra}`).get(...args).n;
  const rows = db.prepare(`SELECT ${COLS} ${FROM}${extra} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(...args, limit, (page - 1) * limit);
  res.json({ books: rows.map((b) => publicBook(b)), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
});

router.get('/api/books/:id', (req, res) => {
  if (!/^\d+$/.test(req.params.id)) throw new HttpError(404, 'Book not found.');
  const b = db.prepare(`SELECT ${COLS} ${FROM} AND b.id = ?`).get(Number(req.params.id));
  if (!b) throw new HttpError(404, 'Book not found.');
  const out = publicBook(b, { full: true });
  out.owned = req.user ? userOwnsBook(req.user.id, b.id) : false;
  res.json({ book: out });
});

router.post('/api/contact', async (req, res) => {
  rateLimit(`contact:${req.ip}`, 5, 3600000);
  const b = await req.json();
  const name = v.str(b.name, { name: 'Name', min: 2, max: 80 });
  const email = v.email(b.email);
  const subject = v.str(b.subject, { name: 'Subject', min: 2, max: 120 });
  const body = v.str(b.message, { name: 'Message', min: 10, max: 3000, multiline: true });
  db.prepare('INSERT INTO messages (name, email, subject, body) VALUES (?,?,?,?)').run(name, email, subject, body);
  res.json({ ok: true });
});

// Cover images (file names are random; only jpg/png/webp are ever stored).
router.get('/uploads/covers/:file', (req, res) => {
  if (!SAFE_NAME.test(req.params.file) || req.params.file.endsWith('.pdf')) throw new HttpError(404, 'Not found.');
  return sendFile(req, res, path.join(cfg.coverDir, req.params.file), { cache: 'public, max-age=86400' });
});
