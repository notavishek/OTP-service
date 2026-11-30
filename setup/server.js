import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSetupApp } from './app.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.SETUP_PORT) || 3001;
const url = `http://localhost:${port}`;

const app = createSetupApp({ rootDir, port });

// 127.0.0.1 only: the setup page can read and write your secrets, so it must
// never be reachable from other machines.
app.listen(port, '127.0.0.1', () => {
  console.log(`\n  OTP service setup is running at ${url}\n`);
  console.log('  Open it in your browser. Press Ctrl+C here when you are done.\n');

  // Best effort: open the browser automatically.
  const [cmd, args] =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  execFile(cmd, args, () => {});
});
