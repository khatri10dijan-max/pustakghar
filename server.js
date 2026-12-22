'use strict';
// PUSTAKGHAR - start the website:  npm start
const http = require('http');
const cfg = require('./src/config');
require('./src/db');
const auth = require('./src/auth');
const boot = require('./src/bootstrap');
const { handle } = require('./src/http');
require('./src/routes/public');
require('./src/routes/account');
require('./src/routes/payments');
require('./src/routes/admin');

async function start() {
  boot.seedCategories();
  await boot.ensureAdminFromEnv();
  auth.purgeExpiredSessions();
  setInterval(auth.purgeExpiredSessions, 3600000).unref();

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      console.error('[fatal]', e);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  server.requestTimeout = 5 * 60 * 1000; // big PDF uploads on slow phones
  server.headersTimeout = 30 * 1000;

  await new Promise((resolve) => server.listen(cfg.port, cfg.host, resolve));
  const g = cfg.gateways;
  console.log(`\n  PUSTAKGHAR is running:  ${cfg.baseUrl}`);
  console.log(`  Admin dashboard:        ${cfg.baseUrl}/admin`);
  console.log(`  Payments:  eSewa ${g.esewa.enabled ? (g.esewa.live ? 'LIVE' : 'test') : 'off'} | Khalti ${g.khalti.enabled ? (g.khalti.live ? 'LIVE' : 'test') : 'off'} | Card ${g.stripe.enabled ? 'on' : 'off'}`);
  if (!cfg.isProd) console.log('  (development mode - set NODE_ENV=production when the site goes live)');
  console.log('');
  return server;
}

module.exports = { start };
if (require.main === module) {
  start().catch((e) => { console.error(e); process.exit(1); });
}
