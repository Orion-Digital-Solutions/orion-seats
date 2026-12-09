/**
 * Structured logging: one JSON object per line on stdout/stderr, which
 * Container Apps forwards to Log Analytics. Log ids (eventId, oid), never
 * names, emails or request bodies; anything that looks like an email is
 * redacted as a safety net.
 */
type Level = 'info' | 'warn' | 'error';
export type Fields = Record<string, unknown>;

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

function clean(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return value.replace(EMAIL, '[email]');
  if (value instanceof Error) return clean(value.message, depth);
  if (Array.isArray(value)) return depth > 3 ? '[…]' : value.map((v) => clean(v, depth + 1));
  if (value && typeof value === 'object') {
    if (depth > 3) return '[…]';
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clean(v, depth + 1)]));
  }
  return value;
}

/** Exported for tests. */
export function format(level: Level, msg: string, fields: Fields = {}): string {
  return JSON.stringify({ time: new Date().toISOString(), level, msg, ...(clean(fields) as Fields) });
}

function write(level: Level, msg: string, fields?: Fields) {
  const line = format(level, msg, fields);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export const log = {
  info: (msg: string, fields?: Fields) => write('info', msg, fields),
  warn: (msg: string, fields?: Fields) => write('warn', msg, fields),
  error: (msg: string, fields?: Fields) => write('error', msg, fields),
};
