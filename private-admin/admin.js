/* PUSTAKGHAR admin dashboard. Every request here is checked again on the server (admin only). */
(async function () {
  'use strict';
  await PG.ready;
  if (!PG.user || PG.user.role !== 'admin') { location.replace('/login.html?next=%2Fadmin'); return; }

  const { api, esc, toast, fmtDate, fmtDateTime, fmtSize, $, $$ } = PG;
  const view = $('#view');
  const money = (n) => 'Rs ' + Number(n).toLocaleString('en-IN'); // sales totals: 0 shows as Rs 0, not "Free"
  const gwName = { esewa: 'eSewa', khalti: 'Khalti', stripe: 'Card (Stripe)', free: 'Free' };
  const alertBox = (msg) => `<div class="alert alert-error">${esc(msg)}</div>`;
  let range = 30;

  $('#admin-logout').addEventListener('click', async () => {
    try { await api('/api/auth/logout', { method: 'POST', json: {} }); } catch (e) { /* ignore */ }
    location.href = '/login.html';
  });

  function pager(el, d, go) {
    el.innerHTML = d.pages > 1
      ? `<div class="pager"><button class="btn btn-outline btn-sm" data-p="${d.page - 1}" ${d.page <= 1 ? 'disabled' : ''}>&larr; Prev</button><span class="muted">Page ${d.page} of ${d.pages}</span><button class="btn btn-outline btn-sm" data-p="${d.page + 1}" ${d.page >= d.pages ? 'disabled' : ''}>Next &rarr;</button></div>`
      : '';
    $$('[data-p]', el).forEach((b) => b.addEventListener('click', () => go(Number(b.dataset.p))));
  }

  // ================= DASHBOARD & REPORTS =================
  async function dashboard() {
    const d = await api('/api/admin/stats?days=' + range);
    const t = d.totals;
    view.innerHTML = `
      <div class="toolbar"><h1 class="grow">Dashboard</h1>
        <select id="range" aria-label="Report period">${[[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days'], [365, 'Last 12 months']].map(([v, l]) => `<option value="${v}" ${v === range ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <a class="btn btn-outline btn-sm" href="/api/admin/reports/sales.csv?days=${range}">Download sales (CSV)</a></div>
      <div class="stats">
        <div class="stat"><div class="n">${money(t.revenue_range)}</div><div class="l">Sales in period</div></div>
        <div class="stat"><div class="n">${t.orders_paid}</div><div class="l">Paid orders in period</div></div>
        <div class="stat"><div class="n">${money(t.revenue_all)}</div><div class="l">All-time sales</div></div>
        <div class="stat"><div class="n">${t.customers}</div><div class="l">Customers (${t.new_customers} new)</div></div>
        <div class="stat"><div class="n">${t.books_published} / ${t.books_total}</div><div class="l">Books published</div></div>
        <div class="stat"><div class="n">${t.orders_pending}</div><div class="l">Pending orders</div></div>
        <div class="stat"><div class="n">${t.unread_messages}</div><div class="l">Unread messages</div></div>
      </div>
      <div class="panel mb"><h2>Sales over time (NPR)</h2>${chart(d)}</div>
      <div class="grid-2">
        <div><h2>Top books</h2>${d.top_books.length ? `<div class="table-wrap"><table><thead><tr><th>Book</th><th>Sold</th><th>Sales</th></tr></thead><tbody>${d.top_books.map((b) => `<tr><td>${esc(b.title)}</td><td>${b.sold}</td><td>${money(b.revenue)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No sales in this period.</div>'}</div>
        <div><h2>Sales by payment method</h2>${d.by_gateway.length ? `<div class="table-wrap"><table><thead><tr><th>Method</th><th>Orders</th><th>Sales</th></tr></thead><tbody>${d.by_gateway.map((g) => `<tr><td>${esc(gwName[g.gateway] || g.gateway)}</td><td>${g.orders}</td><td>${money(g.revenue)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No sales in this period.</div>'}</div>
      </div>
      <p class="hint mt">Sales are counted in Nepali rupees using the order total. Days follow Nepal time. Card (Stripe) customers are charged in US dollars.</p>`;
    $('#range').addEventListener('change', (e) => { range = Number(e.target.value); route(); });
    setDot(t.unread_messages);
  }

  function chart(d) {
    const nptNow = new Date(Date.now() + 5.75 * 3600 * 1000);
    const map = new Map(d.daily.map((r) => [r.day, r.revenue]));
    let buckets = [];
    if (d.days <= 30) {
      for (let i = d.days - 1; i >= 0; i--) {
        const k = new Date(nptNow.getTime() - i * 86400000).toISOString().slice(0, 10);
        buckets.push({ k, label: k.slice(5), v: map.get(k) || 0 });
      }
    } else {
      const group = new Map();
      for (const r of d.daily) {
        let k = r.day.slice(0, 7);
        if (d.days <= 90) { const dt = new Date(r.day + 'T00:00:00Z'); dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7)); k = dt.toISOString().slice(0, 10); }
        group.set(k, (group.get(k) || 0) + r.revenue);
      }
      buckets = [...group].sort().map(([k, v]) => ({ k, label: k.slice(d.days <= 90 ? 5 : 0), v }));
    }
    if (!buckets.length || buckets.every((b) => b.v === 0)) return '<div class="empty">No sales in this period yet.</div>';
    const W = 640; const H = 220; const padL = 8; const padB = 24; const padT = 20;
    const max = Math.max(...buckets.map((b) => b.v));
    const bw = (W - padL * 2) / buckets.length;
    const bars = buckets.map((b, i) => {
      const h = Math.max(b.v ? 2 : 0, (b.v / max) * (H - padT - padB));
      const x = padL + i * bw + bw * 0.15;
      return `<rect class="bar" x="${x.toFixed(1)}" y="${(H - padB - h).toFixed(1)}" width="${(bw * 0.7).toFixed(1)}" height="${h.toFixed(1)}" rx="2"><title>${esc(b.k)}: ${money(b.v)}</title></rect>`;
    }).join('');
    const every = Math.ceil(buckets.length / 6);
    const labels = buckets.map((b, i) => (i % every === 0 ? `<text x="${(padL + i * bw + bw / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle">${esc(b.label)}</text>` : '')).join('');
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Sales chart"><line class="axis" x1="0" y1="${H - padB}" x2="${W}" y2="${H - padB}"/><text x="${padL}" y="12">${money(max)}</text>${bars}${labels}</svg>`;
  }

  // ================= BOOKS =================
  async function books(query = '') {
    const [{ books: list }, { categories }] = await Promise.all([api('/api/admin/books?q=' + encodeURIComponent(query)), api('/api/admin/categories')]);
    view.innerHTML = `
      <div class="toolbar"><h1 class="grow">Books</h1>
        <input id="bq" type="search" placeholder="Search books" value="${esc(query)}" aria-label="Search books">
        <button class="btn" id="add-book" type="button">+ Add book</button></div>
      <div id="book-form-slot"></div>
      ${list.length ? `<div class="table-wrap"><table><thead><tr><th></th><th>Book</th><th>Category</th><th>Price</th><th>Sold</th><th>Status</th><th>Actions</th></tr></thead><tbody>${list.map((b) => `
        <tr><td class="thumb">${PG.cover(b)}</td>
          <td><strong>${esc(b.title)}</strong><br><span class="muted">${esc(b.author)}</span>${b.has_pdf ? `<br><span class="hint">PDF ${fmtSize(b.pdf_size)}</span>` : '<br><span class="hint">No PDF yet</span>'}</td>
          <td>${esc(b.category_name || '-')}</td>
          <td>${PG.money(b.price)}${b.price_usd_cents ? `<br><span class="hint">$${(b.price_usd_cents / 100).toFixed(2)}</span>` : ''}</td>
          <td>${b.sales}</td>
          <td><span class="status ${b.is_published ? 'live' : 'draft'}">${b.is_published ? 'Published' : 'Draft'}</span></td>
          <td><div class="actions">
            <button class="btn btn-sm btn-outline" data-act="edit" data-id="${b.id}" type="button">Edit</button>
            <button class="btn btn-sm btn-outline" data-act="toggle" data-id="${b.id}" data-pub="${b.is_published ? 1 : 0}" type="button">${b.is_published ? 'Unpublish' : 'Publish'}</button>
            <button class="btn btn-sm btn-danger" data-act="delete" data-id="${b.id}" data-title="${esc(b.title)}" type="button">Delete</button></div></td></tr>`).join('')}</tbody></table></div>`
        : '<div class="empty">No books yet. Click "Add book" to upload your first eBook.</div>'}`;

    let t;
    $('#bq').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => books(e.target.value.trim()), 350); });
    $('#add-book').addEventListener('click', () => bookForm(null, categories));
    view.addEventListener('click', onBookAction);
    function onBookAction(e) {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const id = Number(btn.dataset.id);
      if (btn.dataset.act === 'edit') bookForm(list.find((b) => b.id === id), categories);
      if (btn.dataset.act === 'toggle') {
        api(`/api/admin/books/${id}/publish`, { method: 'PATCH', json: { published: btn.dataset.pub !== '1' } })
          .then(() => { toast('Saved'); books(query); }).catch((err) => toast(err.message, 'error'));
      }
      if (btn.dataset.act === 'delete') {
        if (!confirm(`Delete "${btn.dataset.title}" permanently? This also removes its PDF and cover.`)) return;
        api('/api/admin/books/' + id, { method: 'DELETE' })
          .then(() => { toast('Book deleted'); books(query); }).catch((err) => toast(err.message, 'error'));
      }
    }
    view._cleanup = () => view.removeEventListener('click', onBookAction);
  }

  function bookForm(b, categories) {
    const slot = $('#book-form-slot');
    const isEdit = !!b;
    slot.innerHTML = `
      <form class="panel form-panel" id="book-form" novalidate>
        <h2>${isEdit ? 'Edit book' : 'Add a new book'}</h2>
        <div id="bf-error" class="alert alert-error hidden" role="alert"></div>
        <div class="row two">
          <div class="field"><label for="bf-title">Title *</label><input id="bf-title" name="title" required maxlength="200" value="${esc(b ? b.title : '')}"></div>
          <div class="field"><label for="bf-author">Author *</label><input id="bf-author" name="author" required maxlength="120" value="${esc(b ? b.author : '')}"></div>
        </div>
        <div class="row three">
          <div class="field"><label for="bf-cat">Category</label><select id="bf-cat" name="category_id"><option value="">No category</option>${categories.map((c) => `<option value="${c.id}" ${b && b.category_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
          <div class="field"><label for="bf-price">Price in Rs (NPR) *</label><input id="bf-price" name="price" type="number" min="0" step="1" inputmode="numeric" required value="${b ? b.price : ''}"><div class="hint">Whole rupees. Use 0 for a free book.</div></div>
          <div class="field"><label for="bf-usd">Price in US$ (optional)</label><input id="bf-usd" name="price_usd" type="number" min="0.5" step="0.01" inputmode="decimal" value="${b && b.price_usd_cents ? (b.price_usd_cents / 100).toFixed(2) : ''}"><div class="hint">For card payments. Empty = converted automatically.</div></div>
        </div>
        <div class="row two">
          <div class="field"><label for="bf-pages">Pages</label><input id="bf-pages" name="pages" type="number" min="1" inputmode="numeric" value="${b && b.pages ? b.pages : ''}"></div>
          <div class="field"><label for="bf-lang">Language</label><input id="bf-lang" name="language" maxlength="40" value="${esc(b ? b.language : 'English')}"></div>
        </div>
        <div class="field"><label for="bf-desc">Description</label><textarea id="bf-desc" name="description" maxlength="5000">${esc(b ? b.description : '')}</textarea></div>
        <div class="row two">
          <div class="field"><label for="bf-cover">Cover image (JPG, PNG or WEBP, max 3 MB)</label>
            ${b && b.cover_url ? `<div class="cur-cover">${PG.cover(b)}</div>` : ''}
            <input id="bf-cover" name="cover" type="file" accept="image/jpeg,image/png,image/webp">
            ${b && b.cover_url ? '<div class="check-row mt"><input type="checkbox" id="bf-rmcover"><label for="bf-rmcover">Remove current cover</label></div>' : ''}</div>
          <div class="field"><label for="bf-pdf">Book file (PDF)${isEdit ? '' : ' *'}</label>
            <input id="bf-pdf" name="pdf" type="file" accept="application/pdf,.pdf">
            <div class="hint">${b && b.has_pdf ? `Current PDF: ${fmtSize(b.pdf_size)}. Choose a file only if you want to replace it.` : 'Upload the PDF customers will download.'}</div></div>
        </div>
        <div class="check-row"><input type="checkbox" id="bf-pub" ${b && b.is_published ? 'checked' : ''}><label for="bf-pub">Published (visible in the store)</label></div>
        <div class="actions"><button class="btn" type="submit" id="bf-save">${isEdit ? 'Save changes' : 'Add book'}</button><button class="btn btn-outline" type="button" id="bf-cancel">Cancel</button></div>
        <p class="hint" id="bf-status"></p>
      </form>`;
    slot.scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('#bf-cancel').addEventListener('click', () => { slot.innerHTML = ''; });
    $('#book-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      const err = $('#bf-error');
      err.classList.add('hidden');
      const fd = new FormData();
      for (const name of ['title', 'author', 'category_id', 'price', 'price_usd', 'pages', 'language', 'description']) fd.set(name, f.elements[name].value);
      fd.set('is_published', $('#bf-pub').checked ? '1' : '0');
      const rm = $('#bf-rmcover');
      if (rm && rm.checked) fd.set('remove_cover', '1');
      if (f.elements.cover.files[0]) fd.set('cover', f.elements.cover.files[0]);
      if (f.elements.pdf.files[0]) fd.set('pdf', f.elements.pdf.files[0]);
      if (!isEdit && !f.elements.pdf.files[0] && $('#bf-pub').checked) { err.textContent = 'Upload the PDF before publishing.'; err.classList.remove('hidden'); return; }
      const save = $('#bf-save');
      save.disabled = true;
      $('#bf-status').textContent = f.elements.pdf.files[0] ? 'Uploading... large PDFs can take a minute on mobile data. Please keep this page open.' : 'Saving...';
      try {
        await api(isEdit ? '/api/admin/books/' + b.id : '/api/admin/books', { method: isEdit ? 'PUT' : 'POST', form: fd });
        toast(isEdit ? 'Book updated' : 'Book added');
        books($('#bq') ? $('#bq').value.trim() : '');
      } catch (ex) {
        err.textContent = ex.message; err.classList.remove('hidden');
        save.disabled = false; $('#bf-status').textContent = '';
        err.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  }

  // ================= CATEGORIES =================
  async function categories() {
    const { categories: list } = await api('/api/admin/categories');
    view.innerHTML = `
      <h1>Categories</h1>
      <form class="panel form-panel" id="cat-add"><label for="cat-new">New category</label>
        <div class="cat-row"><input id="cat-new" maxlength="60" placeholder="For example: Poetry" required><button class="btn" type="submit">Add</button></div></form>
      <div class="panel form-panel">${list.length ? list.map((c) => `
        <div class="cat-row"><input value="${esc(c.name)}" maxlength="60" data-name="${c.id}" aria-label="Category name"><span class="cnt">${c.book_count} book${c.book_count === 1 ? '' : 's'}</span>
          <span class="actions"><button class="btn btn-sm btn-outline" data-save="${c.id}" type="button">Save</button><button class="btn btn-sm btn-danger" data-del="${c.id}" data-n="${esc(c.name)}" type="button">Delete</button></span></div>`).join('') : '<p class="muted">No categories yet.</p>'}</div>`;
    $('#cat-add').addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await api('/api/admin/categories', { method: 'POST', json: { name: $('#cat-new').value } }); toast('Category added'); categories(); } catch (err) { toast(err.message, 'error'); }
    });
    view.querySelectorAll('[data-save]').forEach((b) => b.addEventListener('click', async () => {
      try { await api('/api/admin/categories/' + b.dataset.save, { method: 'PUT', json: { name: $(`[data-name="${b.dataset.save}"]`).value } }); toast('Saved'); categories(); } catch (err) { toast(err.message, 'error'); }
    }));
    view.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm(`Delete category "${b.dataset.n}"? Its books will stay in the store with no category.`)) return;
      try { await api('/api/admin/categories/' + b.dataset.del, { method: 'DELETE' }); toast('Category deleted'); categories(); } catch (err) { toast(err.message, 'error'); }
    }));
  }

  // ================= ORDERS =================
  async function orders(state = { page: 1, status: '', q: '' }) {
    const p = new URLSearchParams({ page: state.page });
    if (state.status) p.set('status', state.status);
    if (state.q) p.set('q', state.q);
    const d = await api('/api/admin/orders?' + p);
    view.innerHTML = `
      <div class="toolbar"><h1 class="grow">Orders <small class="muted">(${d.total})</small></h1>
        <select id="os" aria-label="Filter by status">${[['', 'All statuses'], ['paid', 'Paid'], ['pending', 'Pending'], ['failed', 'Failed']].map(([v, l]) => `<option value="${v}" ${state.status === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <input id="oq" type="search" placeholder="Order no. or customer" value="${esc(state.q)}" aria-label="Search orders"></div>
      ${d.orders.length ? `<div class="table-wrap"><table><thead><tr><th>Order</th><th>Date</th><th>Customer</th><th>Books</th><th>Total</th><th>Method</th><th>Status</th></tr></thead><tbody>${d.orders.map((o) => `
        <tr><td>#${o.id}</td><td>${fmtDateTime(o.paid_at || o.created_at)}</td>
          <td>${esc(o.customer_name)}<br><span class="hint">${esc(o.customer_email)}</span></td>
          <td>${esc(o.items || '')}</td><td>${money(o.total)}</td>
          <td>${esc(gwName[o.gateway] || o.gateway || '-')}${o.reference ? `<br><span class="hint">${esc(o.reference)}</span>` : ''}</td>
          <td><span class="status ${o.status}">${o.status}</span></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No orders found.</div>'}
      <div id="pg"></div>`;
    pager($('#pg'), d, (page) => orders({ ...state, page }));
    $('#os').addEventListener('change', (e) => orders({ ...state, status: e.target.value, page: 1 }));
    let t;
    $('#oq').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => orders({ ...state, q: e.target.value.trim(), page: 1 }), 400); });
  }

  // ================= CUSTOMERS =================
  async function customers(state = { page: 1, q: '' }) {
    const p = new URLSearchParams({ page: state.page });
    if (state.q) p.set('q', state.q);
    const d = await api('/api/admin/customers?' + p);
    view.innerHTML = `
      <div class="toolbar"><h1 class="grow">Customers <small class="muted">(${d.total})</small></h1>
        <input id="cq" type="search" placeholder="Name or email" value="${esc(state.q)}" aria-label="Search customers"></div>
      ${d.customers.length ? `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Email</th><th>Joined</th><th>Orders</th><th>Spent</th><th>Account</th></tr></thead><tbody>${d.customers.map((c) => `
        <tr><td>${esc(c.name)}</td><td>${esc(c.email)}</td><td>${fmtDate(c.created_at)}</td><td>${c.orders_paid}</td><td>${money(c.spent)}</td>
          <td><span class="status ${c.is_active ? 'live' : 'failed'}">${c.is_active ? 'Active' : 'Disabled'}</span>
            <button class="btn btn-sm ${c.is_active ? 'btn-outline' : ''}" data-id="${c.id}" data-active="${c.is_active ? 1 : 0}" type="button">${c.is_active ? 'Disable' : 'Enable'}</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No customers found.</div>'}
      <div id="pg"></div>`;
    pager($('#pg'), d, (page) => customers({ ...state, page }));
    let t;
    $('#cq').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => customers({ q: e.target.value.trim(), page: 1 }), 400); });
    view.querySelectorAll('button[data-id]').forEach((b) => b.addEventListener('click', async () => {
      const enable = b.dataset.active !== '1';
      if (!enable && !confirm('Disable this account? They will be logged out and cannot log in.')) return;
      try { await api('/api/admin/customers/' + b.dataset.id, { method: 'PATCH', json: { is_active: enable } }); toast('Saved'); customers(state); } catch (err) { toast(err.message, 'error'); }
    }));
  }

  // ================= MESSAGES =================
  async function messages() {
    const { messages: list } = await api('/api/admin/messages');
    setDot(list.filter((m) => !m.is_read).length);
    view.innerHTML = `<h1>Messages</h1>${list.length ? list.map((m) => `
      <div class="msg-card ${m.is_read ? '' : 'unread'}"><strong>${esc(m.subject)}</strong>
        <div class="meta">${esc(m.name)} &lt;<a href="mailto:${esc(m.email)}">${esc(m.email)}</a>&gt; &middot; ${fmtDateTime(m.created_at)}</div>
        <p>${esc(m.body)}</p>
        <div class="actions">${m.is_read ? '' : `<button class="btn btn-sm btn-outline" data-read="${m.id}" type="button">Mark as read</button>`}<a class="btn btn-sm btn-outline" href="mailto:${esc(m.email)}?subject=${encodeURIComponent('Re: ' + m.subject)}">Reply by email</a><button class="btn btn-sm btn-danger" data-del="${m.id}" type="button">Delete</button></div></div>`).join('') : '<div class="empty">No messages yet.</div>'}`;
    view.querySelectorAll('[data-read]').forEach((b) => b.addEventListener('click', async () => { await api('/api/admin/messages/' + b.dataset.read, { method: 'PATCH', json: {} }); messages(); }));
    view.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Delete this message?')) return;
      await api('/api/admin/messages/' + b.dataset.del, { method: 'DELETE' }); messages();
    }));
  }

  function setDot(n) { $('#msg-dot').classList.toggle('hidden', !n); }

  // ================= router =================
  const views = { dashboard, books, categories, orders, customers, messages };
  function route() {
    if (view._cleanup) { view._cleanup(); view._cleanup = null; }
    const name = views[(location.hash || '#dashboard').slice(1)] ? (location.hash || '#dashboard').slice(1) : 'dashboard';
    $$('#admin-tabs a').forEach((a) => a.classList.toggle('active', a.dataset.tab === name));
    view.innerHTML = '<div class="spinner" role="status"></div>';
    views[name]().catch((e) => {
      if (e.status === 401 || e.status === 403) { location.replace('/login.html?next=%2Fadmin'); return; }
      view.innerHTML = alertBox(e.message);
    });
  }
  window.addEventListener('hashchange', route);
  route();
  api('/api/admin/stats?days=7').then((d) => setDot(d.totals.unread_messages)).catch(() => {});
})();
