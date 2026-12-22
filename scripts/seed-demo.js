'use strict';
// Adds 4 clearly-labelled SAMPLE books (tiny generated PDFs) so you can try the shop
// and test payments in sandbox mode.   npm run seed-demo
// Delete them from the admin dashboard before you open your real shop.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cfg = require('../src/config');
const { db } = require('../src/db');
const boot = require('../src/bootstrap');

function makePdf(title, lines) {
  const esc = (s) => s.replace(/[\\()]/g, '\\$&');
  let content = `BT /F1 22 Tf 72 720 Td (${esc(title)}) Tj ET\n`;
  lines.forEach((l, i) => { content += `BT /F1 12 Tf 72 ${680 - i * 20} Td (${esc(l)}) Tj ET\n`; });
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}endstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  offsets.forEach((o) => { out += `${String(o).padStart(10, '0')} 00000 n \n`; });
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

boot.seedCategories();
const cat = (name) => (db.prepare('SELECT id FROM categories WHERE name = ?').get(name) || {}).id || null;

const demo = [
  ['Sample: The Mountain Trail', 'Demo Author', 'Nepali Literature', 250, 'A sample book so you can test buying and downloading.'],
  ['Sample: Learn Business Basics', 'Demo Author', 'Business', 450, 'A sample business book for testing the store.'],
  ['Sample: Code for Beginners', 'Demo Author', 'Technology', 150, 'A sample technology book for testing the store.'],
  ['Sample: Free Reading Guide', 'Demo Author', 'Education', 0, 'A free sample, downloadable by any logged-in customer.'],
];

for (const [title, author, category, price, description] of demo) {
  if (db.prepare('SELECT 1 FROM books WHERE title = ?').get(title)) continue;
  const pdf = makePdf(title, ['This is a SAMPLE PDF created by PUSTAKGHAR for testing.', 'Delete this book from the admin dashboard before going live.']);
  const name = crypto.randomBytes(16).toString('hex') + '.pdf';
  fs.writeFileSync(path.join(cfg.pdfDir, name), pdf, { mode: 0o600 });
  db.prepare(
    `INSERT INTO books (title, author, description, category_id, price, pdf_file, pdf_size, pages, is_published)
     VALUES (?,?,?,?,?,?,?,1,1)`
  ).run(title, author, description, cat(category), price, name, pdf.length);
  console.log('Added:', title);
}
console.log('\nDemo books ready. Open the store to see them.\n');
