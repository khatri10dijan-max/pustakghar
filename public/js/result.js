// Shown after the customer comes back from eSewa / Khalti / Stripe.
// The status below is whatever our SERVER has confirmed with the payment provider.
PG.ready.then(async () => {
  const box = PG.$('#result');
  const q = new URLSearchParams(location.search);
  const orderId = Number(q.get('order'));
  const show = (title, html, cls) => { box.innerHTML = `<h1>${title}</h1>${html}`; if (cls) box.classList.add(cls); };

  if (q.get('error') === 'invalid' || !orderId) {
    show('Payment not recognised', '<p>We could not match this payment to an order. If money was taken from your account, please <a href="/contact.html">contact us</a> with your payment receipt.</p><a class="btn" href="/store.html">Back to store</a>');
    return;
  }
  if (!PG.requireLogin()) return;

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function check(verify) {
    return verify
      ? (await PG.api(`/api/orders/${orderId}/verify`, { method: 'POST', json: {} })).order
      : (await PG.api(`/api/orders/${orderId}`)).order;
  }

  try {
    let order = await check(false);
    for (let i = 0; i < 3 && order.status === 'pending' && !q.get('cancelled'); i++) {
      await wait(2500);
      order = await check(true);
    }
    render(order);
  } catch (e) {
    show('Something went wrong', `<div class="alert alert-error">${PG.esc(e.message)}</div><a class="btn" href="/library.html#orders">View my orders</a>`);
  }

  function render(order) {
    const items = `<ul class="center-list">${order.items.map((i) => `<li>${PG.esc(i.title)}</li>`).join('')}</ul>`;
    if (order.status === 'paid') {
      PG.cart.clear();
      show('Thank you!', `<div class="alert alert-ok">Payment confirmed for order #${order.id}.</div>${items}<p>Your books are ready in your library.</p><a class="btn btn-block" href="/library.html">Go to My Library</a>`);
    } else if (order.status === 'pending') {
      show('Waiting for confirmation', `<div class="alert alert-warn">We have not received a confirmation for order #${order.id} yet.</div><p>${q.get('cancelled') ? 'The payment was cancelled or not finished.' : 'If you already paid, please wait a minute and check again.'}</p>
        <button class="btn btn-block" id="recheck" type="button">Check payment again</button><a class="btn btn-outline btn-block mt" href="/cart.html">Back to cart</a>`);
      PG.$('#recheck').addEventListener('click', async (e) => {
        e.target.disabled = true;
        try { render(await check(true)); } catch (err) { PG.toast(err.message, 'error'); e.target.disabled = false; }
      });
    } else {
      show('Payment not completed', `<div class="alert alert-error">Order #${order.id} was not paid.</div><p>No money was taken, or the provider could not confirm it. If you were charged, please <a href="/contact.html">contact us</a> with order number #${order.id}.</p><a class="btn btn-block" href="/cart.html">Try again</a>`);
    }
  }
});
