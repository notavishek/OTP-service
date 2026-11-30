// Minimal .env reader/writer that keeps comments, order and unrelated keys.

const LINE_RE = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/;

/** Parses KEY=VALUE lines. Surrounding quotes are removed. */
export function parseEnv(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(LINE_RE);
    if (!match) continue;
    let value = match[2].trim();
    if (/^(["']).*\1$/.test(value)) value = value.slice(1, -1);
    values[match[1]] = value;
  }
  return values;
}

/**
 * Returns `text` with the given keys set. Existing lines are replaced in
 * place; new keys are appended. Values must be single-line.
 */
export function mergeEnv(text, updates) {
  for (const [key, value] of Object.entries(updates)) {
    if (/[\r\n]/.test(value)) throw new Error(`${key} must be a single line`);
  }
  const remaining = new Map(Object.entries(updates));
  const lines = text ? text.split(/\r?\n/) : [];
  const out = lines.map((line) => {
    const match = line.match(LINE_RE);
    if (match && remaining.has(match[1])) {
      const value = remaining.get(match[1]);
      remaining.delete(match[1]);
      return `${match[1]}=${value}`;
    }
    return line;
  });
  while (out.length && out[out.length - 1] === '') out.pop();
  for (const [key, value] of remaining) out.push(`${key}=${value}`);
  return out.join('\n') + '\n';
}
