import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createSetupApp } from '../setup/app.js';

const PASS = 'abcdefghijklmnop';

async function startSetup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'otp-setup-'));
  const sent = [];
  let failWith = null;
  const createTransport = (options) => ({
    sendMail: async (msg) => {
      if (failWith) throw new Error(failWith);
      sent.push({ options, msg });
    },
    close() {},
  });

  // Bind first to learn the port, because the Host check needs it.
  const probe = (await import('node:http')).createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  probe.close();
  await once(probe, 'close');

  const app = createSetupApp({ rootDir: dir, port, createTransport });
  const server = app.listen(port, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await fs.rm(dir, { recursive: true, force: true });
  });

  const base = `http://localhost:${port}`;
  const call = async (p, body, headers = {}) => {
    const res = await fetch(base + p, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, body: json };
  };
  return { call, sent, failWith: (m) => (failWith = m), base };
}

const form = (overrides = {}) => ({
  smtpUser: 'owner@gmail.com',
  smtpPass: 'abcd efgh ijkl mnop',
  template: { appName: 'Acme', subject: 'Code for {app}', message: 'Hi', footer: 'Bye' },
  ...overrides,
});

test('state returns the default template', async (t) => {
  const { call } = await startSetup(t);
  const res = await call('/api/state');
  assert.equal(res.status, 200);
  assert.ok(res.body.template);
  assert.equal(res.body.template.appName, 'MyApp');
  assert.ok(!res.body.templateError);
});

test('test email sends to the owner with the rendered template', async (t) => {
  const { call, sent, failWith } = await startSetup(t);
  const res = await call('/api/test-email', form());
  assert.equal(res.status, 200);
  assert.equal(sent[0].msg.to, 'owner@gmail.com');
  assert.equal(sent[0].msg.subject, 'Code for Acme');
  assert.equal(sent[0].options.auth.pass, PASS);

  failWith('Invalid login: 535-5.7.8 Username and Password not accepted');
  const bad = await call('/api/test-email', form());
  assert.equal(bad.status, 502);
  assert.match(bad.body.error, /App Password/);
});

test('test email rejects bad credentials', async (t) => {
  const { call } = await startSetup(t);
  const res = await call('/api/test-email', form({ smtpPass: 'MyRealPass123!', template: { appName: '' } }));
  assert.equal(res.status, 400);
  assert.match(res.body.errors.smtpPass, /16 letters/);
  assert.ok(res.body.errors.appName);
});

test('preview renders the template', async (t) => {
  const { call } = await startSetup(t);
  const res = await call('/api/preview', { template: { appName: 'Acme', subject: '{app}!' } });
  assert.equal(res.body.subject, 'Acme!');
  assert.match(res.body.html, /482917/);
});

test('blocks foreign hosts, foreign origins and non-JSON posts', async (t) => {
  const { call, base } = await startSetup(t);
  const http = await import('node:http');
  const { port } = new URL(base);
  const hostStatus = await new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: '/api/state', headers: { host: 'evil.example' } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      })
      .on('error', reject);
  });
  assert.equal(hostStatus, 403);
  assert.equal((await call('/api/state')).status, 200);
  assert.equal((await call('/api/test-email', form(), { origin: 'https://evil.example' })).status, 403);
  const res = await fetch(`${base}/api/test-email`, { method: 'POST', body: 'x', headers: { 'content-type': 'text/plain' } });
  assert.equal(res.status, 415);
});
