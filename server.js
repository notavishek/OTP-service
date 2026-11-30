import { fileURLToPath } from 'node:url';
import { createApp } from './src/app.js';
import { loadTemplate } from './src/email-template.js';
import { createStoreFromEnv } from './src/store.js';

// Load .env for local development (Node >= 20.12). On cloud hosts the
// variables come from the dashboard and there is no .env file.
try {
  process.loadEnvFile();
} catch (err) {
  if (err.code !== 'ENOENT') throw err;
}

let template;
try {
  template = await loadTemplate(fileURLToPath(new URL('./otp.config.json', import.meta.url)));
} catch (err) {
  console.error(err.message);
  process.exit(1);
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
