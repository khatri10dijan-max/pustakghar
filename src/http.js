'use strict';
// A tiny web framework: routing, body reading, security headers, static files.
// (Written with Node's built-in "http" module so nothing needs to be installed.)
const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const { HttpError } = require('./errors');
const { loadSession, safeEqual } = require('./auth');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.pdf': 'application/pdf',
};

// ---------------- routing ----------------
const routes = [];
function add(method, pattern, ...args) {
  let opts = {};
  if (args.length && typeof args[0] === 'object') opts = args.shift();
  const keys = [];
  const source = pattern
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/:([a-z_]+)/gi, (_, k) => { keys.push(k); return '([^/]+)'; });
  routes.push({ method, re: new RegExp('^' + source + '/?$'), keys, handlers: args, opts });
}
const router = {
  get: (p, ...h) => add('GET', p, ...h),
  post: (p, ...h) => add('POST', p, ...h),
  put: (p, ...h) => add('PUT', p, ...h),
  patch: (p, ...h) => add('PATCH', p, ...h),
  delete: (p, ...h) => add('DELETE', p, ...h),
};

// ---------------- helpers ----------------
function clientIp(req) {
  if (cfg.trustProxy) {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (xff.length) return xff[xff.length - 1]; // the address our own proxy saw
  }
  return req.socket.remoteAddress || 'unknown';
}

function applySecurityHeaders(res) {
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; " +
    "connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (cfg.secureCookies) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

function checkOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // non-browser callers (e.g. Stripe webhooks) send none
  try {
    const host = new URL(origin).host;
    return host === new URL(cfg.baseUrl).host || host === req.headers.host;
  } catch (_) {
    return false;
  }
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    if (req._body) return resolve(req._body);
    const declared = parseInt(req.headers['content-length'] || '0', 10);
    if (declared > limit) {
      req.resume();
      return reject(new HttpError(413, 'That file or request is too large.'));
    }
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', (c) => {
      if (failed) return;
      size += c.length;
      if (size > limit) {
        failed = true;
        chunks.length = 0;
        reject(new HttpError(413, 'That file or request is too large.'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (failed) return;
      req._body = Buffer.concat(chunks);
      resolve(req._body);
    });
    req.on('error', reject);
  });
}

function parseMultipart(buf, boundary) {
  const delim = Buffer.from('--' + boundary);
  const fields = {};
  const files = {};
  let pos = buf.indexOf(delim);
  while (pos !== -1) {
    let start = pos + delim.length;
    if (buf[start] === 45 && buf[start + 1] === 45) break; // closing "--"
    start += 2; // skip CRLF after boundary
    const next = buf.indexOf(delim, start);
    if (next === -1) break;
    const part = buf.subarray(start, next - 2); // drop CRLF before next boundary
    const headEnd = part.indexOf('\r\n\r\n');
    if (headEnd !== -1) {
      const head = part.subarray(0, headEnd).toString('utf8');
      const data = part.subarray(headEnd + 4);
      const disp = /content-disposition:[^\r\n]*/i.exec(head);
      const name = disp && /[; ]name="([^"]*)"/i.exec(disp[0]);
      const filename = disp && /filename="([^"]*)"/i.exec(disp[0]);
      const ctype = /content-type:\s*([^\r\n;]+)/i.exec(head);
      if (name) {
        if (filename) {
          if (filename[1] && data.length) {
            files[name[1]] = { filename: filename[1], contentType: ctype ? ctype[1].trim() : '', data };
          }
        } else {
          fields[name[1]] = data.toString('utf8');
        }
      }
    }
    pos = next;
  }
  return { fields, files };
}

function sendFile(req, res, file, { type, cache = 'no-cache', download, status = 200 } = {}) {
  return new Promise((resolve) => {
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) {
        res.json({ error: 'Not found.' }, 404);
        return resolve();
      }
      const headers = {
        'Content-Type': type || MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Content-Length': st.size,
        'Cache-Control': cache,
      };
      if (download) {
        const ascii = download.replace(/[^A-Za-z0-9._-]+/g, '_');
        headers['Content-Disposition'] = `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(download)}`;
      } else {
        const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
        headers.ETag = etag;
        if (req.headers['if-none-match'] === etag) {
          res.writeHead(304, { ETag: etag, 'Cache-Control': cache });
          res.end();
          return resolve();
        }
      }
      res.writeHead(status, headers);
      if (req.method === 'HEAD') { res.end(); return resolve(); }
      const stream = fs.createReadStream(file);
      stream.on('error', () => res.destroy());
      stream.on('close', resolve);
      stream.pipe(res);
    });
  });
}

async function serveStatic(req, res) {
  let rel = req.path;
  if (rel === '/') rel = '/index.html';
  if (!path.extname(rel)) rel += '.html'; // /store -> /store.html
  const root = cfg.publicDir;
  const file = path.normalize(path.join(root, rel));
  const inside = file.startsWith(root + path.sep);
  const hidden = rel.split('/').some((seg) => seg.startsWith('.'));
  if (!inside || hidden || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    return sendFile(req, res, path.join(root, '404.html'), { status: 404 });
  }
  const ext = path.extname(file).toLowerCase();
  const cache = ['.png', '.jpg', '.webp', '.ico', '.svg'].includes(ext) ? 'public, max-age=86400' : 'no-cache';
  return sendFile(req, res, file, { cache });
}

// ---------------- main handler ----------------
async function handle(req, res) {
  res.json = (data, status = 200) => {
    const body = JSON.stringify(data);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
    });
    res.end(body);
  };
  res.redirect = (url) => {
    res.writeHead(302, { Location: url, 'Cache-Control': 'no-store' });
    res.end();
  };

  try {
    const url = new URL(req.url, 'http://localhost');
    try { req.path = decodeURIComponent(url.pathname); } catch (_) { throw new HttpError(400, 'Bad request.'); }
    if (req.path.includes('\0')) throw new HttpError(400, 'Bad request.');
    req.query = Object.fromEntries(url.searchParams);
    req.ip = clientIp(req);
    applySecurityHeaders(res);

    req.json = async (limit = 1024 * 1024) => {
      const ct = String(req.headers['content-type'] || '');
      if (!ct.includes('application/json')) throw new HttpError(415, 'Expected JSON.');
      const buf = await readBody(req, limit);
      try {
        const data = JSON.parse(buf.toString('utf8') || '{}');
        if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new Error('bad');
        return data;
      } catch (_) {
        throw new HttpError(400, 'Invalid request data.');
      }
    };
    req.multipart = async (limit) => {
      const m = /multipart\/form-data;.*boundary=(?:"([^"]+)"|([^;]+))/i.exec(String(req.headers['content-type'] || ''));
      if (!m) throw new HttpError(415, 'Expected a form upload.');
      return parseMultipart(await readBody(req, limit), m[1] || m[2]);
    };
    req.raw = (limit = 1024 * 1024) => readBody(req, limit);

    loadSession(req);

    const method = req.method === 'HEAD' ? 'GET' : req.method;
    let matched = null;
    for (const r of routes) {
      if (r.method !== method) continue;
      const m = r.re.exec(req.path);
      if (m) {
        matched = r;
        req.params = {};
        r.keys.forEach((k, i) => { req.params[k] = m[i + 1]; });
        break;
      }
    }

    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      if (!checkOrigin(req)) throw new HttpError(403, 'Request blocked.');
      if (matched && !matched.opts.noCsrf && req.session && !safeEqual(req.headers['x-csrf-token'], req.session.csrf)) {
        throw new HttpError(403, 'Security token missing. Please refresh the page and try again.');
      }
    }

    if (matched) {
      for (const h of matched.handlers) {
        await h(req, res);
        if (res.writableEnded || res.headersSent) break;
      }
      if (!res.headersSent) res.json({ ok: true });
    } else if (method === 'GET' && !req.path.startsWith('/api/')) {
      await serveStatic(req, res);
    } else {
      throw new HttpError(404, 'Not found.');
    }
  } catch (e) {
    if (res.headersSent) { res.destroy(); return; }
    if (e instanceof HttpError) {
      res.json({ error: e.message }, e.status);
    } else {
      console.error('[error]', req.method, req.url, e);
      res.json({ error: 'Something went wrong on the server. Please try again.' }, 500);
    }
  }
}

module.exports = { router, handle, sendFile, HttpError };
