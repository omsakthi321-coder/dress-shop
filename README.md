# Dress Shop – Online shop + Billing (தமிழ் / English)

- `index.html` – customer online shop (offers, coupons, cart, WhatsApp / UPI order)
- `billing.html` – owner billing app (works offline, installs on phone)
- `api.php` – server for both on normal PHP hosting (SQLite database is created automatically in `data/`)
- `apps-script.gs` – optional Google Sheet backend when there is no PHP hosting
- `API.md` – API for a future mobile app
- `src/` – sources; `python3 src/build.py` builds into `../hosting/`

Setup on cPanel: see `README-TAMIL.txt`.
