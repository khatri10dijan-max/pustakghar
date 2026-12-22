PG.ready.then(() => {
  if (PG.user) {
    PG.$('#c-name').value = PG.user.name;
    PG.$('#c-email').value = PG.user.email;
  }
  PG.$('#contact-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = PG.$('#c-msg');
    const btn = e.target.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      await PG.api('/api/contact', {
        method: 'POST',
        json: { name: PG.$('#c-name').value, email: PG.$('#c-email').value, subject: PG.$('#c-subject').value, message: PG.$('#c-message').value },
      });
      msg.className = 'alert alert-ok';
      msg.textContent = 'Thank you! Your message has been sent. We will reply by email.';
      PG.$('#c-subject').value = '';
      PG.$('#c-message').value = '';
    } catch (err) {
      msg.className = 'alert alert-error';
      msg.textContent = err.message;
    }
    btn.disabled = false;
  });
});
