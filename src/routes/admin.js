'use strict';
// Admin dashboard: pages + API. Every route here starts with requireAdmin.
const path = require('path');
const cfg = require('../config');
const { db, tx } = require('../db');
const { router, sendFile, HttpError } = require('../http');
const { requireAdmin } = require('../auth');
const { savePdf, saveCover, removeFile } = require('../books');
const v = require('../validate');

// ---------- admin web page (only admins can even download its files) ----------
function adminAsset(req, res) {
  if (!req.user || req.user.role !== 'admin') {
    if (req.path.replace(/\/$/, '') === '/admin') return res.redirect('/login.html?next=%2Fadmin');
    throw new HttpError(403, 'Admin access only.');
  }
  const file = req.params.file || 'index.html';
  if (!/^[a-z0-9._-]+$/i.test(file) || file.startsWith('.')) throw new HttpError(404, 'Not found.');
  return sendFile(req, res, path.join(cfg.adminDir, file));
}
router.get('/admin', adminAsset);
router.get('/admin/:file', adminAsset);

const A = requireAdmin;
const clampPage = (q, size = 20) => {
  const page = Math.max(parseInt(q.page, 10) || 1, 1);
  return { page, size, offset: (page - 1) * size };
};

// ---------- reports ----------
router.get('/api/admin/stats', A, (req, res) => {
  const days = [7, 30, 90, 365].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
  const since = `-${days} days`;
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const totals = {
    revenue_all: one(`SELECT COALESCE(SUM(total),0) AS n FROM orders WHERE status='paid'`).n,
    revenue_range: one(`SELECT COALESCE(SUM(total),0) AS n FROM orders WHERE status='paid' AND paid_at >= datetime('now', ?)`, since).n,
    orders_paid: one(`SELECT COUNT(*) AS n FROM orders WHERE status='paid' AND paid_at >= datetime('now', ?)`, since).n,
    orders_pending: one(`SELECT COUNT(*) AS n FROM orders WHERE status='pending'`).n,
    customers: one(`SELECT COUNT(*) AS n FROM users WHERE role='customer'`).n,
    new_customers: one(`SELECT COUNT(*) AS n FROM users WHERE role='customer' AND created_at >= datetime('now', ?)`, since).n,
    books_total: one('SELECT COUNT(*) AS n FROM books').n,
    books_published: one('SELECT COUNT(*) AS n FROM books WHERE is_published = 1').n,
    unread_messages: one('SELECT COUNT(*) AS n FROM messages WHERE is_read = 0').n,
  };
  // Days are shown in Nepal time (UTC+5:45).
  const daily = db.prepare(
    `SELECT date(paid_at, '+5 hours', '+45 minutes') AS day, SUM(total) AS revenue, COUNT(*) AS orders
       FROM orders WHERE status='paid' AND paid_at >= datetime('now', ?) GROUP BY day ORDER BY day`
  ).all(since);
  const top_books = db.prepare(
    `SELECT oi.book_id, oi.title_snapshot AS title, COUNT(*) AS sold, SUM(oi.price) AS revenue
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE o.status='paid' AND o.paid_at >= datetime('now', ?)
      GROUP BY oi.book_id ORDER BY sold DESC, revenue DESC LIMIT 10`
  ).all(since);
  const by_gateway = db.prepare(
    `SELECT p.gateway, COUNT(*) AS orders, SUM(o.total) AS revenue
       FROM payments p JOIN orders o ON o.id = p.order_id
      WHERE p.status='completed' AND o.paid_at >= datetime('now', ?) GROUP BY p.gateway`
  ).all(since);
  res.json({ days, totals, daily, top_books, by_gateway });
});

const csvCell = (x) => {
  let s = x == null ? '' : String(x);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // stops spreadsheet formula tricks
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
router.get('/api/admin/reports/sales.csv', A, (req, res) => {
  const days = [7, 30, 90, 365].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
  const rows = db.prepare(
    `SELECT o.id, o.paid_at, u.email, u.name, o.total,
            (SELECT gateway FROM payments WHERE order_id = o.id AND status='completed' LIMIT 1) AS gateway,
            (SELECT reference FROM payments WHERE order_id = o.id AND status='completed' LIMIT 1) AS reference,
            (SELECT group_concat(title_snapshot, ' | ') FROM order_items WHERE order_id = o.id) AS items
       FROM orders o JOIN users u ON u.id = o.user_id
      WHERE o.status='paid' AND o.paid_at >= datetime('now', ?) ORDER BY o.id DESC`
  ).all(`-${days} days`);
  const lines = [['order_id', 'paid_at_utc', 'customer_email', 'customer_name', 'total_npr', 'gateway', 'gateway_reference', 'books'].join(',')];
  for (const r of rows) lines.push([r.id, r.paid_at, r.email, r.name, r.total, r.gateway, r.reference, r.items].map(csvCell).join(','));
  const body = '\ufeff' + lines.join('\r\n') + '\r\n';
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="pustakghar-sales-${days}d.csv"`,
    'Cache-Control': 'no-store',
  });
  res.end(body);
});

// ---------- categories ----------
router.get('/api/admin/categories', A, (req, res) => {
  res.json({
    categories: db.prepare(
      `SELECT c.id, c.name, c.slug, (SELECT COUNT(*) FROM books b WHERE b.category_id = c.id) AS book_count
         FROM categories c ORDER BY c.name`).all(),
  });
});

function uniqueSlug(name, exceptId = 0) {
  const base = v.slugify(name);
  let slug = base;
  for (let i = 2; db.prepare('SELECT 1 FROM categories WHERE slug = ? AND id != ?').get(slug, exceptId); i++) slug = `${base}-${i}`;
  return slug;
}

router.post('/api/admin/categories', A, async (req, res) => {
  const name = v.str((await req.json()).name, { name: 'Category name', min: 2, max: 60 });
  if (db.prepare('SELECT 1 FROM categories WHERE name = ?').get(name)) throw new HttpError(409, 'That category already exists.');
  const id = db.prepare('INSERT INTO categories (name, slug) VALUES (?,?)').run(name, uniqueSlug(name)).lastInsertRowid;
  res.json({ id: Number(id) }, 201);
});

router.put('/api/admin/categories/:id', A, async (req, res) => {
  const id = v.int(req.params.id, { name: 'Category' });
  const name = v.str((await req.json()).name, { name: 'Category name', min: 2, max: 60 });
  if (db.prepare('SELECT 1 FROM categories WHERE name = ? AND id != ?').get(name, id)) throw new HttpError(409, 'That category already exists.');
  const r = db.prepare('UPDATE categories SET name = ?, slug = ? WHERE id = ?').run(name, uniqueSlug(name, id), id);
  if (!r.changes) throw new HttpError(404, 'Category not found.');
  res.json({ ok: true });
});

router.delete('/api/admin/categories/:id', A, (req, res) => {
  const id = v.int(req.params.id, { name: 'Category' });
  const r = db.prepare('DELETE FROM categories WHERE id = ?').run(id); // books keep existing, just "no category"
  if (!r.changes) throw new HttpError(404, 'Category not found.');
  res.json({ ok: true });
});

// ---------- books ----------
const BOOK_SELECT = `SELECT b.*, c.name AS category_name,
    (SELECT COUNT(*) FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.book_id = b.id AND o.status='paid') AS sales
  FROM books b LEFT JOIN categories c ON c.id = b.category_id`;

const bookOut = (b) => ({
  id: b.id, title: b.title, author: b.author, description: b.description, category_id: b.category_id,
  category_name: b.category_name, price: b.price, price_usd_cents: b.price_usd_cents,
  cover_url: b.cover_file ? `/uploads/covers/${b.cover_file}` : null,
  has_pdf: !!b.pdf_file, pdf_size: b.pdf_size, pages: b.pages, language: b.language,
  is_published: !!b.is_published, sales: b.sales, created_at: b.created_at, updated_at: b.updated_at,
});

router.get('/api/admin/books', A, (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100).replace(/[\\%_]/g, (m) => '\\' + m);
  const rows = q
    ? db.prepare(`${BOOK_SELECT} WHERE b.title LIKE ? ESCAPE '\\' OR b.author LIKE ? ESCAPE '\\' ORDER BY b.id DESC`).all(`%${q}%`, `%${q}%`)
    : db.prepare(`${BOOK_SELECT} ORDER BY b.id DESC`).all();
  res.json({ books: rows.map(bookOut) });
});

function parseBookFields(f) {
  const category_id = v.int(f.category_id, { name: 'Category', optional: true });
  if (category_id && !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(category_id)) throw new HttpError(400, 'Unknown category.');
  let usd = null;
  if (String(f.price_usd || '').trim() !== '') {
    const n = Number(String(f.price_usd).trim());
    if (!Number.isFinite(n) || n < 0.5 || n > 10000) throw new HttpError(400, 'USD price must be at least 0.50.');
    usd = Math.round(n * 100);
  }
  return {
    title: v.str(f.title, { name: 'Title', min: 1, max: 200 }),
    author: v.str(f.author, { name: 'Author', min: 1, max: 120 }),
    description: v.str(f.description, { name: 'Description', max: 5000, multiline: true }),
    category_id: category_id || null,
    price: v.int(f.price, { name: 'Price (NPR)', min: 0, max: 1000000 }),
    price_usd_cents: usd,
    pages: v.int(f.pages, { name: 'Pages', min: 1, max: 20000, optional: true }),
    language: v.str(f.language || 'English', { name: 'Language', min: 1, max: 40 }),
    publish: f.is_published === '1' || f.is_published === 'true',
  };
}

const uploadLimit = () => cfg.maxPdfBytes + cfg.maxCoverBytes + 1024 * 1024;

router.post('/api/admin/books', A, async (req, res) => {
  const { fields, files } = await req.multipart(uploadLimit());
  const d = parseBookFields(fields);
  if (d.publish && !files.pdf) throw new HttpError(400, 'Upload the PDF before publishing this book.');
  let pdf = null; let cover = null;
  try {
    if (files.pdf) pdf = savePdf(files.pdf);
    if (files.cover) cover = saveCover(files.cover);
    const id = db.prepare(
      `INSERT INTO books (title, author, description, category_id, price, price_usd_cents, cover_file, pdf_file, pdf_size, pages, language, is_published)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(d.title, d.author, d.description, d.category_id, d.price, d.price_usd_cents, cover, pdf && pdf.name, pdf ? pdf.size : 0, d.pages, d.language, d.publish ? 1 : 0).lastInsertRowid;
    res.json({ id: Number(id) }, 201);
  } catch (e) {
    if (pdf) removeFile(cfg.pdfDir, pdf.name);
    if (cover) removeFile(cfg.coverDir, cover);
    throw e;
  }
});

router.put('/api/admin/books/:id', A, async (req, res) => {
  const id = v.int(req.params.id, { name: 'Book' });
  const old = db.prepare('SELECT * FROM books WHERE id = ?').get(id);
  if (!old) throw new HttpError(404, 'Book not found.');
  const { fields, files } = await req.multipart(uploadLimit());
  const d = parseBookFields(fields);
  if (d.publish && !files.pdf && !old.pdf_file) throw new HttpError(400, 'Upload the PDF before publishing this book.');
  let pdf = null; let cover = null;
  try {
    if (files.pdf) pdf = savePdf(files.pdf);
    if (files.cover) cover = saveCover(files.cover);
    const removeCover = !cover && fields.remove_cover === '1';
    const newCover = cover || (removeCover ? null : old.cover_file);
    db.prepare(
      `UPDATE books SET title=?, author=?, description=?, category_id=?, price=?, price_usd_cents=?, cover_file=?,
              pdf_file=?, pdf_size=?, pages=?, language=?, is_published=?, updated_at=datetime('now') WHERE id=?`
    ).run(d.title, d.author, d.description, d.category_id, d.price, d.price_usd_cents, newCover,
      pdf ? pdf.name : old.pdf_file, pdf ? pdf.size : old.pdf_size, d.pages, d.language, d.publish ? 1 : 0, id);
    if (pdf) removeFile(cfg.pdfDir, old.pdf_file);
    if (cover || removeCover) removeFile(cfg.coverDir, old.cover_file);
    res.json({ ok: true });
  } catch (e) {
    if (pdf) removeFile(cfg.pdfDir, pdf.name);
    if (cover) removeFile(cfg.coverDir, cover);
    throw e;
  }
});

router.patch('/api/admin/books/:id/publish', A, async (req, res) => {
  const id = v.int(req.params.id, { name: 'Book' });
  const publish = (await req.json()).published === true;
  const b = db.prepare('SELECT pdf_file FROM books WHERE id = ?').get(id);
  if (!b) throw new HttpError(404, 'Book not found.');
  if (publish && !b.pdf_file) throw new HttpError(400, 'Upload the PDF before publishing this book.');
  db.prepare(`UPDATE books SET is_published = ?, updated_at = datetime('now') WHERE id = ?`).run(publish ? 1 : 0, id);
  res.json({ ok: true });
});

router.delete('/api/admin/books/:id', A, (req, res) => {
  const id = v.int(req.params.id, { name: 'Book' });
  const b = db.prepare('SELECT * FROM books WHERE id = ?').get(id);
  if (!b) throw new HttpError(404, 'Book not found.');
  const sold = db.prepare(
    `SELECT COUNT(*) AS n FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.book_id = ? AND o.status = 'paid'`
  ).get(id).n;
  if (sold) throw new HttpError(409, 'Customers already bought this book, so it cannot be deleted (they still need their download). Unpublish it instead.');
  tx(() => {
    db.prepare(`DELETE FROM order_items WHERE book_id = ?`).run(id); // only unpaid/failed orders can remain
    db.prepare('DELETE FROM books WHERE id = ?').run(id);
  });
  removeFile(cfg.pdfDir, b.pdf_file);
  removeFile(cfg.coverDir, b.cover_file);
  res.json({ ok: true });
});

// ---------- orders ----------
router.get('/api/admin/orders', A, (req, res) => {
  const { page, size, offset } = clampPage(req.query);
  const where = [];
  const args = [];
  if (['pending', 'paid', 'failed', 'cancelled'].includes(req.query.status)) { where.push('o.status = ?'); args.push(req.query.status); }
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (q) {
    where.push(`(u.email LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\' OR o.id = ?)`);
    const like = `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
    args.push(like, like, /^\d+$/.test(q) ? Number(q) : -1);
  }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) AS n FROM orders o JOIN users u ON u.id = o.user_id ${w}`).get(...args).n;
  const rows = db.prepare(
    `SELECT o.id, o.total, o.status, o.created_at, o.paid_at, u.name AS customer_name, u.email AS customer_email,
            (SELECT gateway FROM payments WHERE order_id = o.id ORDER BY id DESC LIMIT 1) AS gateway,
            (SELECT reference FROM payments WHERE order_id = o.id AND status='completed' LIMIT 1) AS reference,
            (SELECT group_concat(title_snapshot, ' | ') FROM order_items WHERE order_id = o.id) AS items
       FROM orders o JOIN users u ON u.id = o.user_id ${w} ORDER BY o.id DESC LIMIT ? OFFSET ?`
  ).all(...args, size, offset);
  res.json({ orders: rows, total, page, pages: Math.max(1, Math.ceil(total / size)) });
});

// ---------- customers ----------
router.get('/api/admin/customers', A, (req, res) => {
  const { page, size, offset } = clampPage(req.query);
  const q = String(req.query.q || '').trim().slice(0, 100);
  const like = `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
  const w = q ? `AND (u.email LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\')` : '';
  const args = q ? [like, like] : [];
  const total = db.prepare(`SELECT COUNT(*) AS n FROM users u WHERE u.role='customer' ${w}`).get(...args).n;
  const rows = db.prepare(
    `SELECT u.id, u.name, u.email, u.is_active, u.created_at,
            (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id AND o.status='paid') AS orders_paid,
            (SELECT COALESCE(SUM(total),0) FROM orders o WHERE o.user_id = u.id AND o.status='paid') AS spent
       FROM users u WHERE u.role='customer' ${w} ORDER BY u.id DESC LIMIT ? OFFSET ?`
  ).all(...args, size, offset);
  res.json({ customers: rows.map((c) => ({ ...c, is_active: !!c.is_active })), total, page, pages: Math.max(1, Math.ceil(total / size)) });
});

router.patch('/api/admin/customers/:id', A, async (req, res) => {
  const id = v.int(req.params.id, { name: 'Customer' });
  const active = (await req.json()).is_active === true;
  const u = db.prepare('SELECT role FROM users WHERE id = ?').get(id);
  if (!u || u.role !== 'customer') throw new HttpError(404, 'Customer not found.');
  db.prepare('UPDATE users SET is_active = ? WHERE id = ?').run(active ? 1 : 0, id);
  if (!active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id); // log them out immediately
  res.json({ ok: true });
});

// ---------- contact messages ----------
router.get('/api/admin/messages', A, (req, res) => {
  res.json({ messages: db.prepare('SELECT * FROM messages ORDER BY id DESC LIMIT 200').all().map((m) => ({ ...m, is_read: !!m.is_read })) });
});
router.patch('/api/admin/messages/:id', A, (req, res) => {
  db.prepare('UPDATE messages SET is_read = 1 WHERE id = ?').run(v.int(req.params.id, { name: 'Message' }));
  res.json({ ok: true });
});
router.delete('/api/admin/messages/:id', A, (req, res) => {
  db.prepare('DELETE FROM messages WHERE id = ?').run(v.int(req.params.id, { name: 'Message' }));
  res.json({ ok: true });
});
