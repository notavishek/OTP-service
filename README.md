# ✉️ Free OTP Service

A free, open-source **Email OTP (One-Time Password) verification API** with a live setup & code-generator UI. Add email verification to any backend with two HTTP requests — no API keys, no database, and no server management.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20.12+-green.svg)](https://nodejs.org)
[![Live Service](https://img.shields.io/badge/Live%20Service-Vercel-000000.svg)](https://otp-service-dun.vercel.app)

> **Quick Navigation**  
> 1. [Setup Guide — Use It in Your Backend](#setup-guide--use-it-in-your-backend) *(for developers integrating the API)*  
> 2. [How It Works — Project Architecture & Internals](#how-it-works--project-architecture--internals) *(how the service is built, secured, and hosted)*

---

# Setup Guide — Use It in Your Backend

Follow these steps to add 6-digit email OTP verification to your project using the live hosted service at **`https://otp-service-dun.vercel.app`**.

### Step 1 — Create a Gmail App Password

Each app sends OTP emails from its own Gmail account (using a dedicated Gmail account for your app is recommended):

1. Enable **2-Step Verification** at [myaccount.google.com/security](https://myaccount.google.com/security).
2. Generate an App Password at [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords).
3. Copy the **16-letter App Password** (your regular Gmail password will not work).

### Step 2 — Generate Your Config & Code via the Hosted UI

Open **[https://otp-service-dun.vercel.app](https://otp-service-dun.vercel.app)** in your browser:

1. Enter your **Gmail address** and **App Password**.
2. *(Optional)* Customize your **App name**, **Subject**, **Message**, and **Footer** — the email preview and code update live as you type.
3. Copy the generated **`.env`** variables and **backend snippet** (Node.js, Python, cURL, or PowerShell).

> Everything typed in the setup UI stays strictly inside your browser — nothing is stored on the server.

### Step 3 — Add Environment Variables to Your Backend

Add these to your backend's `.env` file (or your hosting provider's environment settings):

```env
OTP_URL=https://otp-service-dun.vercel.app
SMTP_USER=your-gmail@gmail.com
SMTP_PASS=your16letterapppassword
```

### Step 4 — Integrate Into Your Backend

#### Node.js (Node 18+, zero dependencies)

```js
const OTP_URL = process.env.OTP_URL || 'https://otp-service-dun.vercel.app';
const SMTP_USER = process.env.SMTP_USER;
const SMTP_PASS = process.env.SMTP_PASS;

export async function sendOtp(email, appName = 'My App') {
  const res = await fetch(`${OTP_URL}/otp/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      smtp_user: SMTP_USER,
      smtp_pass: SMTP_PASS,
      app_name: appName,
    }),
    signal: AbortSignal.timeout(60_000),
  });
  return res.json();
}

export async function verifyOtp(email, code) {
  const res = await fetch(`${OTP_URL}/otp/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, smtp_user: SMTP_USER, code }),
    signal: AbortSignal.timeout(60_000),
  });
  return (await res.json()).verified === true;
}
```

#### Python (`pip install requests`)

```python
import os
import requests

OTP_URL = os.environ.get("OTP_URL", "https://otp-service-dun.vercel.app")
SMTP_USER = os.environ["SMTP_USER"]
SMTP_PASS = os.environ["SMTP_PASS"]

def send_otp(email, app_name="My App"):
    return requests.post(f"{OTP_URL}/otp/send", json={
        "email": email,
        "smtp_user": SMTP_USER,
        "smtp_pass": SMTP_PASS,
        "app_name": app_name,
    }, timeout=60).json()

def verify_otp(email, code):
    return requests.post(f"{OTP_URL}/otp/verify", json={
        "email": email,
        "smtp_user": SMTP_USER,
        "code": code,
    }, timeout=60).json().get("verified") is True
```

#### cURL

```bash
# 1. Send a 6-digit code
curl -X POST https://otp-service-dun.vercel.app/otp/send \
  -H "Content-Type: application/json" \
  -d '{
    "email": "user@example.com",
    "smtp_user": "developer@gmail.com",
    "smtp_pass": "abcdefghijklmnop",
    "app_name": "My App"
  }'

# 2. Verify the code
curl -X POST https://otp-service-dun.vercel.app/otp/verify \
  -H "Content-Type: application/json" \
  -d '{
    "email": "user@example.com",
    "smtp_user": "developer@gmail.com",
    "code": "123456"
  }'
```

### API Reference

Base URL: **`https://otp-service-dun.vercel.app`**

#### `POST /otp/send`

Generates and emails a 6-digit verification code.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `email` | string | ✅ | Recipient's email address |
| `smtp_user` | string | ✅ | Your Gmail address |
| `smtp_pass` | string | ✅ | Your 16-letter Gmail App Password (spaces allowed) |
| `app_name` | string | ❌ | Sender display name and `{app}` placeholder value (default: `"OTP Service"`) |
| `subject` | string | ❌ | Custom email subject (max 150 chars, supports `{app}`) |
| `message` | string | ❌ | Custom text above the code box (max 1000 chars, supports `{app}`) |
| `footer` | string | ❌ | Custom text below the code box (max 500 chars, supports `{app}`) |

**Responses:** `200 { "success": true, "message": "OTP sent" }` · `400` invalid input · `401` Gmail rejected credentials · `429` rate-limited or locked · `500` email delivery failed.

#### `POST /otp/verify`

Verifies the 6-digit code entered by your user. Each code works **once** and expires after **5 minutes**.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `email` | string | ✅ | Same recipient email used in `/otp/send` |
| `smtp_user` | string | ✅ | Same Gmail address used in `/otp/send` |
| `code` | string | ✅ | The 6-digit code |

**Responses:** `200 { "verified": true }` · `400 { "verified": false, "error": "Invalid OTP", "attempts_left": 3 }` (or `"OTP expired"` / `"No OTP found"`) · `429` too many failed attempts.

#### `GET /health`

Health check endpoint. Returns `200 { "status": "ok" }`.

### Usage Checklist & Limits

- **Backend-only calls:** Never expose `SMTP_USER` or `SMTP_PASS` in frontend/browser code.
- **Session handling:** After `verified: true`, create a real session (`HttpOnly`, `Secure` cookie or signed token) in your backend.
- **Protect your own route:** Rate-limit your app's login endpoint per visitor IP.
- **Gmail cap:** ~500 emails/day per Gmail account.

---

# How It Works — Project Architecture & Internals

Everything under the hood: request lifecycle, security controls, serverless storage, repository layout, and testing.

### Request Lifecycle

```text
Developer's Backend               Vercel Serverless API               External Services
        │                                 │                                  │
        ├── POST /otp/send ──────────────►│── sends HTML + text email ──────►│ Gmail SMTP (port 587)
        │   (email, smtp creds, wording)  │                                  │   └──► User's inbox
        │                                 │── stores HMAC-hashed OTP ───────►│ Upstash Redis (5m TTL)
        │                                 │                                  │
        ├── POST /otp/verify ────────────►│── reads & verifies HMAC hash ───►│ Upstash Redis
        │   (email, smtp_user, code)      │── deletes code (single-use) ────►│
        │◄── { verified: true } ──────────┤                                  │
```

### Core Components Built

| Component | Files | What It Does |
| --- | --- | --- |
| **OTP API** | [src/app.js](src/app.js), [server.js](server.js), [api/index.js](api/index.js) | Stateless Express 5 API serving `/otp/send`, `/otp/verify`, `/health`, and `/api/*`. Creates an on-demand Nodemailer STARTTLS transport (port `587`, IPv4, 10–15s timeouts) using the caller's credentials and closes it immediately after sending. |
| **Persistence Layer** | [src/store.js](src/store.js) | Shared async store interface with two backends: **Upstash Redis REST** (native `fetch()`, zero extra dependencies) for serverless deployments, and an **in-memory `Map` store** with periodic expiry sweeping for local development and tests. |
| **Email Template Engine** | [src/email-template.js](src/email-template.js), [otp.config.json](otp.config.json) | Loads default wording from `otp.config.json`, merges optional per-request `app_name`, `subject`, `message`, and `footer`, validates lengths, strips header newlines, HTML-escapes all text, and renders both plain-text and styled HTML emails with the 6-digit code box guaranteed. |
| **Hosted Setup UI** | [public/index.html](public/index.html), [public/setup.js](public/setup.js), [public/styles.css](public/styles.css) | Static light/dark web app served from Vercel's CDN at `/`. Provides a live sandboxed `<iframe>` email preview (`POST /api/preview`), auto-detected service URL, masked `.env` generator, and 4-language code snippets. Credentials never leave the browser. |
| **Serverless Config** | [vercel.json](vercel.json) | Configures Vercel static CDN serving, API rewrites (`/health`, `/otp/*`, `/api/*`), `30s` function timeout, `otp.config.json` bundling, and baseline CSP/security headers. |
| **Test Suite** | [test/app.test.js](test/app.test.js), [test/store.test.js](test/store.test.js), [test/email-template.test.js](test/email-template.test.js) | 25 automated tests built on Node's native `node:test` runner using injected mock SMTP transports, a mock Upstash REST server, and a fake clock. |

### Security Controls

- **Cryptographic OTPs & Keyed Hashes:** 6-digit codes generated with `crypto.randomInt(100000, 1000000)`, stored solely as HMAC-SHA256 digests (`OTP_SECRET` in serverless production; random 32-byte key locally), compared with `crypto.timingSafeEqual`.
- **Single-Use & Expiry:** 5-minute TTL (`PX` expiry in Redis) and immediate deletion upon successful verification.
- **Brute-Force & Lockout Protection:** 5 wrong guesses invalidate the active code; 15 wrong guesses in 24 hours lock that `smtp_user + recipient` pair across resends (`429` with `Retry-After`).
- **Rate Limiting:** 5 sends per recipient per 15 minutes (backed by the shared Redis store) + 100 requests per IP per 15 minutes (`trust proxy = 1`).
- **Strict Validation & Headers:** Rejects header-injection characters in email addresses, validates 16-letter App Password format, enforces JSON on `/api/*` writes (`415`), removes `x-powered-by`, and sets `Content-Security-Policy` (`frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `Cache-Control: no-store`.
- **Zero Credential Persistence:** Caller Gmail addresses and App Passwords are used only for the duration of a single `/otp/send` call and are never stored or logged.

### Project Structure

```text
.
├── api/
│   └── index.js               # Vercel serverless entrypoint
├── server.js                  # Local server entrypoint (loads .env & otp.config.json)
├── src/
│   ├── app.js                 # Express routes, security middleware & OTP lifecycle
│   ├── store.js               # Upstash Redis REST & in-memory persistence backends
│   └── email-template.js      # Template validation, HTML escaping & email rendering
├── public/
│   ├── index.html             # Hosted setup & code-generator UI
│   ├── setup.js               # Live preview, .env builder & snippet generator
│   └── styles.css             # Responsive light/dark styles
├── test/
│   ├── app.test.js            # API, security, lockout, rate-limit, serverless & UI tests
│   ├── store.test.js          # Upstash Redis REST & store selection tests
│   └── email-template.test.js # Template validation & HTML rendering tests
├── otp.config.json            # Default email wording
├── vercel.json                # Vercel routing, function settings & CSP headers
├── .env.example               # Example environment variables
└── package.json               # Dependencies & scripts
```

### Tech Stack

- **Runtime:** Node.js >= 20.12 (ESM, native `crypto`, `fetch`, `process.loadEnvFile()`, `node:test`)
- **Framework:** Express 5
- **Mail Transport:** Nodemailer 10 (Gmail SMTP port `587` STARTTLS)
- **Hosting & Storage:** Vercel Serverless Functions + Upstash Redis REST API (in-memory locally)
- **Rate Limiting:** Shared Redis per-recipient limiter + `express-rate-limit` 8 per-IP limiter

### Local Development & Self-Hosting

```bash
git clone https://github.com/notavishek/OTP-service.git
cd OTP-service
npm install
npm test     # run all 25 tests
npm start    # start API + UI locally at http://localhost:3000
```

> On Windows PowerShell, use `npm.cmd` if script execution is restricted.  
> To deploy your own instance on **Vercel + Upstash**, set `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, and a random 64-char hex `OTP_SECRET` in Vercel's Environment Variables.

## License

[MIT](LICENSE)
