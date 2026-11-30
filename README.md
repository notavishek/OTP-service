# ✉️ Free OTP Service

A free, open-source **Email OTP (One-Time Password) verification API** with a hosted code-generator UI. Add email verification to any backend with two HTTP calls — no API keys, no database, and no server setup.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20.12+-green.svg)](https://nodejs.org)
[![Live Service](https://img.shields.io/badge/Live%20Service-Vercel-000000.svg)](https://otp-service-dun.vercel.app)


---

# How to Use It in Your Project

Everything you need to add email OTP login or verification to your own backend.

### Step 1 — Get a Gmail App Password

You send codes through your own Gmail account (a separate Gmail account just for your app is recommended):

1. Turn on **2-Step Verification** at [myaccount.google.com/security](https://myaccount.google.com/security).
2. Create an App Password at [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords).
3. Copy the **16-letter App Password** (your normal Gmail password will not work).

### Step 2 — Generate Your `.env` and Code (Recommended)

Open **[https://otp-service-dun.vercel.app](https://otp-service-dun.vercel.app)** in your browser:

1. Enter your **Gmail address** and **App Password**.
2. *(Optional)* Customize your **App name**, **Subject**, **Message**, and **Footer** — the email preview and code snippets update live as you type.
3. Copy the generated **`.env`** block and **backend code** (Node.js, Python, cURL, or PowerShell) straight into your project.

> Everything you type on the web UI stays strictly in your browser — nothing is stored on the server.

### Step 3 — Add Credentials to Your Backend `.env`

```env
OTP_URL=https://otp-service-dun.vercel.app
SMTP_USER=your-gmail@gmail.com
SMTP_PASS=your16letterapppassword
```

### Step 4 — Call the API From Your Backend

#### Node.js (Node 18+, no packages needed)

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

Base URL: `https://otp-service-dun.vercel.app`

#### `POST /otp/send`

Generates and emails a 6-digit OTP code.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `email` | string | ✅ | Recipient's email address |
| `smtp_user` | string | ✅ | Your Gmail address |
| `smtp_pass` | string | ✅ | Your 16-letter Gmail App Password (spaces allowed) |
| `app_name` | string | ❌ | Sender display name and `{app}` placeholder value (default: `"OTP Service"`) |
| `subject` | string | ❌ | Custom email subject (up to 150 chars, supports `{app}`) |
| `message` | string | ❌ | Custom text shown above the code (up to 1000 chars, supports `{app}`) |
| `footer` | string | ❌ | Custom text shown below the code (up to 500 chars, supports `{app}`) |

**Responses:** `200 { "success": true, "message": "OTP sent" }` · `400` invalid input · `401` Gmail rejected credentials · `429` rate-limited or locked · `500` email delivery failed.

#### `POST /otp/verify`

Checks the 6-digit code entered by the user. Each code works **once** and expires after **5 minutes**.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `email` | string | ✅ | Same recipient email used in `/otp/send` |
| `smtp_user` | string | ✅ | Same Gmail address used in `/otp/send` |
| `code` | string | ✅ | The 6-digit code |

**Responses:** `200 { "verified": true }` · `400 { "verified": false, "error": "Invalid OTP", "attempts_left": 3 }` (or `"OTP expired"` / `"No OTP found"`) · `429` too many failed attempts.

#### `GET /health`

Health check endpoint. Returns `200 { "status": "ok" }`.

### Important Rules & Limits for Users

- **Call from your backend only** — never expose `SMTP_USER` or `SMTP_PASS` in frontend/browser JavaScript.
- **Create a real session after `verified: true`** — issue an `HttpOnly`, `Secure` cookie or signed session token in your backend.
- **Rate-limit your own login route per visitor IP** — the OTP server sees your backend's IP, not your end users' IPs.
- **Gmail limit:** ~500 emails/day per Gmail account, sent from your Gmail address.

---

# About This Project

An overview of the architecture, features, security design, testing, and deployment implemented in this repository.

### How It Works

```text
Developer's Backend               Free OTP Service                    Gmail SMTP
        │                                 │                               │
        ├── POST /otp/send ──────────────►│── sends HTML + text email ───►│──► User's inbox
        │   (email, smtp creds, wording)  │                               │
        │                                 │   stores HMAC-hashed OTP      │
        │                                 │   (Upstash Redis, 5 min TTL)  │
        │                                 │                               │
        ├── POST /otp/verify ────────────►│                               │
        │   (email, smtp_user, code)      │                               │
        │◄── { verified: true } ──────────┤   deletes code (single-use)   │
```

### Everything Built in This Project

1. **Stateless, Multi-Tenant OTP Microservice** ([src/app.js](src/app.js), [server.js](server.js))
   - One deployed server serves unlimited independent apps without API keys or stored secrets.
   - Callers pass their own Gmail SMTP credentials per request; Nodemailer transports are created on demand and closed immediately after sending (`transporter.close()`).
   - OTPs are scoped by `smtp_user + recipient email` so different apps never collide.

2. **Customizable Email Template Engine** ([src/email-template.js](src/email-template.js), [otp.config.json](otp.config.json))
   - Default wording is loaded from `otp.config.json` and can be overridden per request via `app_name`, `subject`, `message`, and `footer`.
   - Replaces `{app}` placeholders, enforces field length limits, strips header newlines from subjects, and HTML-escapes all user-supplied text to prevent HTML/email injection.
   - Always renders both plain-text and styled HTML versions with the 6-digit code box guaranteed.

3. **Hosted Live Setup & Code-Generator UI** ([public/index.html](public/index.html), [public/setup.js](public/setup.js), [public/styles.css](public/styles.css))
   - Served directly at `/` from the same Express server (light and dark mode).
   - Provides live email preview (`POST /api/preview` rendered inside a sandboxed `<iframe>`), auto-detected service URL, copyable `.env` block with password masking, and live-updated integration snippets for **Node.js**, **Python**, **cURL**, and **PowerShell**.
   - Credentials entered in the UI stay strictly client-side in the browser and are never transmitted to or saved on the server.

4. **Security Hardening**
   - **Cryptographic OTPs & HMAC storage:** Codes are generated with `crypto.randomInt(100000, 1000000)` and stored only as HMAC-SHA256 digests (`OTP_SECRET` in serverless production, random per-process key locally) verified with `crypto.timingSafeEqual`.
   - **Expiry & single-use:** Codes expire after 5 minutes (Redis `PX` TTL in production; periodic sweep locally) and are deleted immediately on successful verification.
   - **Brute-force & lockout protection:** 5 wrong guesses invalidate the active code; 15 wrong guesses within 24 hours lock that email across resends and return HTTP `429` with `Retry-After`.
   - **Rate limiting:** 5 OTP sends per recipient per 15 minutes (backed by the shared store) + 100 requests per IP per 15 minutes (`trust proxy = 1`).
   - **Strict input validation & headers:** Rejects header-injection characters in email addresses, enforces 16-letter App Password format, enforces JSON on `/api/*` writes (`415`), disables `x-powered-by`, and sets `Content-Security-Policy` (`frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `Cache-Control: no-store`.

5. **Serverless Deployment & Shared Store** ([api/index.js](api/index.js), [vercel.json](vercel.json), [src/store.js](src/store.js))
   - Deployed on **Vercel** (free Hobby tier, instant wake-up, open outbound SMTP port `587` STARTTLS) with **Upstash Redis** (free tier REST API via native `fetch`) storing OTPs, attempt counts, lockouts, and per-recipient send limits across serverless instances.
   - Falls back automatically to an in-memory store for zero-config local development and tests.

6. **Automated Test Suite** ([test/app.test.js](test/app.test.js), [test/store.test.js](test/store.test.js), [test/email-template.test.js](test/email-template.test.js))
   - Uses Node's built-in `node:test` runner with injected mock SMTP transport, mock Upstash REST server, and fake clock (25 tests, no external test framework or live network calls needed).
   - Covers OTP send/verify lifecycle, single-use, scoping, resend replacement, expiry, attempt limits, cross-resend lockout, rate limiting, custom templates, HTML escaping, SMTP auth errors, Upstash Redis commands/TTLs, multi-instance serverless sharing, hosted UI serving, CSP headers, and `/api/preview`.

### Project Structure

```text
.
├── api/
│   └── index.js               # Vercel serverless entrypoint exporting the Express app
├── server.js                  # Local / container entry point: loads .env & otp.config.json
├── src/
│   ├── app.js                 # Express app: /otp/send, /otp/verify, /health, /api/*, static UI
│   ├── store.js               # Persistence layer: Upstash Redis REST + local in-memory store
│   └── email-template.js      # Template loading, validation, HTML escaping & email rendering
├── public/
│   ├── index.html             # Hosted developer setup & code-generator UI
│   ├── setup.js               # Live preview, .env generator & 4-language snippet generator
│   └── styles.css             # Responsive light/dark styles
├── test/
│   ├── app.test.js            # API, security, lockout, rate-limit, serverless & UI tests
│   ├── store.test.js          # Upstash Redis REST & store factory tests
│   └── email-template.test.js # Template validation & HTML rendering tests
├── otp.config.json            # Default email subject/message/footer wording
├── vercel.json                # Vercel routing, function config & CSP headers
├── Dockerfile                 # Optional lightweight container image (node:22-alpine)
├── .env.example               # Example environment configuration
└── package.json               # Dependencies & npm scripts
```

### Tech Stack

- **Runtime:** Node.js >= 20.12 (ESM, native `crypto`, `fetch`, `process.loadEnvFile()`, `node:test`)
- **Framework:** Express 5
- **Email:** Nodemailer 10 (Gmail SMTP port `587` STARTTLS)
- **Storage:** Upstash Redis REST API (serverless) / in-memory `Map` (local)
- **Rate Limiting:** Shared store per-recipient limiter + `express-rate-limit` 8 per-IP limiter

### Self-Hosting & Local Development

```bash
git clone https://github.com/notavishek/OTP-service.git
cd OTP-service
npm install
npm test     # run the test suite (25 tests)
npm start    # starts API + hosted UI at http://localhost:3000
```

> On Windows PowerShell, use `npm.cmd` if script execution is restricted.  
> For serverless deployments (Vercel), set `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, and `OTP_SECRET` in Environment Variables.

## License

[MIT](LICENSE)
