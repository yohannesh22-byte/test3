# Deploy to GitHub Pages

## Quick deploy (3 files)

Your site only needs these files at the **repository root**:

```
index.html
styles.css
app.js
.nojekyll
```

## Option A — New repository (recommended)

Run these commands in PowerShell from the `inventory-tracker` folder:

```powershell
cd C:\Users\user\inventory-tracker
git init
git add index.html styles.css app.js README.md EMAILJS_SETUP.md DEPLOY.md .nojekyll .gitignore
git commit -m "Add inventory tracker for GitHub Pages"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/inventory-tracker.git
git push -u origin main
```

Then on GitHub:

1. Open your repo → **Settings → Pages**
2. Source: **Deploy from a branch**
3. Branch: **main**, folder: **/ (root)**
4. Save

Live URL: `https://YOUR_USERNAME.github.io/inventory-tracker/`

## Option B — Use existing repo (test3)

If you want to deploy to `yohannesh22-byte/test3`:

```powershell
cd C:\Users\user\inventory-tracker
git init
git add index.html styles.css app.js README.md EMAILJS_SETUP.md DEPLOY.md .nojekyll .gitignore
git commit -m "Add inventory tracker"
git branch -M main
git remote add origin https://github.com/yohannesh22-byte/test3.git
git push -u origin main --force
```

> Warning: `--force` replaces everything in that repo. Only use if test3 is empty or you want to overwrite it.

## Enable GitHub Pages

1. Repo → **Settings → Pages**
2. Branch: **main**, folder: **/ (root)**
3. Wait 1–2 minutes, then visit your Pages URL

## After deploy

1. Open the live site on your phone (HTTPS required for camera).
2. Go to **Owner → Settings** and set up EmailJS (see `EMAILJS_SETUP.md`).
3. Tap **Send Test Notification** to confirm alerts work.
