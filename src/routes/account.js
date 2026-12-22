'use strict';
// Register / login, library, orders, secure PDF download and checkout.
const path = require('path');
const cfg = require('../config');
const { db, tx } = require('../db');
const { router, sendFile, HttpError } = require('../http');
const auth = require('../auth');
const { userOwnsBook, SAFE_NAME } = require('../books');
const payments = require('../payments');
const v = require('../validate');

const userOut = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role });

// ---------- accounts ----------
router.get('/api/me', (req, res) => {
  res.json({ user: req.user ? userOut(req.user) : null, csrf: req.session ? req.session.csrf : null });
});

router.post('/api/auth/register', async (req, res) => {
  auth.rateLimit(`reg:${req.ip}`, 10, 3600000);
  const b = await req.json();
  const name = v.str(b.name, { name: 'Name', min: 2, max: 80 });
  const email = v.email(b.email);
  const password = v.password(b.password);
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
    throw new HttpError(409, 'An account with this email already exists. Please log in.');
  }
  const hash = await auth.hashPassword(password);
  let id;
  try {
    id = db.prepare('INSERT INTO users (name, email, password_hash) VALUES (?,?,?)').run(name, email, hash).lastInsertRowid;
  } catch (e) {
    throw new HttpError(409, 'An account with this email already exists. Please log in.');
  }
  const csrf = auth.createSession(res, Number(id));
  res.json({ user: { id: Number(id), name, email, role: 'customer' }, csrf }, 201);
});

router.post('/api/auth/login', async (req, res) => {
  const b = await req.json();
  const email = v.email(b.email);
  const password = typeof b.password === 'string' ? b.password.slice(0, 128) : '';
  auth.rateLimit(`login-ip:${req.ip}`, 30, 900000);
  auth.rateLimit(`login:${email}`, 8, 900000);
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  let ok = false;
  if (user) ok = await auth.verifyPassword(password, user.password_hash);
  else await auth.dummyVerify(password);
  if (!ok) throw new HttpError(401, 'Wrong email or password.');
  if (!user.is_active) throw new HttpError(403, 'This account has been disabled. Please contact us.');
  const csrf = auth.createSession(res, user.id);
  res.json({ user: userOut(user), csrf });
});

router.post('/api/auth/logout', (req, res) => {
  auth.destroySession(req, res);
  res.json({ ok: true });
});

router.post('/api/auth/change-password', auth.requireAuth, async (req, res) => {
  const b = await req.json();
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
  if (!(await auth.verifyPassword(String(b.current_password || ''), row.password_hash))) {
    throw new HttpError(400, 'Your current password is not correct.');
  }
  const hash = await auth.hashPassword(v.password(b.new_password));
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, req.user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(req.user.id, req.session.hash); // log out other devices
  res.json({ ok: true });
});

// ---------- library, orders, downloads ----------
router.get('/api/library', auth.requireAuth, (req, res) => {
  const rows = db.prepare(
    `SELECT b.id, b.title, b.author, b.cover_file, b.pdf_size, c.name AS category_name, MIN(o.paid_at) AS purchased_at
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id AND o.status = 'paid' AND o.user_id = ?
       JOIN books b ON b.id = oi.book_id
       LEFT JOIN categories c ON c.id = b.category_id
      GROUP BY b.id ORDER BY purchased_at DESC`
  ).all(req.user.id);
  res.json({
    books: rows.map((b) => ({
      id: b.id, title: b.title, author: b.author, category_name: b.category_name,
      cover_url: b.cover_file ? `/uploads/covers/${b.cover_file}` : null,
      size: b.pdf_size, purchased_at: b.purchased_at,
    })),
  });
});

function orderDetails(orderId) {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!o) return null;
  o.items = db.prepare('SELECT book_id, title_snapshot AS title, price FROM order_items WHERE order_id = ?').all(orderId);
  const p = db.prepare('SELECT gateway, status, amount, currency FROM payments WHERE order_id = ? ORDER BY id DESC LIMIT 1').get(orderId);
  o.payment = p || null;
  return o;
}

router.get('/api/orders', auth.requireAuth, (req, res) => {
  const ids = db.prepare('SELECT id FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 100').all(req.user.id);
  res.json({ orders: ids.map((r) => orderDetails(r.id)) });
});

router.get('/api/orders/:id', auth.requireAuth, (req, res) => {
  const o = /^\d+$/.test(req.params.id) ? orderDetails(Number(req.params.id)) : null;
  if (!o || o.user_id !== req.user.id) throw new HttpError(404, 'Order not found.');
  res.json({ order: o });
});

// Re-check a pending payment with the gateway (useful if the customer closed the page too early).
router.post('/api/orders/:id/verify', auth.requireAuth, async (req, res) => {
  auth.rateLimit(`verify:${req.user.id}`, 20, 600000);
  const o = /^\d+$/.test(req.params.id) ? orderDetails(Number(req.params.id)) : null;
  if (!o || o.user_id !== req.user.id) throw new HttpError(404, 'Order not found.');
  if (o.status === 'pending') {
    const pay = db.prepare(`SELECT id FROM payments WHERE order_id = ? AND status != 'failed' ORDER BY id DESC LIMIT 1`).get(o.id);
    if (pay) await payments.verifyPayment(pay.id);
  }
  res.json({ order: orderDetails(o.id) });
});

router.get('/api/books/:id/download', auth.requireAuth, (req, res) => {
  auth.rateLimit(`dl:${req.user.id}`, 60, 3600000);
  if (!/^\d+$/.test(req.params.id)) throw new HttpError(404, 'Book not found.');
  const book = db.prepare('SELECT id, title, pdf_file FROM books WHERE id = ?').get(Number(req.params.id));
  if (!book || !book.pdf_file || !SAFE_NAME.test(book.pdf_file)) throw new HttpError(404, 'Book file not found.');
  if (req.user.role !== 'admin' && !userOwnsBook(req.user.id, book.id)) {
    throw new HttpError(403, 'You need to buy this book before you can download it.');
  }
  const fileName = book.title.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().slice(0, 80) || 'ebook';
  return sendFile(req, res, path.join(cfg.pdfDir, book.pdf_file), {
    type: 'application/pdf', cache: 'private, no-store', download: `${fileName}.pdf`,
  });
});

// ---------- checkout ----------
router.post('/api/checkout', auth.requireAuth, async (req, res) => {
  auth.rateLimit(`checkout:${req.user.id}`, 15, 600000);
  const b = await req.json();
  const rawIds = Array.isArray(b.book_ids) ? b.book_ids : [];
  const ids = [...new Set(rawIds.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0))].slice(0, 30);
  if (!ids.length) throw new HttpError(400, 'Your cart is empty.');

  // Prices ALWAYS come from the database, never from the browser.
  const books = db.prepare(`SELECT * FROM books WHERE is_published = 1 AND id IN (${ids.map(() => '?').join(',')})`).all(...ids);
  if (books.length !== ids.length) throw new HttpError(400, 'Some books in your cart are no longer available. Please review your cart.');
  const owned = books.filter((x) => userOwnsBook(req.user.id, x.id));
  if (owned.length) throw new HttpError(400, `You already own: ${owned.map((x) => x.title).join(', ')}. Remove it from your cart.`);

  const total = books.reduce((s, x) => s + x.price, 0);

  if (total === 0) {
    const orderId = tx(() => {
      const id = Number(db.prepare(`INSERT INTO orders (user_id, total) VALUES (?, 0)`).run(req.user.id).lastInsertRowid);
      const ins = db.prepare('INSERT INTO order_items (order_id, book_id, title_snapshot, price) VALUES (?,?,?,0)');
      for (const x of books) ins.run(id, x.id, x.title);
      return id;
    });
    payments.completeFreeOrder(orderId);
    return res.json({ type: 'done', order_id: orderId });
  }

  const gateway = String(b.gateway || '');
  if (!payments.modules[gateway] || !cfg.gateways[gateway].enabled) {
    throw new HttpError(400, 'This payment method is not available right now. Please choose another.');
  }

  const order = tx(() => {
    const id = Number(db.prepare('INSERT INTO orders (user_id, total) VALUES (?, ?)').run(req.user.id, total).lastInsertRowid);
    const ins = db.prepare('INSERT INTO order_items (order_id, book_id, title_snapshot, price) VALUES (?,?,?,?)');
    for (const x of books) ins.run(id, x.id, x.title, x.price);
    return db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  });

  try {
    const instruction = await payments.start(gateway, order, books, req.user);
    res.json({ order_id: order.id, type: instruction.type, action: instruction.action, fields: instruction.fields, url: instruction.url });
  } catch (e) {
    console.error('[checkout] could not start payment:', e.message);
    throw new HttpError(502, 'We could not start the payment. Please try again, or choose another payment method.');
  }
});
