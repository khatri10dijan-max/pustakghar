PG.ready.then(async () => {
  PG.$('#hero-search').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = PG.$('#hero-q').value.trim();
    location.href = '/store.html' + (q ? '?q=' + encodeURIComponent(q) : '');
  });
  const chips = PG.$('#cat-chips');
  const grid = PG.$('#new-books');
  try {
    const [c, b] = await Promise.all([PG.api('/api/categories'), PG.api('/api/books?limit=8&sort=new')]);
    const cats = c.categories.filter((x) => x.book_count > 0);
    chips.innerHTML = cats.length
      ? cats.map((x) => `<a class="chip" href="/store.html?category=${x.id}">${PG.esc(x.name)} <small>(${x.book_count})</small></a>`).join('')
      : '<span class="muted">Categories will appear here soon.</span>';
    grid.innerHTML = b.books.length
      ? `<div class="book-grid">${b.books.map(PG.bookCard).join('')}</div>`
      : '<div class="empty">No books yet. Check back soon!</div>';
  } catch (e) {
    chips.innerHTML = '';
    grid.innerHTML = `<div class="alert alert-error">${PG.esc(e.message)}</div>`;
  }
});
