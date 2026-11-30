import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_TEMPLATE, loadTemplate, renderEmail, validateTemplate } from '../src/email-template.js';

test('renderEmail fills {app}, escapes HTML and always includes the code', () => {
  const email = renderEmail(
    { appName: 'Acme', subject: '{app} code', message: 'Hi <b>there</b>\nline 2', footer: '' },
    { code: '123456' },
  );
  assert.equal(email.subject, 'Acme code');
  assert.match(email.html, /Hi &lt;b&gt;there&lt;\/b&gt;<br>line 2/);
  assert.ok(email.html.includes('123456'));
  assert.equal(email.text, 'Hi <b>there</b>\nline 2\n\n123456');
});

test('validateTemplate fills defaults and reports bad fields', () => {
  assert.deepEqual(validateTemplate({}).template, { ...DEFAULT_TEMPLATE });
  assert.equal(validateTemplate({ subject: 'a\r\nb' }).template.subject, 'a b');

  const { errors } = validateTemplate({ appName: '<bad>', subject: ' ', footer: 'x'.repeat(501) });
  assert.ok(errors.appName);
  assert.ok(errors.subject);
  assert.ok(errors.footer);
  assert.ok(validateTemplate({ message: 5 }).errors.message);
});

test('loadTemplate uses defaults when the file is missing and rejects bad files', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'otp-tpl-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'otp.config.json');

  assert.deepEqual(await loadTemplate(file), { ...DEFAULT_TEMPLATE });

  await fs.writeFile(file, JSON.stringify({ appName: 'Shop' }));
  assert.equal((await loadTemplate(file)).appName, 'Shop');

  await fs.writeFile(file, '{ nope');
  await assert.rejects(loadTemplate(file), /not valid JSON/);

  await fs.writeFile(file, JSON.stringify({ appName: '' }));
  await assert.rejects(loadTemplate(file), /invalid values/);
});
