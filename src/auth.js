'use strict';
// Passwords (scrypt), login sessions, rate limiting and access guards.
const crypto = require('crypto');
const { promisify } = require('util');
const { db } = require('./db');
const cfg = require('./config');
const { HttpError } = require('./errors');

const scrypt = promisify(crypto.scrypt);
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
const COOKIE = 'pg_sid';

async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(pw, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), hash.toString('base64')].join('$');
}

async function verifyPassword(pw, stored) {
  const parts = String(stored).split('$');
  if (parts[0] !== 'scrypt' || parts.length !== 6) return false;
  const [, n, r, p, salt, hash] = parts;
  const expected = Buffer.from(hash, 'base64');
  const got = await scrypt(pw, Buffer.from(salt, 'base64'), expected.length, { N: +n, r: +r, p: +p });
  return crypto.timingSafeEqual(got, expected);
}

// Spend the same time for unknown emails so attackers can't tell which emails exist.
let dummyHash = null;
async function dummyVerify(pw) {
  if (!dummyHash) dummyHash = await hashPassword('not-a-real-password');
  await verifyPassword(pw, dummyHash);
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function safeEqual(a, b) {
  const A = Buffer.from(String(a || ''));
  const B = Buffer.from(String(b || ''));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}

function cookieHeader(name, value, maxAgeSeconds) {
  let c = `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
  if (cfg.secureCookies) c += '; Secure';
  return c;
}

function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const csrf = crypto.randomBytes(24).toString('hex');
  const maxAge = cfg.sessionDays * 86400;
  db.prepare('INSERT INTO sessions (token_hash, user_id, csrf, expires_at) VALUES (?,?,?,?)')
    .run(sha256(token), userId, csrf, Date.now() + maxAge * 1000);
  res.setHeader('Set-Cookie', cookieHeader(COOKIE, token, maxAge));
  return csrf;
}

function destroySession(req, res) {
  if (req.session) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.session.hash);
  res.setHeader('Set-Cookie', cookieHeader(COOKIE, '', 0));
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

/** Fills req.user and req.session when a valid login cookie is present. */
function loadSession(req) {
  req.user = null;
  req.session = null;
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return;
  const hash = sha256(token);
  const row = db.prepare(
    `SELECT s.csrf, s.expires_at, u.id, u.name, u.email, u.role, u.is_active
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`
  ).get(hash);
  if (!row || row.expires_at < Date.now() || !row.is_active) return;
  req.user = { id: row.id, name: row.name, email: row.email, role: row.role };
  req.session = { hash, csrf: row.csrf };
}

function purgeExpiredSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
}

// ---- simple in-memory rate limiter ----
const buckets = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset < now) {
    b = { count: 0, reset: now + windowMs };
    buckets.set(key, b);
  }
  b.count += 1;
  if (b.count > max) throw new HttpError(429, 'Too many attempts. Please wait a few minutes and try again.');
}
setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (b.reset < now) buckets.delete(k);
}, 60000).unref();

// ---- guards (use them as the first handler of a route) ----
function requireAuth(req) {
  if (!req.user) throw new HttpError(401, 'Please log in first.');
}
function requireAdmin(req) {
  if (!req.user) throw new HttpError(401, 'Please log in first.');
  if (req.user.role !== 'admin') throw new HttpError(403, 'Admin access only.');
}

module.exports = {
  hashPassword, verifyPassword, dummyVerify, safeEqual, sha256,
  createSession, destroySession, loadSession, purgeExpiredSessions,
  rateLimit, requireAuth, requireAdmin, COOKIE,
};
