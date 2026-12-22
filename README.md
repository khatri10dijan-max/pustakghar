# PUSTAKGHAR - eBook store

A complete eBook-selling website that you host yourself.

- **Backend:** Node.js + SQLite (database file on your own server), secure local file storage
- **Frontend:** HTML, CSS, JavaScript (green and white, mobile-first)
- **Payments:** eSewa, Khalti and international cards (Stripe Checkout), always confirmed server-to-server
- **No** Supabase, Firebase, WordPress, Shopify or any other backend service

> **Honest note about Express.js:** you asked for Express. The tool I built this with could not download packages, so the server uses Node's own built-in `http` module with a small router written for this project. It does the same job, has **zero dependencies** (nothing to install, nothing to break on a phone), and all of it is tested. If you really want Express later, only `src/http.js` needs to change.

---

## What you get

| Customers can | You (admin) can |
|---|---|
| Register, log in | Add, edit, delete books |
| Browse, search, filter by category and price | Upload PDF + cover image |
| Add to cart, pay with eSewa / Khalti / card | Set prices (Rs, optional US$) |
| See "My Library", download PDFs securely | Publish / unpublish books |
| See purchase history, change password | Manage categories |
| Contact the store | See orders, customers, messages |
| | Sales reports (chart, top books, by payment method, CSV) |

Pages: Home, Store, Book Details, Cart, Checkout, Login, Register, My Library, Contact, About (plus Order result, Policies, 404).

---

## PART 1 - Run it on your Android phone (Termux)

You will run the website **on your phone** so you can try everything. This is for testing. For real customers you need hosting (see `docs/DEPLOY.md`).

### Step 1: Install Termux
Install **Termux** from **F-Droid** (search "Termux F-Droid"). The Play Store version is old and will not work.

### Step 2: Install Node.js
Open Termux and type these lines one by one (press Enter after each):

```
pkg update -y && pkg upgrade -y
pkg install -y nodejs-lts unzip nano
node -v
```
`node -v` must show **v22.13 or higher**. If it shows a smaller number, run `pkg install -y nodejs` instead and check again.

### Step 3: Get the project into Termux
1. Download `pustakghar.zip` to your phone (it goes to the Downloads folder).
2. In Termux:
```
termux-setup-storage
```
Tap **Allow** when Android asks. Then:
```
cp ~/storage/downloads/pustakghar.zip ~
cd ~
unzip pustakghar.zip
cd pustakghar
```

### Step 4: Make your settings file
```
cp .env.example .env
nano .env
```
`nano` is a tiny text editor. Change these lines:
- `ADMIN_EMAIL=` your email
- `ADMIN_PASSWORD=` a strong password (at least 8 characters)

To save: tap **CTRL** (on the extra keys row), then **X**, then **Y**, then **Enter**.

### Step 4b (optional): Add sample books
```
npm run seed-demo
```
This adds 4 labelled sample books so the store is not empty. Delete them in the admin dashboard before you open your real shop.

### Step 5: Start the website
```
npm start
```
You should see "PUSTAKGHAR is running". **Leave Termux open** (swipe it to the background, do not close it).

### Step 6: Open it
In Chrome on your phone go to:
- Website: `http://localhost:3000`
- Admin: `http://localhost:3000/admin` (log in with the admin email and password from Step 4)

### Step 7: After the first start - remove your password from the file
```
nano .env
```
Delete the value after `ADMIN_PASSWORD=` and save. (The admin account is already created.) Forgot the password later? Run `npm run create-admin`.

To stop the website: in Termux press **CTRL + C**.

### Try a test purchase (eSewa sandbox)
`.env.example` already contains eSewa's **public test** product code and key. With the sandbox, no real money moves. When you pay, eSewa asks for a test login (eSewa ID `9711111111`, password `Nepal@123`, from eSewa's developer docs). One catch: eSewa's servers must be able to send the customer back to your site. On a phone with `localhost` the browser does this itself, so it works for you.

---

## PART 2 - How to use the admin dashboard

Open `/admin`. Sections:

1. **Categories** - add or rename categories first (8 are pre-made).
2. **Books -> + Add book** - fill title, author, price in Rs, choose the PDF, optionally a cover (JPG/PNG/WEBP), tick **Published**, press **Add book**.
3. **Orders** - every order with its status (paid / pending / failed), customer, payment method and the payment provider's reference number.
4. **Customers** - search, see how much each spent, disable an account.
5. **Dashboard** - sales totals, chart, top books, sales by payment method, **Download sales (CSV)**.
6. **Messages** - what customers sent through the Contact page.

Notes:
- A book **someone has bought cannot be deleted** (they still need to download it). **Unpublish** it instead.
- "Draft" = hidden from the store. Customers who already bought it can still download it.

---

## What needs things from you (external)

| Item | Needed for | Where |
|---|---|---|
| eSewa **live** merchant product code + secret key | Real eSewa payments | eSewa merchant onboarding |
| Khalti **secret key** | Khalti payments (off until you add it) | Khalti merchant dashboard |
| Stripe **secret key + webhook secret** | International cards (off until you add it) | Stripe account (see eligibility note in `docs/PAYMENTS.md`) |
| A server + domain + HTTPS | Real customers | `docs/DEPLOY.md` |
| Your own About / Contact / Policies text | Trust and gateway approval | `public/about.html`, `public/contact.html`, `public/policies.html` |

Nothing is faked: if a gateway has no key, it does not appear at checkout. An order only becomes **paid** after our server asks the gateway "was this paid, and for how much?" and gets a "yes".

More docs: `docs/PAYMENTS.md` (payments in detail) - `docs/DEPLOY.md` (put it online).

---

## Security summary

- Passwords: scrypt with a random salt (never stored in plain text)
- Login: random session token in an HttpOnly, SameSite cookie; only a hash of it is stored; rate limits against password guessing; disabled accounts are logged out immediately
- CSRF: per-session token + origin check on every state-changing request
- Admin: every admin API and the admin web files require the admin role (checked on the server each time)
- PDFs: stored under random names **outside** the public folder; downloads need login **and** a paid order; never served as static files
- Uploads: file content is checked (real PDF / JPG / PNG / WEBP signatures), size limits, random file names
- Prices: always read from the database at checkout, never trusted from the browser
- Payments: signature checks, amount checks, server-to-server confirmation, idempotent (replays do not double-count)
- Headers: strict Content-Security-Policy (no inline scripts), no framing, nosniff
- SQL: parameterized queries only
- Run `npm test` to run 86 automatic checks of all of the above

**Limits to know:** downloaded PDFs can be shared by the buyer (no DRM or watermarking is included). Only sell books you have the rights to sell.

## Folder map

```
server.js            starts the website
src/                 backend (http.js router, auth.js, db.js, payments/, routes/)
public/              website pages, css, js
private-admin/       admin dashboard (only sent to logged-in admins)
scripts/             create-admin, seed-demo
tests/selftest.js    automatic tests (npm test)
data/                created on first run: database, covers, private PDFs  <- BACK THIS UP
```
