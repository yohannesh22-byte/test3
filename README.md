# Inventory Tracker

A static, GitHub Pages–ready inventory management website with barcode/QR scanning, checkout alerts, and a PIN-protected owner dashboard.

## Features

- **Scanner-first home page** — check out items or add new inventory via camera or manual entry
- **Barcode & QR support** — CODE_128, EAN, UPC, QR, and more
- **Owner dashboard** — stock stats, visual stock bars, inventory table, sales history, activity log, active sessions
- **Email notifications** — checkout alerts via [EmailJS](https://www.emailjs.com/) (works with phone email-to-SMS)
- **Settings** — notification email, EmailJS keys, PIN change, color themes, low-stock threshold
- **No server required** — runs entirely in the browser with localStorage

## Deploy to GitHub Pages

1. Create a new GitHub repository (or use an existing one).
2. Copy these files to the **repository root**:
   - `index.html`
   - `styles.css`
   - `app.js`
3. Push to GitHub.
4. Go to **Settings → Pages**.
5. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
6. Choose branch **`main`** and folder **`/ (root)`**, then Save.
7. Your site will be live at `https://<username>.github.io/<repo-name>/`.

> **Note:** Camera scanning requires HTTPS. GitHub Pages provides HTTPS automatically.

## Email Setup (checkout notifications)

1. Sign up at [emailjs.com](https://www.emailjs.com/) (free tier available).
2. Create an **Email Service** (Gmail, Outlook, etc.).
3. Create an **Email Template** with these variables:
   - `{{to_email}}` — recipient
   - `{{subject}}` — email subject
   - `{{message}}` — full message body
   - Optional: `{{product_name}}`, `{{barcode}}`, `{{remaining}}`
4. In the template, set **To Email** to `{{to_email}}`.
5. Open the site → **Owner** → **Settings** and enter:
   - Your notification email (owner's phone email or regular inbox)
   - EmailJS Public Key, Service ID, and Template ID

## Usage

| Screen | How to access |
|--------|---------------|
| Scanner | Default landing page |
| Owner Dashboard | Tap **Owner** (top right) → enter PIN |
| Settings | From Owner Dashboard → **Settings** |

### Scanner modes

- **Check Out** — scan an existing item to decrement stock and trigger a notification
- **Add Item** — scan a new barcode, then fill in name, category, and quantity

## Data storage

All data is stored in the browser's **localStorage** on the device you're using. To back up, use **Settings → Export Data**. Clearing browser data will remove inventory.

## Files

```
index.html   — main app shell
styles.css   — themes and layout
app.js       — scanner, inventory logic, dashboard
```

## Local preview

Open `index.html` in a browser, or run a simple static server:

```bash
npx serve .
```

Then visit `http://localhost:3000`.
