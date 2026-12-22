'use strict';
// Shared book helpers + safe file storage for PDFs and cover images.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cfg = require('./config');
const { db } = require('./db');
const { HttpError } = require('./errors');

/** Price in US cents for the international gateway. */
function usdCents(book) {
  if (!book.price) return 0;
  if (book.price_usd_cents) return book.price_usd_cents;
  return Math.max(50, Math.ceil((book.price * 100) / cfg.usdNprRate)); // Stripe minimum is $0.50
}

function publicBook(b, { full = false } = {}) {
  return {
    id: b.id,
    title: b.title,
    author: b.author,
    description: full ? b.description : b.description.slice(0, 180),
    price: b.price,
    usd_cents: usdCents(b),
    cover_url: b.cover_file ? `/uploads/covers/${b.cover_file}` : null,
    category_id: b.category_id,
    category_name: b.category_name || null,
    pages: b.pages,
    language: b.language,
    created_at: b.created_at,
  };
}

function userOwnsBook(userId, bookId) {
  return !!db.prepare(
    `SELECT 1 FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE o.user_id = ? AND o.status = 'paid' AND oi.book_id = ? LIMIT 1`
  ).get(userId, bookId);
}

// ---------- upload validation (we look at the real file bytes, not the file name) ----------
function isPdf(buf) {
  return buf.subarray(0, 1024).indexOf('%PDF-') !== -1;
}
function imageExt(buf) {
  if (buf.length > 12 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return '.png';
  if (buf.length > 12 && buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return '.webp';
  return null;
}

function writeRandom(dir, ext, data) {
  const name = crypto.randomBytes(16).toString('hex') + ext;
  fs.writeFileSync(path.join(dir, name), data, { flag: 'wx', mode: 0o600 });
  return name;
}

function savePdf(file) {
  if (file.data.length > cfg.maxPdfBytes) {
    throw new HttpError(400, `PDF is too big. Maximum is ${Math.round(cfg.maxPdfBytes / 1048576)} MB.`);
  }
  if (!isPdf(file.data)) throw new HttpError(400, 'The book file must be a real PDF.');
  return { name: writeRandom(cfg.pdfDir, '.pdf', file.data), size: file.data.length };
}

function saveCover(file) {
  if (file.data.length > cfg.maxCoverBytes) throw new HttpError(400, 'Cover image must be smaller than 3 MB.');
  const ext = imageExt(file.data);
  if (!ext) throw new HttpError(400, 'Cover must be a JPG, PNG or WEBP image.');
  return writeRandom(cfg.coverDir, ext, file.data);
}

const SAFE_NAME = /^[a-f0-9]{32}\.(pdf|jpg|png|webp)$/;
function removeFile(dir, name) {
  if (!name || !SAFE_NAME.test(name)) return;
  fs.unlink(path.join(dir, name), () => {});
}

module.exports = { usdCents, publicBook, userOwnsBook, savePdf, saveCover, removeFile, SAFE_NAME };
