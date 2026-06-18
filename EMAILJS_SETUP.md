# EmailJS Setup Guide (Gmail)

Follow these steps once to enable checkout email alerts (including phone notifications via email-to-SMS).

## Step 1 — Create an EmailJS account

1. Go to [https://www.emailjs.com/](https://www.emailjs.com/) and sign up (free tier: 200 emails/month).
2. Verify your email address.

## Step 2 — Connect Gmail

1. In EmailJS dashboard, click **Email Services → Add New Service**.
2. Choose **Gmail**.
3. Click **Connect Account** and sign in with the Gmail account that will *send* alerts.
4. Copy the **Service ID** (looks like `service_abc1234`).

## Step 3 — Create an email template

1. Go to **Email Templates → Create New Template**.
2. Set these fields:

| Field | Value |
|-------|-------|
| **To Email** | `{{to_email}}` |
| **Subject** | `{{subject}}` |
| **Content / Body** | `{{message}}` |

3. Save the template and copy the **Template ID** (looks like `template_xyz5678`).

### Optional template variables

You can also use these in the body for richer emails:

```
Product: {{product_name}}
Barcode: {{barcode}}
Remaining: {{remaining}}

{{message}}
```

## Step 4 — Get your Public Key

1. Go to **Account → General** (or **API Keys**).
2. Copy your **Public Key**.

## Step 5 — Configure the app

1. Open your Inventory Tracker site.
2. Tap **Owner** (enter PIN) → **Settings**.
3. Fill in:
   - **Owner notification email** — where alerts go (your phone email or regular inbox)
   - **EmailJS public key**
   - **EmailJS service ID**
   - **EmailJS template ID**
4. Click **Send Test Notification** to verify.
5. Click **Save Settings**.

## Phone alerts via email-to-SMS

Most carriers provide an email address that forwards to your phone as a text:

| Carrier | Email format |
|---------|--------------|
| Verizon | `1234567890@vtext.com` |
| AT&T | `1234567890@txt.att.net` |
| T-Mobile | `1234567890@tmomail.net` |
| Sprint | `1234567890@messaging.sprintpcs.com` |

Use that address as your **Owner notification email** in Settings.

## Troubleshooting

| Problem | Fix |
|---------|-----|
| Test email fails | Double-check Service ID, Template ID, and Public Key |
| Email goes to spam | Check spam folder; add sender to contacts |
| Gmail blocks sending | Reconnect Gmail service in EmailJS dashboard |
| CORS error | EmailJS must be called from HTTPS (GitHub Pages works) |
