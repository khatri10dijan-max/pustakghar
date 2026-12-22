PG.ready.then(async () => {
  if (!PG.requireLogin()) return;
  PG.$('#hello').textContent = `Signed in as ${PG.user.name} (${PG.user.email})`;
  const panels = { books: PG.$('#panel-books'), orders: PG.$('#panel-orders'), account: PG.$('#panel-account') };
  const tabs = { books: PG.$('#tab-books'), orders: PG.$('#tab-orders'), account: PG.$('#tab-account') };
  function show(name) {
    for (const k of Object.keys(panels)) {
      panels[k].classList.toggle('hidden', k !== name);
      tabs[k].classList.toggle('active', k === name);
    }
  }
  for (const k of Object.keys(tabs)) tabs[k].addEventListener('click', () => show(k));

  async function loadBooks() {
    try {
      const { books } = await PG.api('/api/library');
      panels.books.innerHTML = books.length
        ? `<div class="lib-grid">${books.map((b) => `
            <div class="lib-item">${PG.cover(b)}
              <div><h3>${PG.esc(b.title)}</h3><div class="muted">${PG.esc(b.author)}</div>
                <div class="hint">Bought ${PG.fmtDate(b.purchased_at)} &middot; PDF ${PG.fmtSize(b.size)}</div>
                <a class="btn btn-sm mt" href="/api/books/${b.id}/download">Download PDF</a></div>
            </div>`).join('')}</div>`
        : '<div class="empty"><h3>Your library is empty</h3><p>Books you buy will appear here.</p><a class="btn" href="/store.html">Browse eBooks</a></div>';
    } catch (e) { panels.books.innerHTML = `<div class="alert alert-error">${PG.esc(e.message)}</div>`; }
  }

  async function loadOrders() {
    try {
      const { orders } = await PG.api('/api/orders');
      const gw = { esewa: 'eSewa', khalti: 'Khalti', stripe: 'Card', free: 'Free' };
      panels.orders.innerHTML = orders.length
        ? `<div class="table-wrap"><table><thead><tr><th>Order</th><th>Date</th><th>Books</th><th>Total</th><th>Paid with</th><th>Status</th></tr></thead><tbody>${orders.map((o) => `
            <tr><td>#${o.id}</td><td>${PG.fmtDate(o.created_at)}</td>
              <td>${o.items.map((i) => PG.esc(i.title)).join('<br>')}</td>
              <td>${PG.money(o.total)}</td><td>${o.payment ? PG.esc(gw[o.payment.gateway] || o.payment.gateway) : '-'}</td>
              <td><span class="status ${o.status}">${o.status}</span>${o.status === 'pending' ? `<br><button class="link-btn check" type="button" data-order="${o.id}">Check payment</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`
        : '<div class="empty"><h3>No orders yet</h3></div>';
    } catch (e) { panels.orders.innerHTML = `<div class="alert alert-error">${PG.esc(e.message)}</div>`; }
  }

  panels.orders.addEventListener('click', async (e) => {
    const b = e.target.closest('.check');
    if (!b) return;
    b.disabled = true;
    try {
      const { order } = await PG.api(`/api/orders/${b.dataset.order}/verify`, { method: 'POST', json: {} });
      PG.toast(order.status === 'paid' ? 'Payment confirmed!' : 'Not confirmed yet. If you paid, try again in a minute.');
      await Promise.all([loadOrders(), loadBooks()]);
    } catch (err) { PG.toast(err.message, 'error'); b.disabled = false; }
  });

  PG.$('#pw-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = PG.$('#pw-msg');
    try {
      await PG.api('/api/auth/change-password', { method: 'POST', json: { current_password: PG.$('#cur').value, new_password: PG.$('#new').value } });
      msg.className = 'alert alert-ok'; msg.textContent = 'Password updated.';
      e.target.reset();
    } catch (err) { msg.className = 'alert alert-error'; msg.textContent = err.message; }
  });

  loadBooks();
  loadOrders();
  if (location.hash === '#orders') show('orders');
});
