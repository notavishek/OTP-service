import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp, MAX_ATTEMPTS, OTP_TTL_MS } from '../src/app.js';

// Fake SMTP credentials for testing
const SMTP_USER = 'sender@gmail.com';
const SMTP_PASS = 'abcdefghijklmnop'; // 16-letter app password

async function startServer(t, overrides = {}) {
  const sent = [];
  const transports = [];
  let clock = Date.now();
  const app = createApp({
    now: () => clock,
    createTransport: (options) => {
      transports.push(options);
      return {
        sendMail: async (message) => {
          if (overrides.failSend) throw new Error(overrides.failSend);
          sent.push(message);
        },
        close() {},
      };
    },
    ...overrides,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  const call = async (path, body, { raw } = {}) => {
    const isGet = body === undefined && raw === undefined;
    const headers = { 'content-type': 'application/json' };
    const res = await fetch(base + path, {
      method: isGet ? 'GET' : 'POST',
      headers,
      body: isGet ? undefined : (raw ?? JSON.stringify(body)),
    });
    return { status: res.status, body: await res.json() };
  };

  const sendBody = (email, extra = {}) => ({
    email,
    smtp_user: SMTP_USER,
    smtp_pass: SMTP_PASS,
    ...extra,
  });

  const verifyBody = (email, code) => ({
    email,
    smtp_user: SMTP_USER,
    code,
  });

  const lastCode = () => sent.at(-1).text.match(/\b(\d{6})\b/)[1];
  return { base, sent, transports, call, lastCode, sendBody, verifyBody, advance: (ms) => (clock += ms) };
}

test('health check is public', async (t) => {
  const { call } = await startServer(t);
  const res = await call('/health');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { status: 'ok' });
});

test('validates required fields for /otp/send', async (t) => {
  const { call, sent } = await startServer(t);
  // Missing email
  assert.equal((await call('/otp/send', { smtp_user: SMTP_USER, smtp_pass: SMTP_PASS })).status, 400);
  // Missing smtp_user
  assert.equal((await call('/otp/send', { email: 'u@example.com', smtp_pass: SMTP_PASS })).status, 400);
  // Missing smtp_pass
  assert.equal((await call('/otp/send', { email: 'u@example.com', smtp_user: SMTP_USER })).status, 400);
  // Invalid email
  for (const email of ['', 'not-an-email', 'a@b.com\r\nBcc: x@y.com']) {
    assert.equal((await call('/otp/send', { email, smtp_user: SMTP_USER, smtp_pass: SMTP_PASS })).status, 400);
  }
  // Invalid app_name
  for (const app_name of ['<script>', 'a'.repeat(51), 42]) {
    assert.equal((await call('/otp/send', { email: 'u@example.com', smtp_user: SMTP_USER, smtp_pass: SMTP_PASS, app_name })).status, 400);
  }
  // Bad JSON
  const badJson = await call('/otp/send', undefined, { raw: '{"email":' });
  assert.equal(badJson.status, 400);
  assert.equal(badJson.body.error, 'Invalid JSON body');
  // Bad smtp_pass (not 16 letters)
  assert.equal((await call('/otp/send', { email: 'u@example.com', smtp_user: SMTP_USER, smtp_pass: 'short' })).status, 400);
  assert.equal(sent.length, 0);
});

test('validates required fields for /otp/verify', async (t) => {
  const { call } = await startServer(t);
  // Missing fields
  assert.equal((await call('/otp/verify', { email: 'u@example.com', smtp_user: SMTP_USER })).status, 400);
  assert.equal((await call('/otp/verify', { email: 'u@example.com', code: '123456' })).status, 400);
  assert.equal((await call('/otp/verify', { smtp_user: SMTP_USER, code: '123456' })).status, 400);
  // Bad code format
  for (const code of ['12345', 'abcdef', '1234567']) {
    const res = await call('/otp/verify', { email: 'u@example.com', smtp_user: SMTP_USER, code });
    assert.equal(res.status, 400);
  }
});

test('sends a 6-digit OTP and verifies it once', async (t) => {
  const { call, sent, lastCode, sendBody, verifyBody } = await startServer(t);
  const send = await call('/otp/send', sendBody('User@Example.com', { app_name: 'PortfolioSite' }));
  assert.equal(send.status, 200);
  assert.deepEqual(send.body, { success: true, message: 'OTP sent' });

  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'User@Example.com');
  assert.deepEqual(sent[0].from, { name: 'PortfolioSite', address: SMTP_USER });
  assert.match(sent[0].subject, /PortfolioSite/);
  assert.match(lastCode(), /^[1-9]\d{5}$/);

  // Email matching is case-insensitive; numeric codes are accepted.
  const verify = await call('/otp/verify', verifyBody('user@example.com', Number(lastCode())));
  assert.equal(verify.status, 200);
  assert.deepEqual(verify.body, { verified: true });

  // Can't reuse the code
  const reuse = await call('/otp/verify', verifyBody('user@example.com', lastCode()));
  assert.equal(reuse.status, 400);
  assert.equal(reuse.body.error, 'No OTP found');
});

test('OTPs are scoped to smtp_user', async (t) => {
  const { call, sent, lastCode } = await startServer(t);
  // Send with SMTP_USER
  await call('/otp/send', { email: 'u@example.com', smtp_user: SMTP_USER, smtp_pass: SMTP_PASS });
  const code = lastCode();
  // Verify with a different smtp_user → not found
  const other = await call('/otp/verify', { email: 'u@example.com', smtp_user: 'other@gmail.com', code });
  assert.equal(other.body.error, 'No OTP found');
  // Verify with the correct smtp_user → success
  const own = await call('/otp/verify', { email: 'u@example.com', smtp_user: SMTP_USER, code });
  assert.equal(own.body.verified, true);
});

test('resending replaces the previous code', async (t) => {
  const { call, sent, lastCode, sendBody, verifyBody } = await startServer(t);
  await call('/otp/send', sendBody('u@example.com'));
  const first = lastCode();
  await call('/otp/send', sendBody('u@example.com'));
  const second = lastCode();
  assert.equal(sent.length, 2);
  if (first !== second) {
    const old = await call('/otp/verify', verifyBody('u@example.com', first));
    assert.equal(old.body.error, 'Invalid OTP');
  }
  const res = await call('/otp/verify', verifyBody('u@example.com', second));
  assert.equal(res.body.verified, true);
});

test('expired OTPs are rejected', async (t) => {
  const { call, lastCode, sendBody, verifyBody, advance } = await startServer(t);
  await call('/otp/send', sendBody('u@example.com'));
  advance(OTP_TTL_MS + 1);
  const res = await call('/otp/verify', verifyBody('u@example.com', lastCode()));
  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'OTP expired');
});

test(`OTP is invalidated after ${MAX_ATTEMPTS} wrong attempts`, async (t) => {
  const { call, lastCode, sendBody, verifyBody } = await startServer(t);
  await call('/otp/send', sendBody('u@example.com'));
  const correct = lastCode();
  const wrong = correct === '100000' ? '100001' : '100000';

  for (let i = 1; i < MAX_ATTEMPTS; i++) {
    const res = await call('/otp/verify', verifyBody('u@example.com', wrong));
    assert.equal(res.status, 400);
    assert.equal(res.body.attempts_left, MAX_ATTEMPTS - i);
  }
  const locked = await call('/otp/verify', verifyBody('u@example.com', wrong));
  assert.equal(locked.status, 429);

  const after = await call('/otp/verify', verifyBody('u@example.com', correct));
  assert.equal(after.body.verified, false);
  assert.equal(after.body.error, 'No OTP found');
});

test('mail failure returns 500 and stores nothing', async (t) => {
  let attemptedCode = '';
  const { call, sendBody, verifyBody } = await startServer(t, {
    failSend: 'SMTP down',
    createTransport: () => ({
      sendMail: async (message) => {
        attemptedCode = message.text.match(/\b(\d{6})\b/)[1];
        throw new Error('SMTP down');
      },
      close() {},
    }),
  });
  const originalError = console.error;
  console.error = () => {};
  t.after(() => (console.error = originalError));

  const send = await call('/otp/send', sendBody('u@example.com'));
  assert.equal(send.status, 500);
  const verify = await call('/otp/verify', verifyBody('u@example.com', attemptedCode));
  assert.equal(verify.body.error, 'No OTP found');
});

test('SMTP auth failure returns 401', async (t) => {
  const { call } = await startServer(t, {
    createTransport: () => ({
      sendMail: async () => { throw new Error('535-5.7.8 Username and Password not accepted'); },
      close() {},
    }),
  });
  const res = await call('/otp/send', {
    email: 'u@example.com',
    smtp_user: 'bad@gmail.com',
    smtp_pass: 'abcdefghijklmnop',
  });
  assert.equal(res.status, 401);
  assert.match(res.body.error, /SMTP authentication failed/);
});

test('send requests are rate limited per recipient', async (t) => {
  const { call, sent, sendBody } = await startServer(t, { sendLimit: { windowMs: 60_000, limit: 2 } });
  assert.equal((await call('/otp/send', sendBody('a@example.com'))).status, 200);
  assert.equal((await call('/otp/send', sendBody('A@example.com'))).status, 200);
  const limited = await call('/otp/send', sendBody('a@example.com'));
  assert.equal(limited.status, 429);
  assert.match(limited.body.error, /Too many OTP requests/);

  // Other recipients are unaffected.
  assert.equal((await call('/otp/send', sendBody('b@example.com'))).status, 200);
  assert.equal(sent.length, 3);
});

test('unknown routes return JSON 404', async (t) => {
  const { call } = await startServer(t);
  const res = await call('/nope');
  assert.equal(res.status, 404);
  assert.deepEqual(res.body, { error: 'Not found' });
});

test('uses the configured email template, with app_name overriding {app}', async (t) => {
  const template = {
    appName: 'Acme',
    subject: 'Login code for {app}',
    message: 'Hello from {app} <team>!',
    footer: 'Bye',
  };
  const { call, sent, lastCode, sendBody, verifyBody } = await startServer(t, { template });

  await call('/otp/send', sendBody('u@example.com'));
  assert.equal(sent[0].subject, 'Login code for OTP Service'); // default app_name
  assert.deepEqual(sent[0].from, { name: 'OTP Service', address: SMTP_USER });

  await call('/otp/send', sendBody('u@example.com', { app_name: 'Shop' }));
  assert.equal(sent[1].subject, 'Login code for Shop');
  assert.equal(sent[1].from.name, 'Shop');

  // Verify works with same smtp_user
  await call('/otp/send', sendBody('v@example.com'));
  assert.equal((await call('/otp/verify', verifyBody('v@example.com', lastCode()))).body.verified, true);
});

test('locks an email after too many wrong codes across resends', async (t) => {
  const { call, sent, lastCode, sendBody, verifyBody, advance } = await startServer(t, {
    lockout: { windowMs: 60_000, maxFailures: 7 },
    sendLimit: { windowMs: 60_000, limit: 100 },
  });
  const email = 'victim@example.com';
  const wrongFor = (code) => (code === '100000' ? '100001' : '100000');

  // Code 1: 5 wrong guesses burns the code (per-code limit).
  await call('/otp/send', sendBody(email));
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    await call('/otp/verify', verifyBody(email, wrongFor(lastCode())));
  }
  // Code 2: the 7th wrong guess overall triggers the lockout.
  await call('/otp/send', sendBody(email));
  const correct = lastCode();
  assert.equal((await call('/otp/verify', verifyBody(email, wrongFor(correct)))).status, 400);
  const locked = await call('/otp/verify', verifyBody(email, wrongFor(correct)));
  assert.equal(locked.status, 429);
  assert.match(locked.body.error, /Too many failed attempts for this email/);

  // While locked: even the correct code is refused and no email is sent.
  assert.equal((await call('/otp/verify', verifyBody(email, correct))).status, 429);
  const sentBefore = sent.length;
  assert.equal((await call('/otp/send', sendBody(email))).status, 429);
  assert.equal(sent.length, sentBefore);

  // Other emails are unaffected.
  assert.equal((await call('/otp/send', sendBody('other@example.com'))).status, 200);

  // After the window ends, the email works again.
  advance(60_001);
  assert.equal((await call('/otp/send', sendBody(email))).status, 200);
  assert.equal((await call('/otp/verify', verifyBody(email, lastCode()))).body.verified, true);
});

test('a successful verify resets the failure count', async (t) => {
  const { call, lastCode, sendBody, verifyBody } = await startServer(t, {
    lockout: { windowMs: 60_000, maxFailures: 3 },
  });
  const email = 'u@example.com';
  const wrongFor = (code) => (code === '100000' ? '100001' : '100000');

  await call('/otp/send', sendBody(email));
  await call('/otp/verify', verifyBody(email, wrongFor(lastCode())));
  await call('/otp/verify', verifyBody(email, wrongFor(lastCode())));
  assert.equal((await call('/otp/verify', verifyBody(email, lastCode()))).body.verified, true);

  await call('/otp/send', sendBody(email));
  await call('/otp/verify', verifyBody(email, wrongFor(lastCode())));
  const res = await call('/otp/verify', verifyBody(email, wrongFor(lastCode())));
  assert.equal(res.status, 400, 'count restarted after success, so not locked yet');
});

test('accepts per-request custom subject, message and footer in /otp/send', async (t) => {
  const { call, sent, lastCode, sendBody } = await startServer(t);
  const res = await call(
    '/otp/send',
    sendBody('u@example.com', {
      app_name: 'ShopSite',
      subject: 'Welcome to {app} — code inside',
      message: 'Hi <there>, sign in to {app}:',
      footer: 'Expires soon.',
    }),
  );
  assert.equal(res.status, 200);
  assert.equal(sent[0].subject, 'Welcome to ShopSite — code inside');
  assert.match(sent[0].html, /Hi &lt;there&gt;, sign in to ShopSite:/);
  assert.match(sent[0].html, /Expires soon\./);
  assert.ok(sent[0].html.includes(lastCode()));

  // Rejects invalid custom template fields.
  const emptySubj = await call('/otp/send', sendBody('u@example.com', { subject: '   ' }));
  assert.equal(emptySubj.status, 400);
  assert.ok(emptySubj.body.errors.subject);

  const tooLong = await call('/otp/send', sendBody('u@example.com', { message: 'x'.repeat(1001) }));
  assert.equal(tooLong.status, 400);
  assert.ok(tooLong.body.errors.message);
});

test('serves the hosted developer UI at / with security headers', async (t) => {
  const { base } = await startServer(t);
  const htmlRes = await fetch(base + '/');
  assert.equal(htmlRes.status, 200);
  assert.match(htmlRes.headers.get('content-type') || '', /text\/html/);
  assert.match(htmlRes.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
  assert.equal(htmlRes.headers.get('x-content-type-options'), 'nosniff');
  const html = await htmlRes.text();
  assert.match(html, /Free OTP Service/);

  assert.equal((await fetch(base + '/styles.css')).status, 200);
  assert.equal((await fetch(base + '/setup.js')).status, 200);
});

test('hosted UI /api/state and /api/preview work', async (t) => {
  const { call } = await startServer(t);
  const state = await call('/api/state');
  assert.equal(state.status, 200);
  assert.equal(state.body.template.appName, 'MyApp');

  const pv = await call('/api/preview', {
    template: { appName: 'Acme', subject: '{app} code', message: 'Hi <b>', footer: 'Bye' },
  });
  assert.equal(pv.status, 200);
  assert.equal(pv.body.subject, 'Acme code');
  assert.match(pv.body.html, /Hi &lt;b&gt;/);
  assert.match(pv.body.html, /482917/);

  const badPv = await call('/api/preview', { template: { appName: '' } });
  assert.equal(badPv.status, 400);
  assert.ok(badPv.body.errors.appName);
});

test('hosted UI /api/test-email validates, sends to owner, maps auth error and rate limits', async (t) => {
  const { base, call, sent, transports } = await startServer(t, {
    testEmailLimit: { windowMs: 60_000, limit: 2 },
  });
  const form = {
    smtpUser: 'owner@gmail.com',
    smtpPass: 'abcd efgh ijkl mnop',
    template: { appName: 'Acme', subject: 'Code for {app}', message: 'Hi', footer: 'Bye' },
  };

  // Non-JSON POST is rejected.
  const nonJson = await fetch(base + '/api/test-email', {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    body: 'x',
  });
  assert.equal(nonJson.status, 415);

  // Bad form values rejected with 400.
  const badForm = await call('/api/test-email', { ...form, smtpPass: 'NotAnAppPass123!' });
  assert.equal(badForm.status, 400);
  assert.match(badForm.body.errors.smtpPass, /16 letters/);

  // Valid test email sends to owner@gmail.com with spaces stripped from password.
  const ok1 = await call('/api/test-email', form);
  assert.equal(ok1.status, 200);
  assert.equal(ok1.body.sentTo, 'owner@gmail.com');
  assert.equal(sent[0].to, 'owner@gmail.com');
  assert.equal(sent[0].subject, 'Code for Acme');
  assert.equal(transports[0].auth.pass, 'abcdefghijklmnop');

  // Second request allowed, third is rate-limited.
  assert.equal((await call('/api/test-email', form)).status, 200);
  const limited = await call('/api/test-email', form);
  assert.equal(limited.status, 429);
});

test('hosted UI /api/test-email returns 401 when Gmail rejects credentials', async (t) => {
  const { call } = await startServer(t, {
    failSend: 'Invalid login: 535-5.7.8 Username and Password not accepted',
  });
  const res = await call('/api/test-email', {
    smtpUser: 'owner@gmail.com',
    smtpPass: 'abcdefghijklmnop',
    template: { appName: 'Acme', subject: 'Code', message: 'Hi', footer: 'Bye' },
  });
  assert.equal(res.status, 401);
  assert.match(res.body.error, /App Password/);
});
