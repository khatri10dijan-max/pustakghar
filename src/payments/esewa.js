'use strict';
// eSewa ePay v2 (https://developer.esewa.com.np/pages/Epay-V2)
//  1. We build a signed form; the browser POSTs it to eSewa.
//  2. eSewa sends the customer back to /pay/esewa/success?data=<base64 JSON>.
//  3. We check the signature AND ask eSewa's status API (server-to-server) before marking paid.
const crypto = require('crypto');
const cfg = require('../config');
const { callJson } = require('./net');
const { safeEqual } = require('../auth');

const g = () => cfg.gateways.esewa;

function sign(fields, names) {
  const message = names.map((n) => `${n}=${fields[n]}`).join(',');
  return crypto.createHmac('sha256', g().secret).update(message).digest('base64');
}

const rupees = (paisa) => String(paisa / 100);

async function initiate({ order, payment }) {
  const total = rupees(payment.amount);
  const fields = {
    amount: total,
    tax_amount: '0',
    total_amount: total,
    transaction_uuid: payment.provider_ref,
    product_code: g().productCode,
    product_service_charge: '0',
    product_delivery_charge: '0',
    success_url: `${cfg.baseUrl}/pay/esewa/success`,
    failure_url: `${cfg.baseUrl}/pay/esewa/failure?order=${order.id}`,
    signed_field_names: 'total_amount,transaction_uuid,product_code',
  };
  fields.signature = sign(fields, ['total_amount', 'transaction_uuid', 'product_code']);
  return { type: 'form', action: g().formUrl, fields };
}

/** Decode + verify the ?data= value eSewa sends to our success URL. Returns the data or null. */
function parseReturn(dataB64) {
  try {
    const data = JSON.parse(Buffer.from(String(dataB64), 'base64').toString('utf8'));
    const names = String(data.signed_field_names || '').split(',').filter(Boolean);
    if (!names.length || !data.signature) return null;
    if (!safeEqual(sign(data, names), data.signature)) return null;
    return data;
  } catch (_) {
    return null;
  }
}

/** Ask eSewa directly whether this transaction was paid. */
async function verify(payment) {
  const qs = new URLSearchParams({
    product_code: g().productCode,
    total_amount: rupees(payment.amount),
    transaction_uuid: payment.provider_ref,
  });
  const r = await callJson(`${g().statusUrl}?${qs}`);
  if (!r.ok || !r.data) return { status: 'pending', raw: { http: r.status } };
  const d = r.data;
  const raw = { status: d.status, ref_id: d.ref_id, total_amount: d.total_amount, transaction_uuid: d.transaction_uuid };
  const sameAmount = Number(d.total_amount) === payment.amount / 100;
  const sameTxn = !d.transaction_uuid || d.transaction_uuid === payment.provider_ref;
  if (d.status === 'COMPLETE' && sameAmount && sameTxn) return { status: 'completed', reference: d.ref_id || null, raw };
  if (d.status === 'COMPLETE') return { status: 'failed', raw: { ...raw, problem: 'amount or id mismatch' } };
  if (d.status === 'CANCELED' || d.status === 'FULL_REFUND') return { status: 'failed', raw };
  return { status: 'pending', raw };
}

module.exports = { initiate, verify, parseReturn };
