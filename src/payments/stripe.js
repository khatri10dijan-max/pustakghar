'use strict';
// International card payments with Stripe Checkout (hosted page, so card numbers never touch our server).
// Uses Stripe's official REST API directly. We confirm payment by retrieving the session from Stripe
// and by verifying signed webhooks. Needs a Stripe account (see docs/PAYMENTS.md).
const crypto = require('crypto');
const cfg = require('../config');
const { callJson } = require('./net');
const { safeEqual } = require('../auth');

const g = () => cfg.gateways.stripe;
const auth = () => ({ Authorization: `Bearer ${g().secret}` });

async function initiate({ order, payment, user }) {
  const p = new URLSearchParams();
  p.set('mode', 'payment');
  p.set('success_url', `${cfg.baseUrl}/pay/stripe/return?order=${order.id}&session_id={CHECKOUT_SESSION_ID}`);
  p.set('cancel_url', `${cfg.baseUrl}/pay/stripe/cancel?order=${order.id}`);
  p.set('client_reference_id', String(order.id));
  p.set('customer_email', user.email);
  p.set('line_items[0][quantity]', '1');
  p.set('line_items[0][price_data][currency]', payment.currency.toLowerCase());
  p.set('line_items[0][price_data][unit_amount]', String(payment.amount));
  p.set('line_items[0][price_data][product_data][name]', `PUSTAKGHAR eBooks (order ${order.id})`);
  p.set('metadata[order_id]', String(order.id));
  const r = await callJson(`${g().apiBase}/checkout/sessions`, {
    method: 'POST',
    headers: { ...auth(), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: p.toString(),
  });
  if (!r.ok || !r.data || !r.data.url) {
    console.error('[stripe] create session failed', r.status, r.text.slice(0, 300));
    throw new Error('Stripe did not accept the payment request.');
  }
  return { type: 'redirect', url: r.data.url, providerRef: r.data.id };
}

async function verify(payment) {
  const r = await callJson(`${g().apiBase}/checkout/sessions/${encodeURIComponent(payment.provider_ref)}`, { headers: auth() });
  if (!r.ok || !r.data) return { status: 'pending', raw: { http: r.status } };
  const d = r.data;
  const raw = { payment_status: d.payment_status, status: d.status, amount_total: d.amount_total, currency: d.currency };
  if (d.payment_status === 'paid') {
    const ok = d.amount_total === payment.amount &&
      String(d.currency).toUpperCase() === payment.currency &&
      String(d.client_reference_id) === String(payment.order_id);
    if (ok) return { status: 'completed', reference: typeof d.payment_intent === 'string' ? d.payment_intent : d.id, raw };
    return { status: 'failed', raw: { ...raw, problem: 'amount or order mismatch' } };
  }
  if (d.status === 'expired') return { status: 'failed', raw };
  return { status: 'pending', raw };
}

/** Check Stripe's webhook signature ("Stripe-Signature" header). Returns the event or null. */
function parseWebhook(rawBody, header) {
  const secret = g().webhookSecret;
  if (!secret || !header) return null;
  const parts = Object.fromEntries(String(header).split(',').map((kv) => kv.split('=')).filter((x) => x.length === 2));
  const t = parts.t;
  if (!t || !parts.v1 || Math.abs(Date.now() / 1000 - Number(t)) > 300) return null;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody.toString('utf8')}`).digest('hex');
  if (!safeEqual(expected, parts.v1)) return null;
  try { return JSON.parse(rawBody.toString('utf8')); } catch (_) { return null; }
}

module.exports = { initiate, verify, parseWebhook };
