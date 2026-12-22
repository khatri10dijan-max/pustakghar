'use strict';
// One place that starts payments and confirms them. A payment is only ever marked
// "completed" after the gateway's own server confirms it (verify()). Nothing is simulated.
const crypto = require('crypto');
const cfg = require('../config');
const { db, tx } = require('../db');
const { usdCents } = require('../books');

const modules = {
  esewa: require('./esewa'),
  khalti: require('./khalti'),
  stripe: require('./stripe'),
};

const LABELS = {
  esewa: { label: 'eSewa', note: 'Pay with your eSewa wallet' },
  khalti: { label: 'Khalti', note: 'Pay with Khalti wallet or banking' },
  stripe: { label: 'Card (International)', note: 'Visa / Mastercard, charged in US dollars' },
};

function listGateways() {
  return Object.keys(modules).map((id) => ({
    id, ...LABELS[id], enabled: cfg.gateways[id].enabled,
    ...(id === 'esewa' && cfg.gateways.esewa.enabled ? { sandbox: !cfg.gateways.esewa.live } : {}),
    ...(id === 'khalti' && cfg.gateways.khalti.enabled ? { sandbox: !cfg.gateways.khalti.live } : {}),
  }));
}

/** Create the payment row and ask the gateway to start the payment. */
async function start(gateway, order, items, user) {
  if (!modules[gateway] || !cfg.gateways[gateway].enabled) throw new Error('gateway disabled');
  const isUsd = gateway === 'stripe';
  const amount = isUsd
    ? items.reduce((s, b) => s + usdCents(b), 0)
    : order.total * 100; // paisa
  const currency = isUsd ? 'USD' : 'NPR';
  const providerRef = gateway === 'esewa' ? `PG-${order.id}-${crypto.randomBytes(4).toString('hex')}` : null;

  const paymentId = db.prepare(
    `INSERT INTO payments (order_id, gateway, amount, currency, provider_ref) VALUES (?,?,?,?,?)`
  ).run(order.id, gateway, amount, currency, providerRef).lastInsertRowid;
  const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);

  try {
    const result = await modules[gateway].initiate({ order, payment, user });
    if (result.providerRef) {
      db.prepare('UPDATE payments SET provider_ref = ? WHERE id = ?').run(result.providerRef, paymentId);
    }
    return result;
  } catch (e) {
    markFailed(paymentId, order.id, { error: String(e.message || e).slice(0, 200) });
    throw e;
  }
}

function markFailed(paymentId, orderId, raw) {
  tx(() => {
    db.prepare(`UPDATE payments SET status='failed', raw=?, verified_at=datetime('now') WHERE id=? AND status!='completed'`)
      .run(JSON.stringify(raw || {}).slice(0, 4000), paymentId);
    db.prepare(`UPDATE orders SET status='failed' WHERE id=? AND status='pending'`).run(orderId);
  });
}

/** Apply a verified result to the database. Safe to call many times (idempotent). */
function settle(paymentId, result) {
  tx(() => {
    const p = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
    if (!p || p.status === 'completed') return;
    const raw = JSON.stringify(result.raw || {}).slice(0, 4000);
    if (result.status === 'completed') {
      db.prepare(`UPDATE payments SET status='completed', reference=?, raw=?, verified_at=datetime('now') WHERE id=?`)
        .run(result.reference || null, raw, paymentId);
      db.prepare(`UPDATE orders SET status='paid', paid_at=datetime('now') WHERE id=? AND status!='paid'`).run(p.order_id);
    } else if (result.status === 'failed') {
      db.prepare(`UPDATE payments SET status='failed', raw=?, verified_at=datetime('now') WHERE id=?`).run(raw, paymentId);
      db.prepare(`UPDATE orders SET status='failed' WHERE id=? AND status='pending'`).run(p.order_id);
    }
  });
}

/** Ask the gateway about a payment and update our records. Returns the order status. */
async function verifyPayment(paymentId) {
  const p = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
  if (!p) return null;
  if (p.status !== 'completed' && modules[p.gateway] && cfg.gateways[p.gateway].enabled) {
    try {
      settle(p.id, await modules[p.gateway].verify(p));
    } catch (e) {
      console.error(`[${p.gateway}] verify error:`, e.message);
    }
  }
  return db.prepare('SELECT status FROM orders WHERE id = ?').get(p.order_id).status;
}

/** A free order (total = 0) needs no gateway. */
function completeFreeOrder(orderId) {
  tx(() => {
    db.prepare(`INSERT INTO payments (order_id, gateway, amount, currency, status, verified_at)
                VALUES (?, 'free', 0, 'NPR', 'completed', datetime('now'))`).run(orderId);
    db.prepare(`UPDATE orders SET status='paid', paid_at=datetime('now') WHERE id=?`).run(orderId);
  });
}

module.exports = { modules, listGateways, start, verifyPayment, settle, completeFreeOrder };
