import fs from 'node:fs';
import { createApp } from './src/app.js';
import { DEFAULT_TEMPLATE, validateTemplate } from './src/email-template.js';
import { createStoreFromEnv } from './src/store.js';

// Load .env for local development only (Node >= 20.12). On Vercel/cloud hosts
// env vars come from the dashboard.
if (!process.env.VERCEL && typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile();
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}

let template = { ...DEFAULT_TEMPLATE };
try {
  const raw = fs.readFileSync(new URL('./otp.config.json', import.meta.url), 'utf8');
  const checked = validateTemplate(JSON.parse(raw));
  if (checked.errors) {
    const details = Object.entries(checked.errors).map(([k, v]) => `${k}: ${v}`).join('; ');
    throw new Error(`otp.config.json has invalid values (${details}).`);
  }
  template = checked.template;
} catch (err) {
  if (err.code !== 'ENOENT') {
    console.error(err.message);
    if (!process.env.VERCEL) process.exit(1);
  }
}

const { kind, store } = createStoreFromEnv(process.env);
const app = createApp({
  template,
  store,
  otpSecret: process.env.OTP_SECRET,
});

const port = Number(process.env.PORT) || 3000;
if (!process.env.VERCEL) {
  app.listen(port, () => {
    console.log(`OTP service running on http://localhost:${port} (store: ${kind})`);
    console.log('Hosted setup UI available at / — callers pass their own Gmail credentials per request.');
  });
}

export default app;
