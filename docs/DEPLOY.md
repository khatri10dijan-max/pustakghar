# Put PUSTAKGHAR online (deployment guide)

Your site needs a **real computer that is always on** (a server), a **domain name** and **https**.

**Important:** this app saves files (PDFs, covers) and a database file on disk. So **Netlify, Vercel and similar "static/serverless" hosts will NOT work**. Use a small Linux server (a "VPS").

## What you need to buy
1. **A VPS** (Ubuntu 22.04 or 24.04, 1 GB RAM is enough to start, 20 GB+ disk). Providers such as DigitalOcean, Hetzner, Vultr, Contabo and others sell these for a few dollars a month. A server physically close to your customers is faster.
2. **A domain name** (for example `pustakghar.com`) from any domain seller.

## Steps (everything can be done from your Android phone)

### 1. Connect to your server
In Termux: `pkg install openssh`, then
```
ssh root@YOUR_SERVER_IP
```
(The first time, type `yes`. Use the password or SSH key your provider gave you.) Many providers also have a web console button that works in your phone's browser.

### 2. Point your domain at the server
In your domain seller's dashboard, add an **A record**: name `@` (and another for `www`) -> `YOUR_SERVER_IP`. It can take up to a few hours.

### 3. Prepare the server
```
apt update && apt upgrade -y
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt install -y nodejs unzip ufw debian-keyring debian-archive-keyring apt-transport-https curl
adduser --disabled-password --gecos "" pustak
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw --force enable
node -v        # must be 22.13 or higher
```

### 4. Upload the project
From Termux on your phone (the zip is in your Termux home folder):
```
scp ~/pustakghar.zip root@YOUR_SERVER_IP:/home/pustak/
```
Then on the server:
```
cd /home/pustak && unzip pustakghar.zip && chown -R pustak:pustak pustakghar
cd pustakghar && cp .env.example .env && nano .env
```
Set these in `.env`:
```
NODE_ENV=production
BASE_URL=https://yourdomain.com
TRUST_PROXY=1
ADMIN_EMAIL=you@example.com
ADMIN_PASSWORD=a-long-strong-password
```
Add your live payment keys (see `PAYMENTS.md`). Also change `ESEWA_ENV=live` and the eSewa code/key only when you have live credentials; otherwise remove the two `ESEWA_` test lines so the test gateway is not shown to real customers.

### 5. Keep it running (systemd)
```
nano /etc/systemd/system/pustakghar.service
```
Paste:
```
[Unit]
Description=PUSTAKGHAR
After=network.target

[Service]
User=pustak
WorkingDirectory=/home/pustak/pustakghar
ExecStart=/usr/bin/node --disable-warning=ExperimentalWarning server.js
Restart=always
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```
Then:
```
systemctl daemon-reload
systemctl enable --now pustakghar
systemctl status pustakghar        # should say "active (running)"
```
After the first start, edit `.env` and delete the `ADMIN_PASSWORD` value, then `systemctl restart pustakghar`.

### 6. Free https with Caddy
```
apt install -y caddy
nano /etc/caddy/Caddyfile
```
Replace everything with (use your domain):
```
yourdomain.com, www.yourdomain.com {
    request_body {
        max_size 80MB
    }
    reverse_proxy localhost:3000
}
```
```
systemctl reload caddy
```
Caddy gets and renews the https certificate by itself. Visit `https://yourdomain.com`.

### 7. Connect the payment gateways
Follow `PAYMENTS.md` (live keys, Stripe webhook URL `https://yourdomain.com/webhooks/stripe`).

### 8. Backups (do not skip!)
Everything important is in the `data/` folder (database + PDFs + covers). Copy it somewhere safe regularly, for example:
```
tar czf /root/pustakghar-backup-$(date +%F).tgz -C /home/pustak/pustakghar data
```
and download it to your phone/computer with `scp`. Also keep your `.env` somewhere private. Many providers sell automatic server snapshots; they are worth turning on.

### Updating the site later
Upload the new files (keep your `data/` folder and `.env`), then `systemctl restart pustakghar`.

## Go-live checklist
- [ ] `NODE_ENV=production`, `BASE_URL` starts with `https://`, `TRUST_PROXY=1`
- [ ] Admin password removed from `.env`, admin password is strong
- [ ] Demo books deleted
- [ ] About, Contact, Policies pages rewritten with your real details
- [ ] Live payment keys added and one real test purchase done
- [ ] Backups working
- [ ] Only upload books you own the rights to sell

## Troubleshooting
- **Site does not load:** `systemctl status pustakghar` and `journalctl -u pustakghar -n 50`
- **"Security token" errors:** `BASE_URL` does not match the address in the browser
- **Cannot upload a big PDF:** raise `MAX_PDF_MB` in `.env` and `max_size` in the Caddyfile
- **Payments return but stay pending:** check `BASE_URL`, the gateway keys, then press "Check payment" in My Library
