import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStoreFromEnv, createUpstashStore } from '../src/store.js';

/** Minimal in-memory Upstash REST emulator to verify wire commands and TTLs. */
function makeFakeUpstash({ now }) {
  /** @type {Map<string, { value: string, expiresAt: number | null }>} */
  const db = new Map();
  const seen = [];

  const getEntry = (k) => {
    const entry = db.get(k);
    if (!entry) return null;
    if (entry.expiresAt !== null && now() >= entry.expiresAt) {
      db.delete(k);
      return null;
    }
    return entry;
  };

  const exec = (cmd) => {
    seen.push(cmd);
    const [op, key, ...rest] = cmd;
    switch (op) {
      case 'GET':
        return getEntry(key)?.value ?? null;
      case 'SET': {
        const [val, flag, ms] = rest;
        const expiresAt = flag === 'PX' ? now() + Number(ms) : null;
        db.set(key, { value: val, expiresAt });
        return 'OK';
      }
      case 'DEL':
        return db.delete(key) ? 1 : 0;
      case 'INCR': {
        const existing = getEntry(key);
        const next = (existing ? Number(existing.value) : 0) + 1;
        db.set(key, { value: String(next), expiresAt: existing?.expiresAt ?? null });
        return next;
      }
      case 'PEXPIRE': {
        const existing = getEntry(key);
        if (!existing) return 0;
        existing.expiresAt = now() + Number(rest[0]);
        return 1;
      }
      case 'PTTL': {
        const existing = getEntry(key);
        if (!existing) return -2;
        if (existing.expiresAt === null) return -1;
        return Math.max(0, existing.expiresAt - now());
      }
      default:
        throw new Error(`Unsupported command ${op}`);
    }
  };

  const fetchImpl = async (url, init) => {
    assert.equal(init.headers.Authorization, 'Bearer secret-token');
    const body = JSON.parse(init.body);
    if (url.endsWith('/pipeline')) {
      return {
        ok: true,
        status: 200,
        json: async () => body.map((c) => ({ result: exec(c) })),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ result: exec(body) }),
    };
  };

  return { fetchImpl, seen };
}

test('createUpstashStore stores OTPs with PX TTL, tracks failures and enforces send limits', async () => {
  let clock = 1_000_000;
  const now = () => clock;
  const { fetchImpl } = makeFakeUpstash({ now });
  const store = createUpstashStore({
    url: 'https://fake.upstash.io/',
    token: 'secret-token',
    fetchImpl,
    now,
  });

  // OTP set / get / expire / delete
  await store.setOtp('a:b', { hashHex: 'deadbeef', expiresAt: clock + 5000, attempts: 0 }, 5000);
  assert.deepEqual(await store.getOtp('a:b'), { hashHex: 'deadbeef', expiresAt: clock + 5000, attempts: 0 });
  await store.deleteOtp('a:b');
  assert.equal(await store.getOtp('a:b'), null);

  // Failure tracking + expiry
  assert.equal(await store.getFailure('a:b'), null);
  const f1 = await store.recordFailure('a:b', 10_000);
  assert.equal(f1.count, 1);
  assert.equal(f1.resetAt, clock + 10_000);
  const f2 = await store.recordFailure('a:b', 10_000);
  assert.equal(f2.count, 2);
  assert.equal((await store.getFailure('a:b')).count, 2);
  await store.clearFailure('a:b');
  assert.equal(await store.getFailure('a:b'), null);

  // Send rate limit + window reset
  assert.equal((await store.checkSendLimit('a:b', { windowMs: 10_000, limit: 2 })).allowed, true);
  assert.equal((await store.checkSendLimit('a:b', { windowMs: 10_000, limit: 2 })).allowed, true);
  const blocked = await store.checkSendLimit('a:b', { windowMs: 10_000, limit: 2 });
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);

  clock += 10_001;
  assert.equal((await store.checkSendLimit('a:b', { windowMs: 10_000, limit: 2 })).allowed, true);
});

test('createUpstashStore surfaces HTTP and Redis errors', async () => {
  const store = createUpstashStore({
    url: 'https://fake.upstash.io',
    token: 't',
    fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ error: 'WRONGPASS' }) }),
  });
  await assert.rejects(() => store.getOtp('k'), /WRONGPASS/);
});

test('createStoreFromEnv selects memory or upstash based on env vars', () => {
  assert.equal(createStoreFromEnv({}).kind, 'memory');
  assert.equal(
    createStoreFromEnv({
      UPSTASH_REDIS_REST_URL: 'https://x.upstash.io',
      UPSTASH_REDIS_REST_TOKEN: 'tok',
    }).kind,
    'upstash',
  );
});
