import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import nodemailer from 'nodemailer';
import rateLimit from 'express-rate-limit';
import { APP_NAME_RE, DEFAULT_TEMPLATE, renderEmail, validateTemplate } from './email-template.js';

export const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const MAX_ATTEMPTS = 5; // wrong guesses allowed per code
// Wrong guesses allowed per email (per smtp_user) across ALL its codes. Without
// this, requesting fresh codes would allow ~2,400 guesses a day.
export const DEFAULT_LOCKOUT = { windowMs: 24 * 60 * 60 * 1000, maxFailures: 15 };
const LOCKOUT_ERROR = 'Too many failed attempts for this email. Try again later.';
const SWEEP_INTERVAL_MS = 10 * 60 * 1000;
const SAMPLE_CODE = '482917';
const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

// Deliberately conservative: rejects whitespace, quotes, angle brackets and
// separators so the address can never inject extra headers or recipients.
const EMAIL_RE = /^[^\s@<>"'(),;:\\]+@[^\s@<>"'(),;:\\]+\.[^\s@<>"'(),;:\\]+$/;
const CODE_RE = /^\d{6}$/;
const APP_PASSWORD_RE = /^[a-zA-Z]{16}$/;

const isSmtpAuthError = (err) =>
  /535|Username and Password not accepted|BadCredentials/i.test(err?.message ?? '');

function friendlySmtpError(err) {
  const msg = err?.message ?? '';
  if (isSmtpAuthError(err)) {
    return 'Gmail rejected the login. Check your Gmail address and make sure you used a 16-letter App Password, not your normal Gmail password.';
  }
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|ECONNRESET/i.test(msg)) {
    return "Couldn't reach Gmail. Check your internet connection and try again.";
  }
  return `Sending failed: ${msg}`;
}

function parseSendTarget(body, baseTemplate) {
  const email = typeof body.email === 'string' ? body.email.trim() : '';
  const smtpUser = typeof body.smtp_user === 'string' ? body.smtp_user.trim() : '';
  const smtpPass = typeof body.smtp_pass === 'string' ? body.smtp_pass.replace(/\s+/g, '') : '';
  const appName = body.app_name === undefined ? undefined : body.app_name;

  if (!email || email.length > 254 || !EMAIL_RE.test(email)) {
    return { error: 'A valid recipient email is required' };
  }
  if (!smtpUser || smtpUser.length > 254 || !EMAIL_RE.test(smtpUser)) {
    return { error: 'A valid smtp_user (your Gmail address) is required' };
  }
  if (!smtpPass) {
    return { error: 'smtp_pass (your Gmail App Password) is required' };
  }
  if (!APP_PASSWORD_RE.test(smtpPass)) {
    return {
      error:
        "smtp_pass must be a 16-letter Gmail App Password (spaces are fine). Your normal Gmail password won't work.",
    };
  }
  if (appName !== undefined) {
    if (typeof appName !== 'string' || !APP_NAME_RE.test(appName)) {
      return {
        error: 'app_name must be 1-50 characters: letters, digits, spaces, "_", "." or "-"',
      };
    }
  }

  const resolvedAppName = appName || 'OTP Service';
  const mergedTemplate = {
    ...baseTemplate,
    appName: resolvedAppName,
    ...(body.subject !== undefined ? { subject: body.subject } : {}),
    ...(body.message !== undefined ? { message: body.message } : {}),
    ...(body.footer !== undefined ? { footer: body.footer } : {}),
  };
  const checked = validateTemplate(mergedTemplate);
  if (checked.errors) {
    const [field, msg] = Object.entries(checked.errors)[0];
    return { error: `${field}: ${msg}`, errors: checked.errors };
  }

  // Key OTPs by smtp_user + recipient so different apps don't collide.
  const key = `${smtpUser.toLowerCase()}:${email.toLowerCase()}`;
  return {
    email,
    smtpUser,
    smtpPass,
    appName: checked.template.appName,
    emailTemplate: checked.template,
    key,
  };
}

function parseTestEmailBody(body) {
  const smtpUser = typeof body?.smtpUser === 'string' ? body.smtpUser.trim() : '';
  const smtpPass = typeof body?.smtpPass === 'string' ? body.smtpPass.replace(/\s+/g, '') : '';

  const errors = {};
  if (!smtpUser || smtpUser.length > 254 || !EMAIL_RE.test(smtpUser)) {
    errors.smtpUser = 'Enter your full Gmail address.';
  }
  if (!smtpPass) {
    errors.smtpPass = 'Enter your Gmail App Password.';
  } else if (!APP_PASSWORD_RE.test(smtpPass)) {
    errors.smtpPass =
      "An App Password is exactly 16 letters (spaces are fine). Your normal Gmail password won't work.";
  }
  const result = validateTemplate(body?.template ?? {});
  if (result.errors) Object.assign(errors, result.errors);
  return Object.keys(errors).length
    ? { errors }
    : { smtpUser, smtpPass, template: result.template };
}

/**
 * Builds the Express app. This is a shared, stateless OTP service:
 * - Serves the developer setup/code-generator UI at `/`
 * - Accepts callers' own Gmail credentials (and optional email wording) per request
 *
 * @param {object} [options]
 * @param {typeof DEFAULT_TEMPLATE} [options.template] Default email wording.
 * @param {() => number} [options.now] Clock, defaults to Date.now.
 * @param {{ windowMs: number, limit: number }} [options.sendLimit]
 * @param {{ windowMs: number, limit: number }} [options.testEmailLimit]
 * @param {{ windowMs: number, maxFailures: number }} [options.lockout]
 * @param {(opts: object) => object} [options.createTransport] For testing.
 * @param {number | boolean} [options.trustProxy] Reverse proxy hops (default 1 for Render).
 */
export function createApp({
  template = DEFAULT_TEMPLATE,
  now = Date.now,
  sendLimit = { windowMs: 15 * 60 * 1000, limit: 5 },
  testEmailLimit = { windowMs: 15 * 60 * 1000, limit: 5 },
  lockout = DEFAULT_LOCKOUT,
  createTransport = nodemailer.createTransport,
  trustProxy = 1,
} = {}) {
  // Per-process secret: stored hashes are useless without it, so a 6-digit
  // code can't be recovered from a memory dump by brute-forcing SHA-256.
  const otpSecret = crypto.randomBytes(32);
  const hashOtp = (key, code) =>
    crypto.createHmac('sha256', otpSecret).update(`${key}:${code}`).digest();

  /** @type {Map<string, { hash: Buffer, expiresAt: number, attempts: number }>} */
  const otpStore = new Map();
  /** @type {Map<string, { count: number, resetAt: number }>} */
  const failures = new Map();

  setInterval(() => {
    const t = now();
    for (const [key, record] of otpStore) {
      if (t > record.expiresAt) otpStore.delete(key);
    }
    for (const [key, record] of failures) {
      if (t >= record.resetAt) failures.delete(key);
    }
  }, SWEEP_INTERVAL_MS).unref();

  /** Returns the time the lockout ends, or 0 if the key isn't locked. */
  const lockedUntil = (key) => {
    const record = failures.get(key);
    if (!record) return 0;
    if (now() >= record.resetAt) {
      failures.delete(key);
      return 0;
    }
    return record.count >= lockout.maxFailures ? record.resetAt : 0;
  };

  /** Counts a wrong guess; returns true if this guess triggered the lockout. */
  const recordFailure = (key) => {
    let record = failures.get(key);
    if (!record || now() >= record.resetAt) {
      record = { count: 0, resetAt: now() + lockout.windowMs };
      failures.set(key, record);
    }
    record.count += 1;
    return record.count >= lockout.maxFailures;
  };

  const sendLocked = (res, until, body) => {
    res.set('Retry-After', String(Math.max(1, Math.ceil((until - now()) / 1000))));
    return res.status(429).json(body);
  };

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy);
  app.use(express.json({ limit: '10kb' }));

  // Baseline security headers on every response.
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    next();
  });

  // Security headers for the hosted UI pages and UI API routes.
  const uiHeaders = (req, res, next) => {
    res.set({
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
        "frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    });
    next();
  };

  const noStore = (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  };

  const requireJsonPost = (req, res, next) => {
    if (req.method === 'POST' && !req.is('application/json')) {
      return res.status(415).json({ error: 'Content-Type must be application/json' });
    }
    next();
  };

  const validateTarget = (req, res, next) => {
    const target = parseSendTarget(req.body ?? {}, template);
    if (target.error) {
      return res.status(400).json(
        target.errors ? { error: target.error, errors: target.errors } : { error: target.error },
      );
    }
    req.target = target;
    next();
  };

  const validateTestEmail = (req, res, next) => {
    const parsed = parseTestEmailBody(req.body ?? {});
    if (parsed.errors) return res.status(400).json({ errors: parsed.errors });
    req.testForm = parsed;
    next();
  };

  // Callers are backend servers, so many end users share one IP. Limit per
  // recipient instead: this stops inbox flooding and attempt-reset abuse.
  const sendLimiter = rateLimit({
    windowMs: sendLimit.windowMs,
    limit: sendLimit.limit,
    keyGenerator: (req) => req.target.key,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many OTP requests for this email. Try again later.' },
    validate: { xForwardedForHeader: false, trustProxy: false, ip: false },
  });

  // Limit test emails per sender Gmail so the hosted UI can't be spammed.
  const testEmailLimiter = rateLimit({
    windowMs: testEmailLimit.windowMs,
    limit: testEmailLimit.limit,
    keyGenerator: (req) => req.testForm.smtpUser.toLowerCase(),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many test emails for this Gmail address. Try again later.' },
    validate: { xForwardedForHeader: false, trustProxy: false, ip: false },
  });

  // Global rate limiter per IP — protects against brute-force credential scanning.
  const globalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 100,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many requests from this IP. Try again later.' },
  });

  app.use('/otp', noStore, globalLimiter);
  app.use('/api', noStore, uiHeaders, requireJsonPost);

  app.get('/health', (req, res) => res.json({ status: 'ok' }));

  // ---------- Hosted UI helper endpoints ----------
  app.get('/api/state', (req, res) => {
    res.json({ template });
  });

  app.post('/api/preview', (req, res) => {
    const result = validateTemplate(req.body?.template ?? {});
    if (result.errors) return res.status(400).json({ errors: result.errors });
    res.json(renderEmail(result.template, { code: SAMPLE_CODE }));
  });

  // Sends a sample email ONLY to the caller's own Gmail address (never a 3rd party).
  app.post('/api/test-email', globalLimiter, validateTestEmail, testEmailLimiter, async (req, res) => {
    const { smtpUser, smtpPass, template: customTemplate } = req.testForm;
    const transporter = createTransport({
      service: 'gmail',
      auth: { user: smtpUser, pass: smtpPass },
    });
    try {
      await transporter.sendMail({
        from: { name: customTemplate.appName, address: smtpUser },
        to: smtpUser,
        ...renderEmail(customTemplate, { code: SAMPLE_CODE }),
      });
      res.json({ ok: true, sentTo: smtpUser });
    } catch (err) {
      const status = isSmtpAuthError(err) ? 401 : 502;
      res.status(status).json({ error: friendlySmtpError(err) });
    } finally {
      transporter.close?.();
    }
  });

  // ---------- OTP API endpoints ----------
  const rejectIfLocked = (req, res, next) => {
    const until = lockedUntil(req.target.key);
    if (!until) return next();
    const body =
      req.path === '/otp/verify'
        ? { verified: false, error: LOCKOUT_ERROR }
        : { error: LOCKOUT_ERROR };
    return sendLocked(res, until, body);
  };

  app.post('/otp/send', validateTarget, rejectIfLocked, sendLimiter, async (req, res) => {
    const { email, smtpUser, smtpPass, appName, emailTemplate, key } = req.target;
    const otp = crypto.randomInt(100000, 1000000).toString(); // 100000-999999
    const emailContent = renderEmail(emailTemplate, { code: otp, appName });

    const transporter = createTransport({
      service: 'gmail',
      auth: { user: smtpUser, pass: smtpPass },
    });

    try {
      await transporter.sendMail({
        from: { name: appName, address: smtpUser },
        to: email,
        ...emailContent,
      });

      otpStore.set(key, {
        hash: hashOtp(key, otp),
        expiresAt: now() + OTP_TTL_MS,
        attempts: 0,
      });

      res.json({ success: true, message: 'OTP sent' });
    } catch (err) {
      if (isSmtpAuthError(err)) {
        return res.status(401).json({
          error:
            'SMTP authentication failed – check smtp_user and smtp_pass. Make sure you use a Gmail App Password, not your normal password.',
        });
      }
      console.error(`Failed to send OTP email for ${appName}: ${err.message}`);
      res.status(500).json({ error: 'Failed to send email' });
    } finally {
      transporter.close?.();
    }
  });

  app.post('/otp/verify', (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const smtpUser = typeof req.body?.smtp_user === 'string' ? req.body.smtp_user.trim() : '';
    const rawCode = req.body?.code;
    const code =
      typeof rawCode === 'string' || typeof rawCode === 'number' ? String(rawCode).trim() : '';

    if (!email || !EMAIL_RE.test(email)) {
      return res.status(400).json({ verified: false, error: 'A valid email is required' });
    }
    if (!smtpUser || !EMAIL_RE.test(smtpUser)) {
      return res.status(400).json({ verified: false, error: 'smtp_user is required' });
    }
    if (!CODE_RE.test(code)) {
      return res.status(400).json({ verified: false, error: 'code must be a 6-digit number' });
    }

    const key = `${smtpUser.toLowerCase()}:${email.toLowerCase()}`;

    const until = lockedUntil(key);
    if (until) {
      return sendLocked(res, until, { verified: false, error: LOCKOUT_ERROR });
    }

    const record = otpStore.get(key);
    if (!record) {
      return res.status(400).json({ verified: false, error: 'No OTP found' });
    }
    if (now() > record.expiresAt) {
      otpStore.delete(key);
      return res.status(400).json({ verified: false, error: 'OTP expired' });
    }

    if (!crypto.timingSafeEqual(hashOtp(key, code), record.hash)) {
      record.attempts += 1;
      if (recordFailure(key)) {
        otpStore.delete(key);
        return sendLocked(res, lockedUntil(key), { verified: false, error: LOCKOUT_ERROR });
      }
      if (record.attempts >= MAX_ATTEMPTS) {
        otpStore.delete(key);
        return res
          .status(429)
          .json({ verified: false, error: 'Too many failed attempts. Request a new code.' });
      }
      return res.status(400).json({
        verified: false,
        error: 'Invalid OTP',
        attempts_left: MAX_ATTEMPTS - record.attempts,
      });
    }

    otpStore.delete(key); // single use
    failures.delete(key);
    res.json({ verified: true });
  });

  // Hosted developer UI (/, /styles.css, /setup.js)
  app.use(uiHeaders, express.static(PUBLIC_DIR));

  app.use((req, res) => res.status(404).json({ error: 'Not found' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid JSON body' });
    }
    if (err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request body too large' });
    }
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
