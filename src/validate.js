'use strict';
const { HttpError } = require('./errors');

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function str(value, { name = 'Field', min = 0, max = 255, multiline = false } = {}) {
  let v = value == null ? '' : String(value);
  v = v.replace(CONTROL_RE, '');
  if (!multiline) v = v.replace(/[\r\n]+/g, ' ');
  v = v.trim();
  if (v.length < min) throw new HttpError(400, `${name} is required.`);
  if (v.length > max) throw new HttpError(400, `${name} must be at most ${max} characters.`);
  return v;
}

function email(value) {
  const v = str(value, { name: 'Email', min: 3, max: 254 }).toLowerCase();
  if (!EMAIL_RE.test(v)) throw new HttpError(400, 'Please enter a valid email address.');
  return v;
}

function password(value) {
  const v = typeof value === 'string' ? value : '';
  if (v.length < 8) throw new HttpError(400, 'Password must be at least 8 characters.');
  if (v.length > 128) throw new HttpError(400, 'Password is too long.');
  return v;
}

function int(value, { name = 'Value', min = 0, max = 2147483647, optional = false } = {}) {
  if (value === undefined || value === null || String(value).trim() === '') {
    if (optional) return null;
    throw new HttpError(400, `${name} is required.`);
  }
  const s = String(value).trim();
  if (!/^-?\d+$/.test(s)) throw new HttpError(400, `${name} must be a whole number.`);
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    throw new HttpError(400, `${name} must be between ${min} and ${max}.`);
  }
  return n;
}

function slugify(text) {
  const s = String(text).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || 'category';
}

module.exports = { str, email, password, int, slugify };
