'use strict';
// Reads settings from the ".env" file and from environment variables.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    } else {
      v = v.replace(/\s+#.*$/, '');
    }
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}
loadEnvFile(path.join(ROOT, '.env'));

const env = process.env;
const toInt = (v, d) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : d;
};

const port = toInt(env.PORT, 3000);
const baseUrl = (env.BASE_URL || `http://localhost:${port}`).replace(/\/+$/, '');
const dataDir = path.resolve(ROOT, env.DATA_DIR || 'data');
const esewaLive = env.ESEWA_ENV === 'live';
const khaltiLive = env.KHALTI_ENV === 'live';

module.exports = {
  ROOT,
  siteName: 'PUSTAKGHAR',
  port,
  host: env.HOST || '0.0.0.0',
  baseUrl,
  isProd: env.NODE_ENV === 'production',
  secureCookies: baseUrl.startsWith('https://'),
  trustProxy: env.TRUST_PROXY === '1',

  dataDir,
  dbFile: path.join(dataDir, 'pustakghar.sqlite'),
  pdfDir: path.join(dataDir, 'private-pdfs'), // never served as static files
  coverDir: path.join(dataDir, 'covers'),
  publicDir: path.join(ROOT, 'public'),
  adminDir: path.join(ROOT, 'private-admin'),

  maxPdfBytes: toInt(env.MAX_PDF_MB, 50) * 1024 * 1024,
  maxCoverBytes: 3 * 1024 * 1024,
  sessionDays: toInt(env.SESSION_DAYS, 14),
  usdNprRate: Number(env.USD_NPR_RATE) > 0 ? Number(env.USD_NPR_RATE) : 140,

  admin: {
    name: env.ADMIN_NAME || 'Store Admin',
    email: (env.ADMIN_EMAIL || '').trim(),
    password: env.ADMIN_PASSWORD || '',
  },

  gateways: {
    esewa: {
      enabled: !!(env.ESEWA_PRODUCT_CODE && env.ESEWA_SECRET_KEY),
      live: esewaLive,
      productCode: env.ESEWA_PRODUCT_CODE || '',
      secret: env.ESEWA_SECRET_KEY || '',
      formUrl:
        env.ESEWA_FORM_URL ||
        (esewaLive
          ? 'https://epay.esewa.com.np/api/epay/main/v2/form'
          : 'https://rc-epay.esewa.com.np/api/epay/main/v2/form'),
      statusUrl:
        env.ESEWA_STATUS_URL ||
        (esewaLive
          ? 'https://epay.esewa.com.np/api/epay/transaction/status/'
          : 'https://rc.esewa.com.np/api/epay/transaction/status/'),
    },
    khalti: {
      enabled: !!env.KHALTI_SECRET_KEY,
      live: khaltiLive,
      secret: env.KHALTI_SECRET_KEY || '',
      apiBase: (env.KHALTI_API_BASE ||
        (khaltiLive ? 'https://khalti.com/api/v2' : 'https://dev.khalti.com/api/v2')).replace(/\/+$/, ''),
    },
    stripe: {
      enabled: !!env.STRIPE_SECRET_KEY,
      secret: env.STRIPE_SECRET_KEY || '',
      webhookSecret: env.STRIPE_WEBHOOK_SECRET || '',
      apiBase: (env.STRIPE_API_BASE || 'https://api.stripe.com/v1').replace(/\/+$/, ''),
    },
  },
};
