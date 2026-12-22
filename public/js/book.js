PG.ready.then(async () => {
  const root = PG.$('#book-root');
  const id = Number(new URLSearchParams(location.search).get('id'));
  if (!Number.isInteger(id) || id < 1) { root.innerHTML = '<div class="empty mt"><h3>Book not found</h3><a class="btn" href="/store.html">Back to store</a></div>'; return; }
  try {
    const { book: b } = await PG.api('/api/books/' + id);
    document.title = `${b.title} - PUSTAKGHAR`;
    const meta = [b.category_name, b.language, b.pages ? b.pages + ' pages' : null, 'PDF'].filter(Boolean);
    const buy = b.owned
      ? `<a class="btn" href="/api/books/${b.id}/download">Download PDF</a><a class="btn btn-outline" href="/library.html">Go to My Library</a>`
      : `<button class="btn" id="buy-now" type="button">${b.price === 0 ? 'Get it free' : 'Buy now'}</button><button class="btn btn-outline" id="add-cart" type="button" data-add="${b.id}">Add to cart</button>`;
    root.innerHTML = `
      <div class="crumbs mt"><a href="/">Home</a> / <a href="/store.html">Store</a> / ${PG.esc(b.title)}</div>
      <div class="detail">
        <div class="detail-cover-wrap">${PG.cover(b)}</div>
        <div>
          <span class="bc-cat">${PG.esc(b.category_name || 'eBook')}</span>
          <h1>${PG.esc(b.title)}</h1>
          <p class="muted">by <strong>${PG.esc(b.author)}</strong></p>
          <ul class="meta-list">${meta.map((m) => `<li>${PG.esc(m)}</li>`).join('')}</ul>
          <div class="price${b.price === 0 ? ' free' : ''}">${PG.money(b.price)}</div>
          ${b.owned ? '<div class="alert alert-ok">You own this book.</div>' : ''}
          <div class="buy-actions">${buy}</div>
          <p class="hint">Instant digital download &middot; PDF format &middot; Available in your library after payment</p>
          <h2 class="mt">About this book</h2>
          <p class="desc">${PG.esc(b.description) || 'No description yet.'}</p>
        </div>
      </div>`;
    const buyNow = PG.$('#buy-now');
    if (buyNow) buyNow.addEventListener('click', () => { PG.cart.add(b.id); location.href = '/checkout.html'; });
  } catch (e) {
    root.innerHTML = `<div class="empty mt"><h3>${PG.esc(e.status === 404 ? 'This book is not available' : 'Could not load the book')}</h3><p>${PG.esc(e.message)}</p><a class="btn" href="/store.html">Back to store</a></div>`;
  }
});
