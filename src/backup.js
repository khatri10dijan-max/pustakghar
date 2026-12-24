'use strict';
// Free-hosting backup: keeps an encrypted copy of data/ in a PRIVATE GitHub repo.
// Turned on only when BACKUP_REPO, BACKUP_TOKEN and BACKUP_KEY are all set.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cfg = require('./config');

const { BACKUP_REPO: repo, BACKUP_TOKEN: token, BACKUP_KEY: pass } = process.env;
const api = process.env.BACKUP_API || 'https://api.github.com';
const enabled = !!(repo && token && pass);
const DIRS = [['pdfs', () => cfg.pdfDir], ['covers', () => cfg.coverDir]];

let key;
const getKey = () => key || (key = crypto.scryptSync(pass, `pustakghar:${repo}`, 32));
function encrypt(data) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const body = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}
function decrypt(buf) {
  const d = crypto.createDecipheriv('aes-256-gcm', getKey(), buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]);
}

function gh(url, opts = {}, accept = 'application/vnd.github+json') {
  return fetch(`${api}/repos/${repo}${url}`, {
    ...opts,
    signal: AbortSignal.timeout(5 * 60 * 1000),
    headers: { Authorization: `Bearer ${token}`, Accept: accept, 'User-Agent': 'pustakghar' },
  });
}
async function must(res, what) {
  if (!res.ok) throw new Error(`Backup: ${what} failed (HTTP ${res.status})`);
  return res;
}
async function list(dir) {
  const res = await gh(dir ? `/contents/${dir}` : '/contents');
  if (res.status === 404) return [];
  return (await must(res, `list ${dir}`)).json();
}
async function download(file) {
  const res = await must(await gh(`/contents/${file}`, {}, 'application/vnd.github.raw+json'), `download ${file}`);
  return decrypt(Buffer.from(await res.arrayBuffer()));
}
async function upload(file, data, sha) {
  const body = JSON.stringify({ message: `backup ${file}`, content: encrypt(data).toString('base64'), sha });
  const res = await must(await gh(`/contents/${file}`, { method: 'PUT', body }), `upload ${file}`);
  return (await res.json()).content.sha;
}

// Runs before the database is opened. Never overwrites an existing local database.
async function restore() {
  if (!enabled) return;
  const info = await (await must(await gh(''), 'open repo (check BACKUP_REPO and BACKUP_TOKEN)')).json();
  if (!info.private) throw new Error('Backup: the backup repository must be PRIVATE.');
  if (fs.existsSync(cfg.dbFile)) return;
  if (!(await list('')).some((f) => f.name === 'db.enc')) return console.log('  Backup: nothing saved yet.');
  for (const [name, dir] of DIRS) {
    fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
    for (const f of await list(name)) {
      fs.writeFileSync(path.join(dir(), f.name.replace(/\.enc$/, '')), await download(`${name}/${f.name}`), { mode: 0o600 });
    }
  }
  // Written last: a half-finished restore is retried on the next start.
  fs.writeFileSync(cfg.dbFile, await download('db.enc'), { mode: 0o600 });
  console.log('  Backup: data restored.');
}

let lastHash, dbSha, saved, running = null;
async function saveOnce() {
  const { db } = require('./db');
  if (!saved) {
    saved = new Set();
    for (const [name] of DIRS) for (const f of await list(name)) saved.add(`${name}/${f.name}`);
    dbSha = (await list('')).find((f) => f.name === 'db.enc')?.sha;
  }
  const snap = path.join(cfg.dataDir, 'snapshot.tmp');
  fs.rmSync(snap, { force: true });
  db.exec(`VACUUM INTO '${snap.replace(/'/g, "''")}'`);
  const data = fs.readFileSync(snap);
  fs.rmSync(snap, { force: true });
  // Files first, so the saved database never points to a missing file.
  for (const [name, dir] of DIRS) {
    for (const file of fs.readdirSync(dir())) {
      const remote = `${name}/${file}.enc`;
      if (saved.has(remote)) continue;
      await upload(remote, fs.readFileSync(path.join(dir(), file)));
      saved.add(remote);
    }
  }
  const hash = crypto.createHash('sha256').update(data).digest('hex');
  if (hash === lastHash) return;
  dbSha = await upload('db.enc', data, dbSha);
  lastHash = hash;
}
function save() {
  if (!enabled) return Promise.resolve();
  if (running) return running.then(save);
  running = saveOnce()
    .catch((e) => { saved = undefined; console.error(e.message); })
    .finally(() => { running = null; });
  return running;
}

let timer;
function soon() {
  if (!enabled || timer) return;
  timer = setTimeout(() => { timer = undefined; save(); }, 3000);
}
function watch() {
  if (!enabled) return console.log('  Backup: off');
  console.log('  Backup: on');
  save();
  setInterval(save, 60000).unref();
  process.once('SIGTERM', () => save().finally(() => process.exit(0)));
}

module.exports = { restore, soon, watch, save };

if (require.main === module) {
  restore().catch((e) => { console.error(e.message); process.exit(1); });
}
