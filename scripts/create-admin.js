'use strict';
// Create (or reset) an admin account:   npm run create-admin
// You can also pass values:  node scripts/create-admin.js "Name" email@example.com "NewPassword123"
const readline = require('readline');
require('../src/db');
const boot = require('../src/bootstrap');
const v = require('../src/validate');

function ask(rl, q) {
  return new Promise((resolve) => rl.question(q, resolve));
}

(async () => {
  let [name, email, password] = process.argv.slice(2);
  if (!email || !password) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    name = (await ask(rl, 'Admin name: ')) || 'Store Admin';
    email = await ask(rl, 'Admin email: ');
    console.log('(What you type for the password will be visible. Use at least 8 characters.)');
    password = await ask(rl, 'Admin password: ');
    rl.close();
  }
  try {
    boot.seedCategories();
    const id = await boot.createAdmin({
      name: v.str(name, { name: 'Name', min: 2, max: 80 }),
      email: v.email(email),
      password: v.password(password),
    });
    console.log(`\nDone! Admin account is ready (id ${id}). Log in at /login.html then open /admin\n`);
  } catch (e) {
    console.error('\nCould not create admin:', e.message, '\n');
    process.exitCode = 1;
  }
})();
