/* PUSTAKGHAR - shared browser code: API calls, cart, header/footer, helpers */
(function () {
  'use strict';

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const money = (n) => (Number(n) === 0 ? 'Free' : 'Rs ' + Number(n).toLocaleString('en-IN'));
  const usd = (cents) => '$' + (cents / 100).toFixed(2);
  const parseDate = (s) => new Date(String(s).replace(' ', 'T') + 'Z');
  const fmtDate = (s) => (s ? parseDate(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
  const fmtDateTime = (s) => (s ? parseDate(s).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
  const fmtSize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
  const safeNext = (n) => (typeof n === 'string' && /^\/(?!\/)[\w\-./?=&%]*$/.test(n) ? n : '/library.html');

  const PG = { user: null, csrf: null, esc, $, $$, money, usd, fmtDate, fmtDateTime, fmtSize, safeNext };

  // ---------- API ----------
  PG.api = async function (path, { method = 'GET', json, form } = {}) {
    const headers = {};
    let body;
    if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
    if (form) body = form;
    if (PG.csrf && method !== 'GET') headers['X-CSRF-Token'] = PG.csrf;
    let res;
    try {
      res = await fetch(path, { method, headers, body, credentials: 'same-origin' });
    } catch (e) {
      throw new Error('Cannot reach the server. Check your internet connection.');
    }
    let data = null;
    try { data = await res.json(); } catch (e) { /* empty */ }
    if (!res.ok) {
      const err = new Error((data && data.error) || 'Something went wrong.');
      err.status = res.status;
      throw err;
    }
    return data;
  };

  // ---------- toast ----------
  PG.toast = function (msg, type) {
    let wrap = $('.toast-wrap');
    if (!wrap) { wrap = document.createElement('div'); wrap.className = 'toast-wrap'; wrap.setAttribute('aria-live', 'polite'); document.body.appendChild(wrap); }
    const t = document.createElement('div');
    t.className = 'toast' + (type === 'error' ? ' error' : '');
    t.textContent = msg;
    wrap.appendChild(t);
    setTimeout(() => t.remove(), 3500);
  };

  // ---------- cart (kept in this browser; prices are re-checked on the server) ----------
  const KEY = 'pg_cart';
  PG.cart = {
    get() { try { const a = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(a) ? a.filter(Number.isInteger) : []; } catch (e) { return []; } },
    set(a) { try { localStorage.setItem(KEY, JSON.stringify([...new Set(a)])); } catch (e) { /* private mode */ } PG.updateBadge(); },
    add(id) { const a = this.get(); if (!a.includes(id)) a.push(id); this.set(a); },
    remove(id) { this.set(this.get().filter((x) => x !== id)); },
    clear() { this.set([]); },
    has(id) { return this.get().includes(id); },
  };
  PG.updateBadge = function () {
    const n = PG.cart.get().length;
    $$('[data-cart-count]').forEach((el) => { el.textContent = n || ''; el.dataset.n = n; });
  };

  // ---------- book cover & card ----------
  PG.cover = function (b) {
    if (b.cover_url) return `<div class="cover"><img src="${esc(b.cover_url)}" alt="Cover of ${esc(b.title)}" loading="lazy"></div>`;
    return `<div class="cover c${b.id % 6}"><div class="ph"><span>PUSTAKGHAR</span><b>${esc(b.title)}</b><span>${esc(b.author)}</span></div></div>`;
  };
  PG.bookCard = function (b) {
    const href = `/book.html?id=${b.id}`;
    return `<article class="book-card">
      <a class="cover-link" href="${href}" aria-label="${esc(b.title)}">${PG.cover(b)}</a>
      <div class="bc-body">
        <span class="bc-cat">${esc(b.category_name || 'eBook')}</span>
        <h3><a href="${href}">${esc(b.title)}</a></h3>
        <p class="bc-author">${esc(b.author)}</p>
        <div class="bc-foot">
          <strong class="price${b.price === 0 ? ' free' : ''}">${money(b.price)}</strong>
          <button class="btn btn-sm" type="button" data-add="${b.id}">Add to cart</button>
        </div>
      </div></article>`;
  };
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-add]');
    if (!btn) return;
    const id = Number(btn.dataset.add);
    if (PG.cart.has(id)) { PG.toast('Already in your cart'); return; }
    PG.cart.add(id);
    PG.toast('Added to cart');
  });

  // ---------- header / footer ----------
  const LOGO = '<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="3" y="3" width="26" height="26" rx="7" fill="#0e6b40"/><path d="M9 9.5c2.6-.9 5.2-.5 7 1v12c-1.8-1.5-4.4-1.9-7-1z" fill="#fff"/><path d="M23 9.5c-2.6-.9-5.2-.5-7 1v12c1.8-1.5 4.4-1.9 7-1z" fill="#bfe6cf"/></svg>';
  const CART_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2 3h3l2.6 12.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.5L21 8H6"/></svg>';
  const MENU_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';

  function renderChrome() {
    const header = $('#site-header');
    if (header) {
      const here = location.pathname.replace(/\/$/, '') || '/';
      const link = (href, text) => `<a href="${href}"${here === href || (href === '/' && here === '/index.html') || here === href.replace('.html', '') ? ' class="active"' : ''}>${text}</a>`;
      const u = PG.user;
      const account = u
        ? `${link('/library.html', 'My Library')}${u.role === 'admin' ? '<a href="/admin">Admin</a>' : ''}<a href="#" id="logout-link">Log out</a>`
        : `${link('/login.html', 'Login')}${link('/register.html', 'Register')}`;
      header.className = 'site-header';
      header.innerHTML = `<div class="container nav-bar">
        <a class="logo" href="/">${LOGO}<span>PUSTAKGHAR</span></a>
        <nav class="nav-links" id="nav-links" aria-label="Main">${link('/', 'Home')}${link('/store.html', 'eBook Store')}${link('/about.html', 'About')}${link('/contact.html', 'Contact')}${account}</nav>
        <div class="nav-actions">
          <a class="icon-btn" href="/cart.html" aria-label="Shopping cart">${CART_ICON}<span class="badge" data-cart-count></span></a>
          <button class="icon-btn menu-toggle" id="menu-toggle" type="button" aria-label="Open menu" aria-expanded="false">${MENU_ICON}</button>
        </div></div>`;
      $('#menu-toggle').addEventListener('click', (e) => {
        const open = $('#nav-links').classList.toggle('open');
        e.currentTarget.setAttribute('aria-expanded', open);
      });
      const lo = $('#logout-link');
      if (lo) lo.addEventListener('click', async (e) => {
        e.preventDefault();
        try { await PG.api('/api/auth/logout', { method: 'POST', json: {} }); } catch (err) { /* ignore */ }
        location.href = '/';
      });
    }
    const footer = $('#site-footer');
    if (footer) {
      footer.className = 'site-footer';
      footer.innerHTML = `<div class="container"><div class="foot-grid">
        <div><a class="logo logo-light" href="/">${LOGO}<span>PUSTAKGHAR</span></a>
          <p class="foot-note">Read more. Own it forever. Instant PDF eBooks, delivered securely to your library.</p></div>
        <div><h4>Explore</h4><ul class="foot-links"><li><a href="/store.html">eBook Store</a></li><li><a href="/library.html">My Library</a></li><li><a href="/about.html">About us</a></li><li><a href="/contact.html">Contact us</a></li></ul></div>
        <div><h4>Help</h4><ul class="foot-links"><li><a href="/policies.html#terms">Terms of use</a></li><li><a href="/policies.html#privacy">Privacy policy</a></li><li><a href="/policies.html#refunds">Refund policy</a></li></ul></div>
      </div><div class="copy">&copy; ${new Date().getFullYear()} PUSTAKGHAR. All rights reserved.</div></div>`;
    }
    PG.updateBadge();
  }

  PG.requireLogin = function () {
    if (!PG.user) {
      location.href = '/login.html?next=' + encodeURIComponent(location.pathname + location.search);
      return false;
    }
    return true;
  };

  PG.ready = (async function () {
    try {
      const me = await PG.api('/api/me');
      PG.user = me.user;
      PG.csrf = me.csrf;
    } catch (e) { /* offline: treat as logged out */ }
    renderChrome();
  })();

  window.PG = PG;
})();
