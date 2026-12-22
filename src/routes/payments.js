'use strict';
// Where the gateways send the customer back to. We never trust the browser: each return
// triggers a server-to-server check with the gateway before the order becomes "paid".
const { db } = require('../db');
const { router } = require('../http');
const payments = require('../payments');

const result = (res, orderId, extra = '') => res.redirect(`/order-result.html?order=${Number(orderId) || 0}${extra}`);
const findPayment = (gateway, ref) =>
  ref ? db.prepare('SELECT * FROM payments WHERE gateway = ? AND provider_ref = ?').get(gateway, String(ref).slice(0, 200)) : null;

// ---- eSewa ----
router.get('/pay/esewa/success', async (req, res) => {
  const data = payments.modules.esewa.parseReturn(req.query.data);
  const p = data && findPayment('esewa', data.transaction_uuid);
  if (!p) return res.redirect('/order-result.html?error=invalid');
  await payments.verifyPayment(p.id);
  result(res, p.order_id);
});
router.get('/pay/esewa/failure', (req, res) => result(res, req.query.order, '&cancelled=1'));

// ---- Khalti ----
router.get('/pay/khalti/return', async (req, res) => {
  const p = findPayment('khalti', req.query.pidx);
  if (!p) return res.redirect('/order-result.html?error=invalid');
  await payments.verifyPayment(p.id);
  result(res, p.order_id);
});

// ---- Stripe ----
router.get('/pay/stripe/return', async (req, res) => {
  const p = findPayment('stripe', req.query.session_id);
  if (!p) return res.redirect('/order-result.html?error=invalid');
  await payments.verifyPayment(p.id);
  result(res, p.order_id);
});
router.get('/pay/stripe/cancel', (req, res) => result(res, req.query.order, '&cancelled=1'));

// Stripe calls this by itself (signed). We still re-check the session with Stripe.
router.post('/webhooks/stripe', { noCsrf: true }, async (req, res) => {
  const raw = await req.raw(1024 * 1024);
  const event = payments.modules.stripe.parseWebhook(raw, req.headers['stripe-signature']);
  if (!event) return res.json({ error: 'Invalid signature.' }, 400);
  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    const sessionId = event.data && event.data.object && event.data.object.id;
    const p = findPayment('stripe', sessionId);
    if (p) await payments.verifyPayment(p.id);
  }
  res.json({ received: true });
});
