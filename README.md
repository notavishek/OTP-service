# ✉️ Free OTP Service

A free, open-source **Email OTP verification API**. Add email verification to your backend with just two API calls — no API keys, no database, no server setup.

Each developer uses their own Gmail credentials per request. The server stores nothing.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20.12+-green.svg)](https://nodejs.org)

---

## How it works

```
Your Backend                    Free OTP Service                 Gmail SMTP
     │                                │                              │
     ├── POST /otp/send ─────────────►│── sends email ──────────────►│──► User's inbox
     │   (email, smtp credentials)    │                              │
     │                                │   stores hashed OTP          │
     │                                │                              │
     ├── POST /otp/verify ───────────►│                              │
     │   (email, code)                │                              │
     │◄── { verified: true } ─────────┤                              │
```

Pass your Gmail address and App Password in the request. The server sends the 6-digit code, keeps a short-lived hash in memory, and verifies it when your user submits it.

---

## Quick Start

### Easiest way: use the interactive Setup UI

Open **[https://free-otp-service-zmco.onrender.com](https://free-otp-service-zmco.onrender.com)** in your browser:

1. Enter your **Gmail address** and [App Password](https://myaccount.google.com/apppasswords)
2. Customize your **App name**, **Subject**, **Message**, and **Footer** with live preview
3. Click **Send test email** to verify your Gmail works
4. Copy the generated **`.env`** values and **backend code** (Node.js, Python, cURL, or PowerShell)

Nothing is stored on the server — your credentials stay in your browser and your own backend's `.env`.

### Or call the API directly

All you need:
1. The **Service URL**: `https://free-otp-service-zmco.onrender.com`
2. Your Gmail address + a Google [App Password](https://myaccount.google.com/apppasswords)

That's it — two API calls from your backend:

```bash
# 1. Send a verification code
curl -X POST https://free-otp-service-zmco.onrender.com/otp/send \
  -H "Content-Type: application/json" \
  -d '{
    "email": "user@example.com",
    "smtp_user": "developer@gmail.com",
    "smtp_pass": "abcdefghijklmnop",
    "app_name": "My App"
  }'

# 2. Verify the code
curl -X POST https://free-otp-service-zmco.onrender.com/otp/verify \
  -H "Content-Type: application/json" \
  -d '{
    "email": "user@example.com",
    "smtp_user": "developer@gmail.com",
    "code": "123456"
  }'
```

---

## API Reference

### `GET /health`

Health check. Returns `200 { "status": "ok" }`.

### `POST /otp/send`

Sends a 6-digit verification code to the recipient's email.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `email` | string | ✅ | Recipient's email address |
| `smtp_user` | string | ✅ | Developer's Gmail address |
| `smtp_pass` | string | ✅ | Developer's Gmail App Password (16 letters) |
| `app_name` | string | ❌ | Shown as sender name and replaces `{app}` (default: `"OTP Service"`) |
| `subject` | string | ❌ | Custom email subject (up to 150 chars, supports `{app}`) |
| `message` | string | ❌ | Custom text above the 6-digit code (up to 1000 chars, supports `{app}`) |
| `footer` | string | ❌ | Custom text below the 6-digit code (up to 500 chars, supports `{app}`) |

**Responses:**

| Status | Body |
|--------|------|
| `200` | `{ "success": true, "message": "OTP sent" }` |
| `400` | Invalid input |
| `401` | Gmail credentials rejected |
| `429` | Rate limited |
| `500` | Email delivery failed |

### `POST /otp/verify`

Verifies the code the user entered.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `email` | string | ✅ | Same email the code was sent to |
| `smtp_user` | string | ✅ | Same Gmail address used to send |
| `code` | string | ✅ | The 6-digit code |

**Responses:**

| Status | Body |
|--------|------|
| `200` | `{ "verified": true }` |
| `400` | `{ "verified": false, "error": "Invalid OTP", "attempts_left": 3 }` |
| `429` | Too many failed attempts |

Each code works **once** and expires after **5 minutes**.

---

## Integration Examples

### Node.js

```js
const OTP_URL = 'https://free-otp-service-zmco.onrender.com';
const SMTP_USER = process.env.SMTP_USER;
const SMTP_PASS = process.env.SMTP_PASS;

async function sendOtp(email, appName = 'My App') {
  const res = await fetch(OTP_URL + '/otp/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, smtp_user: SMTP_USER, smtp_pass: SMTP_PASS, app_name: appName }),
  });
  return res.json();
}

async function verifyOtp(email, code) {
  const res = await fetch(OTP_URL + '/otp/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, smtp_user: SMTP_USER, code }),
  });
  return (await res.json()).verified === true;
}
```

### Python

```python
import os, requests

OTP_URL = "https://free-otp-service-zmco.onrender.com"
SMTP_USER = os.environ["SMTP_USER"]
SMTP_PASS = os.environ["SMTP_PASS"]

def send_otp(email, app_name="My App"):
    return requests.post(f"{OTP_URL}/otp/send", json={
        "email": email, "smtp_user": SMTP_USER,
        "smtp_pass": SMTP_PASS, "app_name": app_name,
    }).json()

def verify_otp(email, code):
    return requests.post(f"{OTP_URL}/otp/verify", json={
        "email": email, "smtp_user": SMTP_USER, "code": code,
    }).json().get("verified") is True
```

---

## Deploy for Free

### 1. Deploy on Render

1. Push this repo to GitHub
2. Go to [Render Dashboard](https://dashboard.render.com) → **New → Blueprint**
3. Select your repo — `render.yaml` auto-configures everything
4. Click **Apply** — live in ~2 minutes

### 2. Keep it awake with UptimeRobot

Render's free tier sleeps after 15 min of no traffic. Fix it in 1 minute:

1. Sign up at [uptimerobot.com](https://uptimerobot.com) (free)
2. Add a **HTTP(s)** monitor pointing to `https://your-app.onrender.com/health`
3. Set interval to **5 minutes**

Your server now stays awake 24/7.

---

## Security

| Feature | Detail |
|---------|--------|
| **OTP storage** | HMAC-hashed, in memory — codes can't be recovered |
| **Expiry** | 5 minutes, single use |
| **Brute-force protection** | 5 wrong guesses → code cancelled. 15 wrong in 24h → email locked |
| **Rate limiting** | 5 OTPs per email per 15 min, 5 test emails per Gmail per 15 min, + 100 req/IP per 15 min |
| **Input validation** | Strict email format, App Password format (16 letters), HTML-escaped templates |
| **No storage on server** | Gmail credentials are used once per request and never saved |
| **Hosted UI** | Served with strict CSP (`frame-ancestors 'none'`), `no-store` API responses, and JSON-only writes |

### Developer's responsibility

- Always call this API **from your backend**, never from browser code
- Store `SMTP_USER` and `SMTP_PASS` in environment variables
- After `verified: true`, create a proper session (HttpOnly, Secure cookie)
- Rate-limit your own "send code" endpoint per visitor IP

---

## Limits

| | |
|---|---|
| **Gmail daily cap** | ~500 emails/day per Gmail account |
| **Sender address** | The developer's Gmail (not a custom domain) |
| **OTP storage** | In-memory — a server restart clears pending codes |
| **Instances** | Run one instance only (no shared state) |

---

## Development

```bash
npm test        # run the test suite
npm start       # start the API + setup UI on http://localhost:3000
```

## License

[MIT](LICENSE)
