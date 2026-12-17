// ─── Parameter Validation Utilities ────────────────────

/**
 * Parse an integer from a string value, clamping to [min, max].
 * Returns defaultVal if value is missing or not a number.
 */
export function parseIntClamped(value, defaultVal, min = 1, max = 10000) {
  if (value === undefined || value === null || value === '') return defaultVal;
  const n = parseInt(value, 10);
  if (isNaN(n)) return defaultVal;
  return Math.max(min, Math.min(max, n));
}

/**
 * Require a non-empty string. Returns trimmed value or null.
 */
export function requireString(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Job ids are passed to the OpenClaw CLI: they must not look like an option. */
export function isValidCronId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id);
}

/** Five fields, or six with leading seconds. */
export function isValidCronExpr(expr) {
  if (typeof expr !== 'string' || expr.length > 120) return false;
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5 && fields.length !== 6) return false;
  return fields.every((f) => /^[A-Za-z0-9*?][A-Za-z0-9*/,\-#?]*$/.test(f));
}

/** Session keys look like agent:main:telegram:direct:12345 */
export function isValidSessionKey(key) {
  return typeof key === 'string' && key.length > 0 && key.length <= 512 && !/[\u0000-\u001f]/.test(key);
}

/** An error whose message is safe and useful to show to the caller. */
export class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/** Express 4 does not catch rejected promises from async handlers. */
export const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
