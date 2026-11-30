import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import nodemailer from 'nodemailer';
import { loadTemplate, renderEmail, validateTemplate } from '../src/email-template.js';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const GMAIL_RE = /^[^\s@<>"'(),;:\\]+@[^\s@<>"'(),;:\\]+\.[^\s@<>"'(),;:\\]+$/;
const APP_PASSWORD_RE = /^[a-zA-Z]{16}$/;
const SAMPLE_CODE = '482917';

// Turns nodemailer/Gmail errors into something a person can act on.
function friendlySmtpError(err) {
  const msg = err?.message ?? '';
  if (/535|Username and Password not accepted|BadCredentials/i.test(msg)) {
    return 'Gmail rejected the login. Check the Gmail address, and make sure you used an App Password (16 letters), not your normal Gmail password.';
  }
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|ECONNRESET/i.test(msg)) {
    return "Couldn't reach Gmail. Check your internet connection and try again.";
  }
  return `Sending failed: ${msg}`;
}

/**
 * Local-only setup/getting-started tool. Provides preview and test-email.
 * No secrets are saved on the server — the user's creds stay in the browser.
 */
export function createSetupApp({ rootDir, port, createTransport = nodemailer.createTransport }) {
  const configPath = path.join(rootDir, 'otp.config.json');
  const allowedHosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);

  const app = express();
  app.disable('x-powered-by');

  // Only answer requests addressed to this machine (blocks DNS-rebinding
  // tricks), and only accept JSON writes from this page (blocks other sites).
  app.use((req, res, next) => {
    if (!allowedHosts.has(req.get('host'))) return res.status(403).send('Forbidden');
    const origin = req.get('origin');
    if (req.method !== 'GET' && origin && !allowedHosts.has(origin.replace(/^https?:\/\//, ''))) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (req.method === 'POST' && !req.is('application/json')) {
      return res.status(415).json({ error: 'Content-Type must be application/json' });
    }
    res.set({
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
        "frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
    });
    next();
  });
  app.use(express.json({ limit: '20kb' }));

  // Returns the default email template (from otp.config.json).
  app.get('/api/state', async (req, res) => {
    let template;
    let templateError = null;
    try {
      template = await loadTemplate(configPath);
    } catch (err) {
      template = validateTemplate({}).template;
      templateError = err.message;
    }
    res.json({ template, templateError });
  });

  app.post('/api/preview', (req, res) => {
    const result = validateTemplate(req.body?.template ?? {});
    if (result.errors) return res.status(400).json({ errors: result.errors });
    res.json(renderEmail(result.template, { code: SAMPLE_CODE }));
  });

  // Sends a test email using the user's Gmail credentials (passed in the body).
  app.post('/api/test-email', async (req, res) => {
    const smtpUser = typeof req.body?.smtpUser === 'string' ? req.body.smtpUser.trim() : '';
    const typedPass = typeof req.body?.smtpPass === 'string' ? req.body.smtpPass.replace(/\s+/g, '') : '';

    const errors = {};
    if (!GMAIL_RE.test(smtpUser)) errors.smtpUser = 'Enter your full Gmail address.';
    if (!typedPass) {
      errors.smtpPass = 'Enter your Gmail App Password.';
    } else if (!APP_PASSWORD_RE.test(typedPass)) {
      errors.smtpPass = 'An App Password is exactly 16 letters (spaces are fine). Your normal Gmail password won\'t work.';
    }
    const result = validateTemplate(req.body?.template ?? {});
    if (result.errors) Object.assign(errors, result.errors);
    if (Object.keys(errors).length) return res.status(400).json({ errors });

    const transporter = createTransport({
      service: 'gmail',
      auth: { user: smtpUser, pass: typedPass },
    });
    try {
      await transporter.sendMail({
        from: { name: result.template.appName, address: smtpUser },
        to: smtpUser,
        ...renderEmail(result.template, { code: SAMPLE_CODE }),
      });
      res.json({ ok: true, sentTo: smtpUser });
    } catch (err) {
      res.status(502).json({ error: friendlySmtpError(err) });
    } finally {
      transporter.close?.();
    }
  });

  app.use(express.static(PUBLIC_DIR));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
    console.error(err);
    res.status(500).json({ error: err.message || 'Something went wrong' });
  });

  return app;
}
