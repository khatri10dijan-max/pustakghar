PG.ready.then(async () => {
  const form = PG.$('#filters');
  const results = PG.$('#results');
  const params = new URLSearchParams(location.search);
  let page = Math.max(1, parseInt(params.get('page'), 10) || 1);

  try {
    const c = await PG.api('/api/categories');
    PG.$('#f-cat').insertAdjacentHTML('beforeend', c.categories.map((x) => `<option value="${x.id}">${PG.esc(x.name)} (${x.book_count})</option>`).join(''));
  } catch (e) { /* filters still work without categories */ }

  for (const name of ['q', 'category', 'sort', 'min', 'max']) {
    if (params.get(name) && form.elements[name]) form.elements[name].value = params.get(name);
  }

  async function load() {
    const p = new URLSearchParams();
    for (const name of ['q', 'category', 'sort', 'min', 'max']) {
      const v = form.elements[name].value.trim();
      if (v) p.set(name, v);
    }
    const shown = new URLSearchParams(p);
    if (page > 1) shown.set('page', page);
    history.replaceState(null, '', location.pathname + (shown.toString() ? '?' + shown : ''));
    p.set('page', page);
    p.set('limit', 12);
    results.innerHTML = '<div class="spinner" role="status"></div>';
    try {
      const d = await PG.api('/api/books?' + p);
      PG.$('#result-count').textContent = d.total ? `${d.total} book${d.total === 1 ? '' : 's'} found` : '';
      results.innerHTML = d.books.length
        ? `<div class="book-grid">${d.books.map(PG.bookCard).join('')}</div>`
        : '<div class="empty"><h3>No books found</h3><p>Try a different search or clear the filters.</p></div>';
      PG.$('#pager').classList.toggle('hidden', d.pages <= 1);
      PG.$('#page-info').textContent = `Page ${d.page} of ${d.pages}`;
      PG.$('#prev').disabled = d.page <= 1;
      PG.$('#next').disabled = d.page >= d.pages;
    } catch (e) {
      results.innerHTML = `<div class="alert alert-error">${PG.esc(e.message)}</div>`;
    }
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); page = 1; load(); });
  form.addEventListener('change', (e) => { if (e.target.tagName === 'SELECT') { page = 1; load(); } });
  PG.$('#prev').addEventListener('click', () => { page = Math.max(1, page - 1); load(); window.scrollTo({ top: 0 }); });
  PG.$('#next').addEventListener('click', () => { page += 1; load(); window.scrollTo({ top: 0 }); });
  load();
});
