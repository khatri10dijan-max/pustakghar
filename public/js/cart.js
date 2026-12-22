PG.ready.then(async () => {
  const root = PG.$('#cart-root');

  async function render() {
    const ids = PG.cart.get();
    if (!ids.length) {
      root.innerHTML = '<div class="empty mt mb"><h3>Your cart is empty</h3><p>Find your next great read in the store.</p><a class="btn" href="/store.html">Browse eBooks</a></div>';
      return;
    }
    let books;
    try {
      books = (await PG.api('/api/books?limit=48&ids=' + ids.join(','))).books;
    } catch (e) { root.innerHTML = `<div class="alert alert-error mt">${PG.esc(e.message)}</div>`; return; }

    const found = new Set(books.map((b) => b.id));
    const missing = ids.filter((x) => !found.has(x));
    if (missing.length) PG.cart.set(ids.filter((x) => found.has(x))); // drop books that are no longer for sale
    if (!books.length) return render();

    const total = books.reduce((s, b) => s + b.price, 0);
    root.innerHTML = `
      ${missing.length ? '<div class="alert alert-warn mt">Some books in your cart are no longer available and were removed.</div>' : ''}
      <div class="cart-layout">
        <div class="panel">${books.map((b) => `
          <div class="line-item">
            <a href="/book.html?id=${b.id}">${PG.cover(b)}</a>
            <div><h3><a href="/book.html?id=${b.id}">${PG.esc(b.title)}</a></h3>
              <div class="muted">${PG.esc(b.author)}</div>
              <button class="link-btn" type="button" data-remove="${b.id}">Remove</button></div>
            <strong class="price">${PG.money(b.price)}</strong>
          </div>`).join('')}</div>
        <aside class="panel">
          <h2>Order summary</h2>
          <div class="summary-row"><span>Items (${books.length})</span><span>${PG.money(total)}</span></div>
          <div class="summary-row total"><span>Total</span><span>${PG.money(total)}</span></div>
          <a class="btn btn-block mt" href="/checkout.html">Proceed to checkout</a>
          <a class="btn btn-outline btn-block mt" href="/store.html">Continue shopping</a>
          <p class="hint mt">eBooks are digital products. You can buy each book once and download it any time from My Library.</p>
        </aside>
      </div>`;
  }

  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-remove]');
    if (!b) return;
    PG.cart.remove(Number(b.dataset.remove));
    render();
  });
  render();
});
