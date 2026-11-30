import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { loadTemplate } from '../src/email-template.js';
import { createStoreFromEnv } from '../src/store.js';

const template = await loadTemplate(
  fileURLToPath(new URL('../otp.config.json', import.meta.url)),
);

const { kind, store } = createStoreFromEnv(process.env);
if (process.env.VERCEL && kind !== 'upstash') {
  console.warn(
    'Warning: UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN not set. In-memory OTPs will not persist across serverless instances.',
  );
}
if (process.env.VERCEL && !process.env.OTP_SECRET) {
  console.warn(
    'Warning: OTP_SECRET not set. Set a random 32+ char OTP_SECRET in Vercel Environment Variables so /otp/send and /otp/verify share the same HMAC key.',
  );
}

const app = createApp({
  template,
  store,
  otpSecret: process.env.OTP_SECRET,
});

export default app;
