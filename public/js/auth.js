// Login and Register forms (same script for both pages)
PG.ready.then(() => {
  const next = PG.safeNext(new URLSearchParams(location.search).get('next'));
  const nextQuery = new URLSearchParams(location.search).get('next');
  if (PG.user) { location.replace(next); return; }

  for (const id of ['to-register', 'to-login']) {
    const a = PG.$('#' + id);
    if (a && nextQuery) a.href += '?next=' + encodeURIComponent(next);
  }

  const login = PG.$('#login-form');
  const register = PG.$('#register-form');
  const form = login || register;
  const errBox = PG.$('#form-error');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.classList.add('hidden');
    const btn = form.querySelector('button[type="submit"]');
    const f = form.elements;
    try {
      if (register && f.password.value !== f.password2.value) throw new Error('The two passwords do not match.');
      btn.disabled = true;
      const path = login ? '/api/auth/login' : '/api/auth/register';
      const body = login
        ? { email: f.email.value, password: f.password.value }
        : { name: f.name.value, email: f.email.value, password: f.password.value };
      await PG.api(path, { method: 'POST', json: body });
      location.href = next;
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
      btn.disabled = false;
    }
  });
});
