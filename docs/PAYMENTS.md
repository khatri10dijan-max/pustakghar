# Payments guide

How it works for every gateway:

1. Customer presses **Pay**. Our server creates the order using prices from the database.
2. The customer goes to the gateway's own secure page.
3. The gateway sends the customer back to our site.
4. **Our server then asks the gateway directly** if the payment really happened and for the right amount. Only then does the order become **paid** and the book appear in My Library.
5. If the customer closes the page too early, "Check payment" in My Library re-asks the gateway.

A gateway is **off** (hidden at checkout) until its keys are in `.env`.

## eSewa (ePay v2)

- Test mode (default in `.env.example`): product code `EPAYTEST`, secret from eSewa's developer docs, test users from the same docs. Nothing real is charged.
- **Going live:** apply as a merchant with eSewa. They give you a **product code** and **secret key**. Then in `.env`:
  ```
  ESEWA_ENV=live
  ESEWA_PRODUCT_CODE=your_code
  ESEWA_SECRET_KEY=your_secret
  ```
- Please double-check the live "status check" address in eSewa's current docs. Our default is `https://epay.esewa.com.np/api/epay/transaction/status/`. If eSewa gives you a different one, set `ESEWA_STATUS_URL=` in `.env`.
- Your site must use **https** and a real domain (`BASE_URL`) when live, because eSewa sends the customer back to it.

## Khalti (ePayment)

1. Create a merchant account. For testing use Khalti's test merchant dashboard and its **test secret key**.
2. `.env`: `KHALTI_SECRET_KEY=your_key` (and `KHALTI_ENV=live` with your live key when ready).
3. Amounts are sent in paisa; Khalti has a minimum payment (about Rs 10), so avoid paid books cheaper than that.
4. Khalti has no payment webhook, so confirmation happens when the customer returns, plus the "Check payment" button.

## International card payments (Stripe Checkout)

1. Create a Stripe account and copy the **secret key** (starts `sk_test_` for testing, `sk_live_` for real).
2. In Stripe -> Developers -> Webhooks, add the endpoint `https://yourdomain.com/webhooks/stripe` with the event `checkout.session.completed`. Copy its **signing secret** (`whsec_...`).
3. `.env`:
   ```
   STRIPE_SECRET_KEY=sk_...
   STRIPE_WEBHOOK_SECRET=whsec_...
   USD_NPR_RATE=140          # change to the current rate
   ```
4. Customers are charged in **US dollars**. Set a fixed US$ price per book in the admin form, or leave it empty to convert from rupees with `USD_NPR_RATE`.

**Eligibility warning:** Stripe only opens accounts for businesses in countries it supports, and Nepal was not on that list when I checked. Many Nepal-based sellers register a company in a supported country first. Check Stripe's current country list and rules before planning around it. Another international provider can be added by copying `src/payments/stripe.js` (each provider needs `initiate()` and `verify()`).

## Test checklist before real customers

- [ ] Pay for a sample book with eSewa test mode, see the order turn **paid** in Admin -> Orders
- [ ] Download the book from My Library
- [ ] Try cancelling a payment: the order must NOT become paid
- [ ] Switch to live keys, make one real small purchase yourself, then check the money arrived in the provider's dashboard
- [ ] Add your real Terms, Privacy and Refund text (`public/policies.html`)
