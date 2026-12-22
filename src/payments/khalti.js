'use strict';
// Khalti ePayment (https://docs.khalti.com/khalti-epayment)
//  1. Server calls /epayment/initiate/  -> gets { pidx, payment_url }
//  2. Browser is sent to payment_url. Khalti returns the customer to /pay/khalti/return?pidx=...
//  3. Server calls /epayment/lookup/ (the official way to confirm) before marking paid.
const cfg = require('../config');
const { callJson } = require('./net');

const g = () => cfg.gateways.khalti;
const headers = () => ({ Authorization: `Key ${g().secret}`, 'Content-Type': 'application/json' });

async function initiate({ order, payment, user }) {
  const r = await callJson(`${g().apiBase}/epayment/initiate/`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({
      return_url: `${cfg.baseUrl}/pay/khalti/return`,
      website_url: cfg.baseUrl,
      amount: payment.amount, // paisa
      purchase_order_id: String(order.id),
      purchase_order_name: `PUSTAKGHAR order ${order.id}`,
      customer_info: { name: user.name, email: user.email },
    }),
  });
  if (!r.ok || !r.data || !r.data.pidx || !r.data.payment_url) {
    console.error('[khalti] initiate failed', r.status, r.text.slice(0, 300));
    throw new Error('Khalti did not accept the payment request.');
  }
  return { type: 'redirect', url: r.data.payment_url, providerRef: r.data.pidx };
}

async function verify(payment) {
  const r = await callJson(`${g().apiBase}/epayment/lookup/`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ pidx: payment.provider_ref }),
  });
  if (!r.ok || !r.data) return { status: 'pending', raw: { http: r.status } };
  const d = r.data;
  const raw = { status: d.status, total_amount: d.total_amount, transaction_id: d.transaction_id };
  if (d.status === 'Completed') {
    if (Number(d.total_amount) === payment.amount) return { status: 'completed', reference: d.transaction_id || null, raw };
    return { status: 'failed', raw: { ...raw, problem: 'amount mismatch' } };
  }
  if (['Expired', 'User canceled', 'Refunded', 'Partially Refunded'].includes(d.status)) return { status: 'failed', raw };
  return { status: 'pending', raw }; // Pending / Initiated
}

module.exports = { initiate, verify };
