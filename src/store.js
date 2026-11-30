const SWEEP_INTERVAL_MS = 10 * 60 * 1000;

/**
 * In-memory store for local development and tests.
 * Supports an injectable clock `now` so tests stay deterministic.
 */
export function createMemoryStore({ now = Date.now } = {}) {
  /** @type {Map<string, { hashHex: string, expiresAt: number, attempts: number }>} */
  const otps = new Map();
  /** @type {Map<string, { count: number, resetAt: number }>} */
  const failures = new Map();
  /** @type {Map<string, { count: number, resetAt: number }>} */
  const sendLimits = new Map();

  setInterval(() => {
    const t = now();
    for (const [k, r] of otps) {
      if (t > r.expiresAt) otps.delete(k);
    }
    for (const [k, r] of failures) {
      if (t >= r.resetAt) failures.delete(k);
    }
    for (const [k, r] of sendLimits) {
      if (t >= r.resetAt) sendLimits.delete(k);
    }
  }, SWEEP_INTERVAL_MS).unref();

  return {
    async getOtp(key) {
      const record = otps.get(key);
      return record ? { ...record } : null;
    },

    async setOtp(key, record) {
      otps.set(key, { ...record });
    },

    async deleteOtp(key) {
      otps.delete(key);
    },

    async getFailure(key) {
      const record = failures.get(key);
      if (!record) return null;
      if (now() >= record.resetAt) {
        failures.delete(key);
        return null;
      }
      return { ...record };
    },

    async recordFailure(key, windowMs) {
      let record = failures.get(key);
      if (!record || now() >= record.resetAt) {
        record = { count: 0, resetAt: now() + windowMs };
        failures.set(key, record);
      }
      record.count += 1;
      return { ...record };
    },

    async clearFailure(key) {
      failures.delete(key);
    },

    async checkSendLimit(key, { windowMs, limit }) {
      const t = now();
      let record = sendLimits.get(key);
      if (!record || t >= record.resetAt) {
        record = { count: 0, resetAt: t + windowMs };
        sendLimits.set(key, record);
      }
      if (record.count >= limit) {
        return {
          allowed: false,
          retryAfterSec: Math.max(1, Math.ceil((record.resetAt - t) / 1000)),
        };
      }
      record.count += 1;
      return { allowed: true };
    },
  };
}

/**
 * Upstash Redis REST store for serverless deployments (e.g. Vercel).
 * Uses native fetch() — zero extra npm packages needed.
 */
export function createUpstashStore({ url, token, fetchImpl = fetch, now = Date.now }) {
  if (!url || !token) {
    throw new Error('Upstash store requires url and token');
  }
  const baseUrl = url.replace(/\/+$/, '');
  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };

  async function command(args) {
    const res = await fetchImpl(baseUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(10_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) {
      throw new Error(`Upstash Redis error: ${data.error || `HTTP ${res.status}`}`);
    }
    return data.result;
  }

  async function pipeline(commands) {
    const res = await fetchImpl(`${baseUrl}/pipeline`, {
      method: 'POST',
      headers,
      body: JSON.stringify(commands),
      signal: AbortSignal.timeout(10_000),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !Array.isArray(data)) {
      throw new Error(`Upstash Redis pipeline error: HTTP ${res.status}`);
    }
    return data.map((item) => {
      if (item?.error) throw new Error(`Upstash Redis error: ${item.error}`);
      return item?.result;
    });
  }

  return {
    async getOtp(key) {
      const raw = await command(['GET', `otp:${key}`]);
      if (!raw) return null;
      return JSON.parse(raw);
    },

    async setOtp(key, record, ttlMs) {
      const px = Math.max(1, Math.ceil(ttlMs));
      await command(['SET', `otp:${key}`, JSON.stringify(record), 'PX', String(px)]);
    },

    async deleteOtp(key) {
      await command(['DEL', `otp:${key}`]);
    },

    async getFailure(key) {
      const redisKey = `fail:${key}`;
      const [raw, pttl] = await pipeline([
        ['GET', redisKey],
        ['PTTL', redisKey],
      ]);
      if (raw === null || raw === undefined) return null;
      const ttl = Number(pttl);
      if (ttl <= 0) return null;
      return { count: Number(raw), resetAt: now() + ttl };
    },

    async recordFailure(key, windowMs) {
      const redisKey = `fail:${key}`;
      const count = Number(await command(['INCR', redisKey]));
      if (count === 1) {
        await command(['PEXPIRE', redisKey, String(windowMs)]);
        return { count, resetAt: now() + windowMs };
      }
      let pttl = Number(await command(['PTTL', redisKey]));
      if (pttl <= 0) {
        await command(['PEXPIRE', redisKey, String(windowMs)]);
        pttl = windowMs;
      }
      return { count, resetAt: now() + pttl };
    },

    async clearFailure(key) {
      await command(['DEL', `fail:${key}`]);
    },

    async checkSendLimit(key, { windowMs, limit }) {
      const redisKey = `rl:send:${key}`;
      const count = Number(await command(['INCR', redisKey]));
      if (count === 1) {
        await command(['PEXPIRE', redisKey, String(windowMs)]);
      }
      if (count <= limit) return { allowed: true };
      let pttl = Number(await command(['PTTL', redisKey]));
      if (pttl <= 0) {
        await command(['PEXPIRE', redisKey, String(windowMs)]);
        pttl = windowMs;
      }
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil(pttl / 1000)),
      };
    },
  };
}

/**
 * Picks Upstash Redis when configured via env vars, otherwise in-memory.
 */
export function createStoreFromEnv(env = process.env) {
  if (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) {
    return {
      kind: 'upstash',
      store: createUpstashStore({
        url: env.UPSTASH_REDIS_REST_URL,
        token: env.UPSTASH_REDIS_REST_TOKEN,
      }),
    };
  }
  return { kind: 'memory', store: createMemoryStore() };
}
