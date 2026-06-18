# InventoryTracker Pro

A secure, full-stack barcode inventory tracking application with dual-gate (owner/worker) authentication, a live camera-based scanner, a color-coded stock dashboard, and automatic Twilio SMS alerts on every sale.

## Stack

- **Frontend:** Vanilla HTML5 / CSS3 / JavaScript SPA, Html5-QRCode for camera scanning
- **Backend:** Node.js + Express
- **Database:** SQLite (better-sqlite3, WAL mode)
- **SMS:** Twilio

## Project Structure

```
inventory-tracker-pro/
├── server.js
├── package.json
├── .env.example
├── .gitignore
├── database/
│   └── init.js
├── middleware/
│   ├── auth.js
│   └── ownerAuth.js
├── routes/
│   ├── auth.js
│   ├── inventory.js
│   └── scan.js
├── utils/
│   └── twilio.js
└── public/
    ├── index.html
    ├── styles.css
    ├── app.js
    ├── sw.js
    ├── manifest.json
    └── icon.svg
```

## 1. Install dependencies

```bash
npm install
```

## 2. Configure environment

```bash
cp .env.example .env
openssl rand -hex 64   # paste the output into JWT_SECRET in .env
```

Fill in `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE` (your purchased Twilio number), and `OWNER_PHONE` (the recipient of sale alerts) in `.env`. On a Twilio trial account, `OWNER_PHONE` must first be added under Verified Caller IDs in the Twilio console.

## 3. Initialize the database

```bash
npm run init-db
```

This creates `database/inventory.db`, seeds a default owner (`admin` / `admin123`, PIN `1234`), a default worker (`worker1` / `worker123`), and seven sample inventory items.

## 4. Run

```bash
npm run dev     # development, auto-restart via nodemon
npm start       # production
```

Then visit `http://localhost:3000`.

## How the access control works

Logging in issues a JWT containing the user's `role` and `ownerVerified: false`. Workers are locked to the scanner screen only — there is no client-side route that exposes inventory data, and every owner-only request is independently re-checked on the server for both `role === 'owner'` and `ownerVerified === true`, so manipulating frontend JavaScript variables cannot grant access. Owners must additionally submit their security PIN at `/api/auth/verify-pin`, which issues a new, short-lived (4-hour) token with `ownerVerified: true` before the dashboard unlocks. An owner can voluntarily "lock" the dashboard again via `/api/auth/lock` without fully signing out.

## How a sale triggers an SMS

A checkout scan runs inside a single SQLite transaction: it reads current stock, verifies it's above zero, decrements it by one, and writes a log row — all atomically, so two near-simultaneous scans of the same low-stock item cannot both succeed. The HTTP response is sent to the browser immediately afterward; the Twilio SMS dispatch fires asynchronously right after that, so a slow or failing SMS provider never delays the scan response or risks rolling back the inventory change.

## Production checklist

- Change the default admin/worker passwords and PIN before going live.
- Serve over HTTPS — camera access via `getUserMedia` requires a secure context (HTTPS or `localhost`).
- Set `NODE_ENV=production` and make sure `CLIENT_ORIGIN` matches your real deployed domain exactly.
- Back up `database/inventory.db` together with its companion `-wal` and `-shm` files (WAL mode).
- Upgrade Twilio from a trial account to a paid account before sending alerts to real, unverified numbers.
- Run with a process manager for crash recovery, e.g. `pm2 start server.js --name inventory-tracker`.

## License

Provided as-is for your own use, modification, and deployment.
