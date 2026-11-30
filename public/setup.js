// Hosted UI logic. Runs in the browser; credentials are never stored on the server.
// Talks to /api/state, /api/preview and /api/test-email on the same origin.

const $ = (id) => document.getElementById(id);
const templateFields = ['appName', 'subject', 'message', 'footer'];

const DEFAULTS = {
  appName: 'MyApp',
  subject: 'Your {app} verification code',
  message: 'Use this code to verify your email for {app}:',
  footer: "This code expires in 5 minutes. If you didn't request it, you can safely ignore this email.",
};

const state = {
  defaults: { ...DEFAULTS },
  lang: 'node',
  showEnvPass: false,
};

// ---------- helpers ----------
async function api(path, body) {
  const options =
    body === undefined
      ? {}
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  try {
    const res = await fetch(path, options);
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, data };
  } catch {
    return { ok: false, data: { error: 'Could not reach the OTP server. Check your connection and try again.' } };
  }
}

function setStatus(text, kind = 'ok') {
  const el = $('status');
  el.textContent = text;
  el.className = kind === 'error' ? 'status error' : 'status';
  el.hidden = !text;
}

function showErrors(errors = {}) {
  for (const name of ['smtpUser', 'smtpPass', ...templateFields]) {
    const el = document.querySelector(`[data-error="${name}"]`);
    if (!el) continue;
    const msg = errors[name] || '';
    el.textContent = msg;
    $(name)?.classList.toggle('invalid', Boolean(msg));
  }
}

const readTemplate = () => Object.fromEntries(templateFields.map((f) => [f, $(f).value]));

async function copyText(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    const original = button.textContent;
    button.textContent = 'Copied ✓';
    button.classList.add('done');
    setTimeout(() => {
      button.textContent = original;
      button.classList.remove('done');
    }, 1500);
  } catch {
    window.prompt('Copy this:', text);
  }
}

async function withBusy(button, task) {
  const label = button.textContent;
  button.disabled = true;
  button.textContent = 'Working…';
  try {
    return await task();
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

// ---------- preview ----------
let previewTimer;
function schedulePreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(updatePreview, 200);
}

async function updatePreview() {
  const template = readTemplate();
  const res = await api('/api/preview', { template });
  if (!res.ok) {
    showErrors({ ...res.data.errors });
    return;
  }
  showErrors({});
  const name = template.appName.trim() || 'MyApp';
  const from = $('smtpUser').value.trim() || 'you@gmail.com';
  $('pvFrom').textContent = `${name} <${from}>`;
  $('pvSubject').textContent = res.data.subject;
  $('pvBody').srcdoc = `<!doctype html><html><body style="margin:0;background:#fff">${res.data.html}</body></html>`;
}

// ---------- snippets ----------
function serviceUrl() {
  return ($('serviceUrl').value.trim() || window.location.origin).replace(/\/+$/, '');
}

// Returns only the custom wording fields that differ from the server defaults.
function customEmailFields() {
  const fields = {};
  for (const key of ['subject', 'message', 'footer']) {
    const val = $(key).value.trim();
    if (val !== state.defaults[key]) fields[key] = val;
  }
  return fields;
}

function envText({ revealPass = false } = {}) {
  const url = serviceUrl();
  const smtpUser = $('smtpUser').value.trim() || 'you@gmail.com';
  const rawPass = $('smtpPass').value.replace(/\s+/g, '');
  const smtpPass = rawPass
    ? revealPass
      ? rawPass
      : '•'.repeat(rawPass.length)
    : 'your-16-letter-app-password';
  return `OTP_URL=${url}\nSMTP_USER=${smtpUser}\nSMTP_PASS=${smtpPass}`;
}

// Safely single-quote a string for bash/sh (curl) or PowerShell.
const shSingleQuote = (s) => `'${s.replaceAll("'", "'\\''")}'`;
const psSingleQuote = (s) => `'${s.replaceAll("'", "''")}'`;

function snippet(lang) {
  const url = serviceUrl();
  const smtpUser = $('smtpUser').value.trim() || 'you@gmail.com';
  const appName = $('appName').value.trim() || 'MyApp';
  const custom = customEmailFields();
  const customEntries = Object.entries(custom);

  switch (lang) {
    case 'python': {
      const extraLines = customEntries
        .map(([k, v]) => `        ${JSON.stringify(k)}: ${JSON.stringify(v)},`)
        .join('\n');
      return `# otp.py: add this to your backend.  (pip install requests)
import os
import requests

OTP_URL = os.environ.get("OTP_URL", ${JSON.stringify(url)})
SMTP_USER = os.environ["SMTP_USER"]
SMTP_PASS = os.environ["SMTP_PASS"]

def send_otp(email):
    """Emails a 6-digit code to the user."""
    return requests.post(OTP_URL + "/otp/send", json={
        "email": email,
        "smtp_user": SMTP_USER,
        "smtp_pass": SMTP_PASS,
        "app_name": ${JSON.stringify(appName)},${extraLines ? `\n${extraLines}` : ''}
    }, timeout=60).json()

def verify_otp(email, code):
    """Checks the code the user typed. Returns True or False."""
    return requests.post(OTP_URL + "/otp/verify", json={
        "email": email,
        "smtp_user": SMTP_USER,
        "code": code,
    }, timeout=60).json().get("verified") is True

# Usage:
#   send_otp("user@example.com")
#   if verify_otp("user@example.com", "123456"):
#       ...  # sign the user in`;
    }
    case 'curl': {
      const sendPayload = JSON.stringify({
        email: 'user@example.com',
        smtp_user: smtpUser,
        smtp_pass: 'YOUR_APP_PASSWORD',
        app_name: appName,
        ...custom,
      });
      const verifyPayload = JSON.stringify({
        email: 'user@example.com',
        smtp_user: smtpUser,
        code: '123456',
      });
      return `# macOS / Linux / Git Bash (replace YOUR_APP_PASSWORD)
# 1. Send a code
curl -X POST ${url}/otp/send \\
  -H "Content-Type: application/json" \\
  -d ${shSingleQuote(sendPayload)}

# 2. Verify it (replace 123456 with the code)
curl -X POST ${url}/otp/verify \\
  -H "Content-Type: application/json" \\
  -d ${shSingleQuote(verifyPayload)}`;
    }
    case 'powershell': {
      const sendPayload = JSON.stringify({
        email: 'user@example.com',
        smtp_user: smtpUser,
        smtp_pass: 'YOUR_APP_PASSWORD',
        app_name: appName,
        ...custom,
      });
      const verifyPayload = JSON.stringify({
        email: 'user@example.com',
        smtp_user: smtpUser,
        code: '123456',
      });
      return `# Windows PowerShell (replace YOUR_APP_PASSWORD)
# 1. Send a code
Invoke-RestMethod -Method Post -Uri ${url}/otp/send \`
  -ContentType 'application/json' \`
  -Body ${psSingleQuote(sendPayload)}

# 2. Verify it (replace 123456 with the code)
Invoke-RestMethod -Method Post -Uri ${url}/otp/verify \`
  -ContentType 'application/json' \`
  -Body ${psSingleQuote(verifyPayload)}`;
    }
    default: {
      const extraLines = customEntries
        .map(([k, v]) => `      ${k}: ${JSON.stringify(v)},`)
        .join('\n');
      return `// otp.js: add this to your backend. (Node 18+, no packages needed)
const OTP_URL = process.env.OTP_URL || ${JSON.stringify(url)};
const SMTP_USER = process.env.SMTP_USER;
const SMTP_PASS = process.env.SMTP_PASS;

export async function sendOtp(email) {
  const res = await fetch(OTP_URL + '/otp/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      smtp_user: SMTP_USER,
      smtp_pass: SMTP_PASS,
      app_name: ${JSON.stringify(appName)},${extraLines ? `\n${extraLines}` : ''}
    }),
    signal: AbortSignal.timeout(60_000),
  });
  return res.json();
}

export async function verifyOtp(email, code) {
  const res = await fetch(OTP_URL + '/otp/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, smtp_user: SMTP_USER, code }),
    signal: AbortSignal.timeout(60_000),
  });
  const data = await res.json();
  return data.verified === true;
}

// Usage:
//   await sendOtp('user@example.com');
//   if (await verifyOtp('user@example.com', '123456')) {
//     // sign the user in
//   }`;
    }
  }
}

function renderConnect() {
  $('envSnippet').textContent = envText({ revealPass: state.showEnvPass });
  $('toggleEnvPass').textContent = state.showEnvPass ? 'Hide' : 'Show';
  $('snippet').textContent = snippet(state.lang);
}

// ---------- events ----------
for (const f of templateFields) {
  $(f).addEventListener('input', () => {
    schedulePreview();
    renderConnect();
  });
}
$('smtpUser').addEventListener('input', () => {
  schedulePreview();
  renderConnect();
});
$('smtpPass').addEventListener('input', renderConnect);
$('serviceUrl').addEventListener('input', renderConnect);

$('togglePass').addEventListener('click', () => {
  const input = $('smtpPass');
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  $('togglePass').textContent = show ? 'Hide' : 'Show';
});

$('toggleEnvPass').addEventListener('click', () => {
  state.showEnvPass = !state.showEnvPass;
  renderConnect();
});

$('copyEnv').addEventListener('click', (e) =>
  copyText(envText({ revealPass: true }), e.currentTarget),
);

$('resetTemplate').addEventListener('click', () => {
  for (const f of templateFields) $(f).value = state.defaults[f];
  updatePreview();
  renderConnect();
});

$('testBtn').addEventListener('click', () =>
  withBusy($('testBtn'), async () => {
    setStatus('');
    const smtpUser = $('smtpUser').value.trim();
    const smtpPass = $('smtpPass').value.trim();
    if (!smtpUser || !smtpPass) {
      setStatus('Enter your Gmail address and App Password first.', 'error');
      return;
    }
    const res = await api('/api/test-email', {
      smtpUser,
      smtpPass,
      template: readTemplate(),
    });
    if (res.data.errors) {
      showErrors(res.data.errors);
      setStatus('Please fix the highlighted fields.', 'error');
    } else if (!res.ok) {
      setStatus(res.data.error || 'Sending failed.', 'error');
    } else {
      showErrors({});
      setStatus(`Test email sent to ${res.data.sentTo}. Check your inbox (and the Spam folder).`);
    }
  }),
);

$('copySnippet').addEventListener('click', (e) => copyText(snippet(state.lang), e.currentTarget));

document.querySelectorAll('.tab').forEach((tab) =>
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
    state.lang = tab.dataset.lang;
    renderConnect();
  }),
);

// ---------- init ----------
(async () => {
  const res = await api('/api/state');
  if (res.ok && res.data.template) {
    state.defaults = { ...DEFAULTS, ...res.data.template };
  }
  for (const f of templateFields) $(f).value = state.defaults[f];
  $('serviceUrl').value = window.location.origin;

  await updatePreview();
  renderConnect();
  $('smtpUser').focus();
})();
