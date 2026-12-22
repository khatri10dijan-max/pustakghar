PG.ready.then(async () => {
  if (!PG.requireLogin()) return;
  const root = PG.$('#checkout-root');
  const ids = PG.cart.get();
  if (!ids.length) { root.innerHTML = '<div class="empty mt mb"><h3>Your cart is empty</h3><a class="btn" href="/store.html">Browse eBooks</a></div>'; return; }

  let books; let gateways;
  try {
    [books, gateways] = await Promise.all([
      PG.api('/api/books?limit=48&ids=' + ids.join(',')).then((d) => d.books),
      PG.api('/api/config').then((d) => d.gateways),
    ]);
  } catch (e) { root.innerHTML = `<div class="alert alert-error mt">${PG.esc(e.message)}</div>`; return; }
  if (!books.length) { PG.cart.clear(); root.innerHTML = '<div class="empty mt mb"><h3>Those books are no longer available</h3><a class="btn" href="/store.html">Browse eBooks</a></div>'; return; }

  const total = books.reduce((s, b) => s + b.price, 0);
  const usdTotal = books.reduce((s, b) => s + b.usd_cents, 0);
  const free = total === 0;

  const payHtml = free
    ? '<div class="alert alert-ok">These books are free. Click the button to add them to your library.</div>'
    : gateways.length
      ? gateways.map((g, i) => `
        <div class="pay-option"><input type="radio" name="gateway" id="g-${g.id}" value="${g.id}" ${i === 0 ? 'checked' : ''}>
          <label for="g-${g.id}"><b>${PG.esc(g.label)}${g.sandbox ? ' (test mode)' : ''}</b><small>${PG.esc(g.note)}${g.id === 'stripe' ? ' - about ' + PG.usd(usdTotal) : ''}</small></label></div>`).join('')
      : '<div class="alert alert-warn">Online payment is not switched on yet. The store owner needs to add the payment keys. Please try again later.</div>';

  root.innerHTML = `
    <div class="cart-layout">
      <div class="panel">
        <h2>Payment method</h2>
        <div id="pay-error" class="alert alert-error hidden" role="alert"></div>
        ${payHtml}
        <p class="hint">You will be taken to the payment provider's secure page. We never see your wallet PIN or card number. Your books unlock only after the provider confirms the payment to our server.</p>
      </div>
      <aside class="panel">
        <h2>Your order</h2>
        ${books.map((b) => `<div class="summary-row"><span>${PG.esc(b.title)}</span><span>${PG.money(b.price)}</span></div>`).join('')}
        <div class="summary-row total"><span>Total</span><span>${PG.money(total)}</span></div>
        <p class="hint">Signed in as ${PG.esc(PG.user.email)}</p>
        <button class="btn btn-block mt" id="pay-btn" type="button" ${(!free && !gateways.length) ? 'disabled' : ''}>${free ? 'Add to my library' : 'Pay ' + PG.money(total)}</button>
        <a class="btn btn-outline btn-block mt" href="/cart.html">Back to cart</a>
      </aside>
    </div>`;

  const btn = PG.$('#pay-btn');
  const errBox = PG.$('#pay-error');
  btn.addEventListener('click', async () => {
    errBox.classList.add('hidden');
    btn.disabled = true;
    const label = btn.textContent;
    btn.textContent = 'Please wait...';
    try {
      const sel = PG.$('input[name="gateway"]:checked');
      const r = await PG.api('/api/checkout', { method: 'POST', json: { book_ids: books.map((b) => b.id), gateway: sel ? sel.value : '' } });
      if (r.type === 'done') { PG.cart.clear(); location.href = '/order-result.html?order=' + r.order_id; return; }
      if (r.type === 'redirect') { location.href = r.url; return; }
      if (r.type === 'form') {
        const form = document.createElement('form');
        form.method = 'POST';
        form.action = r.action;
        for (const [k, v] of Object.entries(r.fields)) {
          const input = document.createElement('input');
          input.type = 'hidden'; input.name = k; input.value = v;
          form.appendChild(input);
        }
        document.body.appendChild(form);
        form.submit();
        return;
      }
      throw new Error('Unexpected reply from the server.');
    } catch (e) {
      errBox.textContent = e.message;
      errBox.classList.remove('hidden');
      btn.disabled = false;
      btn.textContent = label;
    }
  });
});
