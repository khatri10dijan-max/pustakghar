'use strict';
// End-to-end self test:  npm test
// Starts the real server on a temporary database and a LOCAL stand-in for the payment
// gateways' servers, so the real verification code (signatures, amount checks, server-to-server
// confirmation) is exercised. This file is for testing only; the website never fakes payments.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const ESEWA_SECRET = '8gBm/:&EnhH.1/q';
const mock = { esewaMode: 'complete', khaltiStatus: 'Completed', stripePaid: true, n: 0, khalti: {}, stripe: {}, seen: {} };

function listen(server) {
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
}

async function startMock() {
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString();
      const u = new URL(req.url, 'http://x');
      const send = (obj, st = 200) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (u.pathname === '/esewa/status') {
        const q = Object.fromEntries(u.searchParams);
        if (mock.esewaMode === 'pending') return send({ status: 'PENDING', transaction_uuid: q.transaction_uuid });
        const amount = mock.esewaMode === 'amount_mismatch' ? '1.0' : q.total_amount;
        return send({ product_code: q.product_code, transaction_uuid: q.transaction_uuid, total_amount: amount, status: 'COMPLETE', ref_id: '0001TEST' });
      }
      if (u.pathname === '/khalti/epayment/initiate/') {
        mock.seen.khaltiAuth = req.headers.authorization;
        const b = JSON.parse(body);
        const pidx = 'pidx' + (++mock.n);
        mock.khalti[pidx] = b.amount;
        return send({ pidx, payment_url: `https://test-pay.khalti.example/?pidx=${pidx}` });
      }
      if (u.pathname === '/khalti/epayment/lookup/') {
        const b = JSON.parse(body);
        return send({ pidx: b.pidx, total_amount: mock.khalti[b.pidx], status: mock.khaltiStatus, transaction_id: 'KT' + b.pidx });
      }
      if (u.pathname === '/stripe/checkout/sessions' && req.method === 'POST') {
        mock.seen.stripeAuth = req.headers.authorization;
        const p = new URLSearchParams(body);
        const id = 'cs_test_' + (++mock.n);
        mock.stripe[id] = {
          amount_total: Number(p.get('line_items[0][price_data][unit_amount]')),
          currency: p.get('line_items[0][price_data][currency]'),
          client_reference_id: p.get('client_reference_id'),
          success_url: p.get('success_url'),
        };
        return send({ id, url: `https://checkout.stripe.example/${id}` });
      }
      const m = /^\/stripe\/checkout\/sessions\/(.+)$/.exec(u.pathname);
      if (m && mock.stripe[m[1]]) {
        return send({ id: m[1], payment_status: mock.stripePaid ? 'paid' : 'unpaid', status: 'complete', payment_intent: 'pi_test', ...mock.stripe[m[1]] });
      }
      send({ error: 'not found' }, 404);
    });
  });
  return { server, port: await listen(server) };
}

let passed = 0;
let failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log('  ok   ' + name); } else { failed++; console.log('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
}

class Client {
  constructor(base) { this.base = base; this.cookie = ''; this.csrf = ''; }
  async req(method, url, { json, form, headers = {} } = {}) {
    const h = { ...headers };
    if (this.cookie) h.cookie = this.cookie;
    if (this.csrf && !h['x-csrf-token'] && h['x-csrf-token'] !== null) h['x-csrf-token'] = this.csrf;
    if (h['x-csrf-token'] === null) delete h['x-csrf-token'];
    let body;
    if (json !== undefined) { h['content-type'] = 'application/json'; body = JSON.stringify(json); } else if (form) body = form;
    const r = await fetch(this.base + url, { method, headers: h, body, redirect: 'manual' });
    const sc = r.headers.get('set-cookie');
    if (sc) { const c = sc.split(';')[0]; this.cookie = c.endsWith('=') ? '' : c; }
    const ct = r.headers.get('content-type') || '';
    let data;
    if (ct.includes('json')) data = await r.json();
    else if (ct.includes('pdf')) data = Buffer.from(await r.arrayBuffer());
    else data = await r.text();
    return { status: r.status, data, headers: r.headers };
  }
  async login(email, password) {
    const r = await this.req('POST', '/api/auth/login', { json: { email, password } });
    if (r.status === 200) this.csrf = r.data.csrf;
    return r;
  }
}

function rawGet(port, p) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p }, (res) => {
      const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(c).toString() }));
    }).on('error', reject);
  });
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');

function bookForm(extra = {}, { pdf = PDF, cover = PNG } = {}) {
  const fd = new FormData();
  const f = { title: 'Test Book', author: 'Tester', description: 'A test.', category_id: '1', price: '250', price_usd: '', pages: '10', language: 'English', is_published: '1', ...extra };
  for (const [k, v] of Object.entries(f)) fd.append(k, v);
  if (pdf) fd.append('pdf', new Blob([pdf], { type: 'application/pdf' }), 'book.pdf');
  if (cover) fd.append('cover', new Blob([cover], { type: 'image/png' }), 'cover.png');
  return fd;
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pustakghar-test-'));
  const m = await startMock();
  const probe = http.createServer(); const port = await listen(probe); probe.close();
  Object.assign(process.env, {
    DATA_DIR: tmp, PORT: String(port), BASE_URL: `http://127.0.0.1:${port}`, NODE_ENV: 'development',
    ADMIN_EMAIL: 'admin@test.com', ADMIN_PASSWORD: 'AdminPass123', ADMIN_NAME: 'Admin',
    ESEWA_PRODUCT_CODE: 'EPAYTEST', ESEWA_SECRET_KEY: ESEWA_SECRET, ESEWA_STATUS_URL: `http://127.0.0.1:${m.port}/esewa/status`,
    KHALTI_SECRET_KEY: 'khalti_test_secret', KHALTI_API_BASE: `http://127.0.0.1:${m.port}/khalti`,
    STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_test', STRIPE_API_BASE: `http://127.0.0.1:${m.port}/stripe`,
  });
  const origLog = console.log; console.log = () => {}; // hide the server's startup banner
  const server = await require('../server').start();
  console.log = origLog;

  const base = `http://127.0.0.1:${port}`;
  const anon = new Client(base);
  const admin = new Client(base);
  const alice = new Client(base);

  console.log('\nAccounts & security');
  let r = await anon.req('GET', '/api/me');
  check('anonymous /api/me has no user', r.status === 200 && r.data.user === null);
  r = await alice.req('POST', '/api/auth/register', { json: { name: 'Alice', email: 'alice@test.com', password: 'short' } });
  check('weak password rejected', r.status === 400);
  r = await alice.req('POST', '/api/auth/register', { json: { name: 'Alice', email: 'not-an-email', password: 'GoodPass123' } });
  check('bad email rejected', r.status === 400);
  r = await alice.req('POST', '/api/auth/register', { json: { name: 'Alice', email: 'alice@test.com', password: 'GoodPass123' } });
  check('register works', r.status === 201 && r.data.user.role === 'customer');
  alice.csrf = r.data.csrf;
  r = await anon.req('POST', '/api/auth/register', { json: { name: 'Alice2', email: 'ALICE@test.com', password: 'GoodPass123' } });
  check('duplicate email (any case) rejected', r.status === 409);
  r = await anon.login('alice@test.com', 'WrongPass999');
  check('wrong password rejected', r.status === 401);
  r = await alice.req('GET', '/api/admin/stats');
  check('customer cannot use admin API', r.status === 403);
  r = await anon.req('GET', '/api/admin/stats');
  check('anonymous cannot use admin API', r.status === 401);
  r = await anon.req('GET', '/admin');
  check('/admin redirects anonymous to login', r.status === 302 && r.headers.get('location').startsWith('/login.html'));
  r = await alice.req('GET', '/admin/admin.js');
  check('admin files hidden from customers', r.status === 403);
  r = await anon.req('POST', '/api/contact', { json: { name: 'X', email: 'x@y.com', subject: 'Hi', message: 'hello' }, headers: { origin: 'http://evil.example' } });
  check('cross-site POST blocked (Origin check)', r.status === 403);
  r = await alice.req('POST', '/api/auth/logout', { headers: { 'x-csrf-token': null } });
  check('logged-in POST without CSRF token blocked', r.status === 403);
  r = await rawGet(port, '/../server.js');
  check('path traversal blocked', r.status === 404 && !r.body.includes('require('));
  r = await rawGet(port, '/%2e%2e/server.js');
  check('encoded path traversal blocked', r.status === 404 && !r.body.includes('require('));
  r = await rawGet(port, '/data/pustakghar.sqlite');
  check('database file not downloadable', r.status === 404);
  r = await rawGet(port, '/private-admin/index.html');
  check('admin folder not served publicly', r.status === 404 || !r.body.includes('Dashboard'));
  r = await anon.req('GET', '/');
  check('security headers present', !!r.headers.get('content-security-policy') && r.headers.get('x-frame-options') === 'DENY');

  console.log('\nAdmin: categories & books');
  r = await admin.login('admin@test.com', 'AdminPass123');
  check('admin login works', r.status === 200 && r.data.user.role === 'admin');
  r = await admin.req('POST', '/api/admin/categories', { json: { name: 'Poetry' } });
  check('admin can add category', r.status === 201);
  const catId = r.data.id;
  r = await admin.req('POST', '/api/admin/categories', { json: { name: 'poetry' } });
  check('duplicate category rejected', r.status === 409);
  r = await admin.req('PUT', `/api/admin/categories/${catId}`, { json: { name: 'Poems' } });
  check('admin can rename category', r.status === 200);

  r = await admin.req('POST', '/api/admin/books', { form: bookForm({}, { pdf: Buffer.from('not a pdf at all') }) });
  check('fake PDF rejected', r.status === 400, r.data);
  r = await admin.req('POST', '/api/admin/books', { form: bookForm({}, { cover: Buffer.from('<svg onload=alert(1)>') }) });
  check('fake cover image rejected', r.status === 400, r.data);
  r = await admin.req('POST', '/api/admin/books', { form: bookForm({ price: '-5' }) });
  check('negative price rejected', r.status === 400);
  r = await admin.req('POST', '/api/admin/books', { form: bookForm({}, { pdf: null }) });
  check('cannot publish without PDF', r.status === 400);
  r = await admin.req('POST', '/api/admin/books', { form: bookForm({ title: 'Mountain Tales', price: '250' }) });
  check('admin can add + publish a book', r.status === 201, r.data);
  const book1 = r.data.id;
  r = await admin.req('POST', '/api/admin/books', { form: bookForm({ title: 'Hidden Draft', price: '100', is_published: '0' }) });
  const draft = r.data.id;
  r = await admin.req('POST', '/api/admin/books', { form: bookForm({ title: 'Free Guide', price: '0' }) });
  const freeBook = r.data.id;
  r = await admin.req('POST', '/api/admin/books', { form: bookForm({ title: 'Business 101', price: '500', category_id: String(catId) }) });
  const book2 = r.data.id;

  r = await admin.req('GET', '/api/admin/books');
  const b1 = r.data.books.find((b) => b.id === book1);
  check('admin list shows book with PDF + cover', b1 && b1.has_pdf && b1.cover_url && b1.is_published);
  const coverUrl = b1.cover_url;
  const pdfFiles = fs.readdirSync(path.join(tmp, 'private-pdfs'));
  check('PDFs stored under random names', pdfFiles.length === 4 && pdfFiles.every((f) => /^[a-f0-9]{32}\.pdf$/.test(f)));

  console.log('\nStore (public)');
  r = await anon.req('GET', '/api/books');
  check('store lists published books only', r.data.total === 3 && !r.data.books.some((b) => b.id === draft));
  r = await anon.req('GET', '/api/books?q=mountain');
  check('search works', r.data.total === 1 && r.data.books[0].id === book1);
  r = await anon.req('GET', "/api/books?q=%25' OR 1=1 --");
  check('search is injection-safe', r.status === 200 && r.data.total === 0);
  r = await anon.req('GET', `/api/books?category=${catId}`);
  check('category filter works', r.data.total === 1 && r.data.books[0].id === book2);
  r = await anon.req('GET', '/api/books?sort=price_desc&min=100&max=300');
  check('price filter + sort works', r.data.total === 1 && r.data.books[0].price === 250);
  r = await anon.req('GET', `/api/books/${draft}`);
  check('unpublished book hidden', r.status === 404);
  r = await anon.req('GET', coverUrl);
  check('cover image is served', r.status === 200);
  r = await anon.req('GET', '/uploads/covers/../../private-pdfs/' + pdfFiles[0]);
  check('PDF not reachable through cover route', r.status !== 200);
  r = await anon.req('GET', `/api/books/${book1}/download`);
  check('download needs login', r.status === 401);
  r = await alice.req('GET', `/api/books/${book1}/download`);
  check('download blocked before purchase', r.status === 403);

  console.log('\nFree book');
  r = await alice.req('POST', '/api/checkout', { json: { book_ids: [freeBook] } });
  check('free book goes straight to library', r.status === 200 && r.data.type === 'done', r.data);
  r = await alice.req('GET', `/api/books/${freeBook}/download`);
  check('free book downloads as a PDF', r.status === 200 && Buffer.isBuffer(r.data) && r.data.subarray(0, 5).toString() === '%PDF-');

  console.log('\nCheckout validation');
  r = await alice.req('POST', '/api/checkout', { json: { book_ids: [draft], gateway: 'esewa' } });
  check('cannot buy unpublished book', r.status === 400);
  r = await alice.req('POST', '/api/checkout', { json: { book_ids: [book1], gateway: 'paypal' } });
  check('unknown gateway rejected', r.status === 400);
  r = await alice.req('POST', '/api/checkout', { json: { book_ids: [freeBook, book1], gateway: 'esewa' } });
  check('cannot re-buy an owned book', r.status === 400);
  r = await anon.req('POST', '/api/checkout', { json: { book_ids: [book1], gateway: 'esewa' } });
  check('checkout needs login', r.status === 401);

  console.log('\neSewa');
  r = await alice.req('POST', '/api/checkout', { json: { book_ids: [book1], gateway: 'esewa', total: 1, price: 1 } });
  check('eSewa checkout returns a signed form', r.status === 200 && r.data.type === 'form', r.data);
  const f = r.data.fields; const orderE = r.data.order_id;
  const expectSig = crypto.createHmac('sha256', ESEWA_SECRET).update(`total_amount=${f.total_amount},transaction_uuid=${f.transaction_uuid},product_code=EPAYTEST`).digest('base64');
  check('form signature is correct', f.signature === expectSig);
  check('amount comes from the database (250), not the browser', f.total_amount === '250');
  const esewaReturn = (over = {}, secret = ESEWA_SECRET) => {
    const payload = { transaction_code: '000AWEO', status: 'COMPLETE', total_amount: '250.0', transaction_uuid: f.transaction_uuid, product_code: 'EPAYTEST', signed_field_names: 'transaction_code,status,total_amount,transaction_uuid,product_code,signed_field_names', ...over };
    payload.signature = crypto.createHmac('sha256', secret).update(payload.signed_field_names.split(',').map((n) => `${n}=${payload[n]}`).join(',')).digest('base64');
    return Buffer.from(JSON.stringify(payload)).toString('base64');
  };
  r = await alice.req('GET', `/api/books/${book1}/download`);
  check('still no download while unpaid', r.status === 403);
  r = await alice.req('GET', '/pay/esewa/success?data=' + encodeURIComponent(esewaReturn({}, 'wrong-secret')));
  check('forged eSewa return (bad signature) rejected', r.status === 302 && r.headers.get('location').includes('error=invalid'));
  r = await alice.req('GET', `/api/orders/${orderE}`);
  check('order still pending after forged return', r.data.order.status === 'pending');
  mock.esewaMode = 'amount_mismatch';
  r = await alice.req('GET', '/pay/esewa/success?data=' + encodeURIComponent(esewaReturn()));
  r = await alice.req('GET', `/api/orders/${orderE}`);
  check('amount mismatch from eSewa -> NOT paid', r.data.order.status === 'failed', r.data.order.status);
  mock.esewaMode = 'complete';

  r = await alice.req('POST', '/api/checkout', { json: { book_ids: [book1], gateway: 'esewa' } });
  const f2 = r.data.fields; const orderE2 = r.data.order_id;
  const ret2 = (() => {
    const payload = { transaction_code: '000AWEO', status: 'COMPLETE', total_amount: '250.0', transaction_uuid: f2.transaction_uuid, product_code: 'EPAYTEST', signed_field_names: 'transaction_code,status,total_amount,transaction_uuid,product_code,signed_field_names' };
    payload.signature = crypto.createHmac('sha256', ESEWA_SECRET).update(payload.signed_field_names.split(',').map((n) => `${n}=${payload[n]}`).join(',')).digest('base64');
    return Buffer.from(JSON.stringify(payload)).toString('base64');
  })();
  mock.esewaMode = 'pending';
  await alice.req('GET', '/pay/esewa/success?data=' + encodeURIComponent(ret2));
  r = await alice.req('GET', `/api/orders/${orderE2}`);
  check('eSewa says pending -> order stays pending', r.data.order.status === 'pending');
  mock.esewaMode = 'complete';
  r = await alice.req('GET', '/pay/esewa/success?data=' + encodeURIComponent(ret2));
  check('valid eSewa return redirects to result page', r.status === 302 && r.headers.get('location') === `/order-result.html?order=${orderE2}`);
  r = await alice.req('GET', `/api/orders/${orderE2}`);
  check('verified eSewa payment -> order PAID', r.data.order.status === 'paid' && r.data.order.payment.gateway === 'esewa');
  r = await alice.req('GET', `/api/books/${book1}/download`);
  check('purchased book downloads', r.status === 200 && r.data.subarray(0, 5).toString() === '%PDF-');
  r = await alice.req('GET', '/api/library');
  check('library lists purchased + free books', r.data.books.length === 2);
  r = await anon.req('POST', '/api/auth/register', { json: { name: 'Bob', email: 'bob@test.com', password: 'GoodPass123' } });
  const bob = new Client(base); bob.cookie = anon.cookie; bob.csrf = r.data.csrf;
  r = await bob.req('GET', `/api/books/${book1}/download`);
  check("another customer can't download Alice's book", r.status === 403);
  r = await bob.req('GET', `/api/orders/${orderE2}`);
  check("another customer can't see Alice's order", r.status === 404);
  await alice.req('GET', '/pay/esewa/success?data=' + encodeURIComponent(ret2));
  r = await admin.req('GET', '/api/admin/stats?days=30');
  check('replaying the return does not double count', r.data.totals.orders_paid === 2 /* free + esewa */, r.data.totals);

  console.log('\nKhalti');
  r = await bob.req('POST', '/api/checkout', { json: { book_ids: [book2], gateway: 'khalti' } });
  check('Khalti initiate returns a redirect URL', r.status === 200 && r.data.type === 'redirect' && r.data.url.includes('pidx'), r.data);
  check('Khalti called with secret key header', mock.seen.khaltiAuth === 'Key khalti_test_secret');
  const pidx = new URL(r.data.url).searchParams.get('pidx'); const orderK = r.data.order_id;
  check('Khalti amount is in paisa (500 rupees = 50000)', mock.khalti[pidx] === 50000);
  mock.khaltiStatus = 'Pending';
  await bob.req('GET', `/pay/khalti/return?pidx=${pidx}&status=Completed`);
  r = await bob.req('GET', `/api/orders/${orderK}`);
  check("browser says 'Completed' but Khalti lookup says Pending -> NOT paid", r.data.order.status === 'pending');
  mock.khaltiStatus = 'Completed';
  r = await bob.req('POST', `/api/orders/${orderK}/verify`, { json: {} });
  check('re-check button confirms with Khalti -> PAID', r.data.order.status === 'paid');
  r = await bob.req('GET', `/pay/khalti/return?pidx=nonexistent`);
  check('unknown pidx rejected', r.status === 302 && r.headers.get('location').includes('error'));

  console.log('\nInternational card (Stripe)');
  r = await bob.req('POST', '/api/checkout', { json: { book_ids: [book1], gateway: 'stripe' } });
  check('Stripe session created', r.status === 200 && r.data.type === 'redirect', r.data);
  check('Stripe called with bearer secret', mock.seen.stripeAuth === 'Bearer sk_test_x');
  const sid = r.data.url.split('/').pop(); const orderS = r.data.order_id;
  check('Stripe amount in USD cents computed server-side', mock.stripe[sid].currency === 'usd' && mock.stripe[sid].amount_total === Math.ceil((250 * 100) / 140), mock.stripe[sid]);
  mock.stripePaid = false;
  await bob.req('GET', `/pay/stripe/return?order=${orderS}&session_id=${sid}`);
  r = await bob.req('GET', `/api/orders/${orderS}`);
  check('unpaid Stripe session -> NOT paid', r.data.order.status === 'pending');
  const body = JSON.stringify({ type: 'checkout.session.completed', data: { object: { id: sid } } });
  const t = Math.floor(Date.now() / 1000);
  const goodSig = `t=${t},v1=${crypto.createHmac('sha256', 'whsec_test').update(`${t}.${body}`).digest('hex')}`;
  r = await anon.req('POST', '/webhooks/stripe', { headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=deadbeef` }, form: body });
  check('webhook with bad signature rejected', r.status === 400);
  mock.stripePaid = true;
  r = await anon.req('POST', '/webhooks/stripe', { headers: { 'content-type': 'application/json', 'stripe-signature': goodSig }, form: body });
  check('webhook with good signature accepted', r.status === 200);
  r = await bob.req('GET', `/api/orders/${orderS}`);
  check('webhook + Stripe re-check -> order PAID', r.data.order.status === 'paid');

  console.log('\nAdmin reports & management');
  r = await admin.req('GET', '/api/admin/stats?days=30');
  check('stats revenue = 250 (eSewa) + 500 (Khalti) + 250 (Stripe order) = 1000', r.data.totals.revenue_all === 1000, r.data.totals);
  check('stats by gateway present', r.data.by_gateway.some((g) => g.gateway === 'khalti'));
  check('top books present', r.data.top_books.length >= 2);
  r = await admin.req('GET', '/api/admin/reports/sales.csv?days=30');
  check('sales CSV downloads', r.status === 200 && r.data.includes('order_id') && r.data.includes('alice@test.com'));
  r = await admin.req('GET', '/api/admin/orders?status=paid');
  check('admin sees paid orders', r.data.total === 4, r.data.total);
  r = await admin.req('GET', '/api/admin/customers');
  check('admin sees customers with spend', r.data.customers.length === 2 && r.data.customers.find((c) => c.email === 'alice@test.com').spent === 250);
  r = await admin.req('DELETE', `/api/admin/books/${book1}`);
  check('cannot delete a book customers bought', r.status === 409);
  r = await admin.req('PATCH', `/api/admin/books/${book1}/publish`, { json: { published: false } });
  r = await anon.req('GET', `/api/books/${book1}`);
  check('unpublish hides book from store', r.status === 404);
  r = await alice.req('GET', `/api/books/${book1}/download`);
  check('buyers can still download an unpublished book', r.status === 200);
  r = await admin.req('PUT', `/api/admin/books/${draft}`, { form: bookForm({ title: 'Edited Draft', price: '120', is_published: '1' }, { pdf: null, cover: null }) });
  check('admin can edit a book (details)', r.status === 200, r.data);
  r = await admin.req('GET', '/api/admin/books');
  check('edit saved', r.data.books.find((b) => b.id === draft).title === 'Edited Draft');
  const before = fs.readdirSync(path.join(tmp, 'private-pdfs')).length;
  r = await admin.req('DELETE', `/api/admin/books/${draft}`);
  check('admin can delete an unsold book + its file', r.status === 200 && fs.readdirSync(path.join(tmp, 'private-pdfs')).length === before - 1);
  r = await admin.req('PATCH', `/api/admin/customers/${(await admin.req('GET', '/api/admin/customers')).data.customers.find((c) => c.email === 'bob@test.com').id}`, { json: { is_active: false } });
  r = await bob.req('GET', '/api/me');
  check('disabled customer is logged out at once', r.data.user === null);
  r = await new Client(base).login('bob@test.com', 'GoodPass123');
  check('disabled customer cannot log in', r.status === 403);

  console.log(`\n${passed} passed, ${failed} failed\n`);
  server.close(); m.server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
