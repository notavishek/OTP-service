import fs from 'node:fs/promises';

// The email wording lives in otp.config.json (edited by `npm run setup`).
// It holds no secrets, so it can be committed and deploys with the code.

export const APP_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,49}$/;
export const LIMITS = { subject: 150, message: 1000, footer: 500 };

export const DEFAULT_TEMPLATE = Object.freeze({
  appName: 'MyApp',
  subject: 'Your {app} verification code',
  message: 'Use this code to verify your email for {app}:',
  footer: "This code expires in 5 minutes. If you didn't request it, you can safely ignore this email.",
});

/**
 * Checks a template object. Missing fields fall back to the defaults.
 * @returns {{ template: typeof DEFAULT_TEMPLATE } | { errors: Record<string, string> }}
 */
export function validateTemplate(input = {}) {
  const merged = { ...DEFAULT_TEMPLATE, ...input };
  const errors = {};
  const template = {};

  for (const field of ['appName', 'subject', 'message', 'footer']) {
    if (typeof merged[field] !== 'string') {
      errors[field] = 'Must be text.';
      continue;
    }
    template[field] = merged[field].trim();
  }
  if (Object.keys(errors).length) return { errors };

  // Subjects are a single header line.
  template.subject = template.subject.replace(/[\r\n]+/g, ' ');

  if (!APP_NAME_RE.test(template.appName)) {
    errors.appName = 'Use 1–50 letters, numbers, spaces, "_", "." or "-". Must start with a letter or number.';
  }
  if (!template.subject) errors.subject = 'Subject is required.';
  for (const field of ['subject', 'message', 'footer']) {
    if (template[field].length > LIMITS[field]) {
      errors[field] = `Keep it under ${LIMITS[field]} characters.`;
    }
  }
  return Object.keys(errors).length ? { errors } : { template };
}

/** Reads otp.config.json. A missing file means "use the defaults". */
export async function loadTemplate(filePath) {
  let raw;
  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { ...DEFAULT_TEMPLATE };
    throw err;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`${filePath} is not valid JSON. Fix it or run "npm run setup".`);
  }
  const result = validateTemplate(parsed);
  if (result.errors) {
    const details = Object.entries(result.errors).map(([k, v]) => `${k}: ${v}`).join('; ');
    throw new Error(`${filePath} has invalid values (${details}). Run "npm run setup" to fix.`);
  }
  return result.template;
}

const escapeHtml = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const toHtml = (text) => escapeHtml(text).replace(/\r?\n/g, '<br>');

/**
 * Builds the email. The code is always shown in a box between the message
 * and the footer, so a template can never accidentally leave it out.
 * Template text is treated as plain text and HTML-escaped.
 *
 * @param {typeof DEFAULT_TEMPLATE} template
 * @param {{ code: string, appName?: string }} values  appName overrides template.appName
 */
export function renderEmail(template, { code, appName = template.appName }) {
  const fill = (s) => s.replaceAll('{app}', appName);
  const subject = fill(template.subject);
  const message = fill(template.message);
  const footer = fill(template.footer);

  const text = [message, code, footer].filter(Boolean).join('\n\n');

  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#111827">
${message ? `<p style="font-size:16px;line-height:1.5;margin:0 0 16px">${toHtml(message)}</p>` : ''}
<div style="font-size:32px;font-weight:bold;letter-spacing:8px;text-align:center;background:#f3f4f6;border-radius:8px;padding:16px;margin:0 0 16px;font-family:'Courier New',monospace">${code}</div>
${footer ? `<p style="font-size:13px;line-height:1.5;color:#6b7280;margin:0">${toHtml(footer)}</p>` : ''}
</div>`;

  return { subject, text, html };
}
