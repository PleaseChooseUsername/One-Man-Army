import { describe, it, expect } from 'vitest';
import { isValidCronExpr, isValidCronId, isValidSessionKey, parseIntClamped, requireString } from '../../lib/validate.js';

describe('parseIntClamped', () => {
  it('returns default for undefined', () => {
    expect(parseIntClamped(undefined, 50)).toBe(50);
  });

  it('returns default for null', () => {
    expect(parseIntClamped(null, 50)).toBe(50);
  });

  it('returns default for empty string', () => {
    expect(parseIntClamped('', 50)).toBe(50);
  });

  it('returns default for NaN input', () => {
    expect(parseIntClamped('abc', 50)).toBe(50);
  });

  it('parses valid integer', () => {
    expect(parseIntClamped('25', 50)).toBe(25);
  });

  it('clamps below minimum', () => {
    expect(parseIntClamped('-5', 50, 1, 100)).toBe(1);
    expect(parseIntClamped('0', 50, 1, 100)).toBe(1);
  });

  it('clamps above maximum', () => {
    expect(parseIntClamped('999999', 50, 1, 100)).toBe(100);
  });

  it('accepts value at exact min', () => {
    expect(parseIntClamped('1', 50, 1, 100)).toBe(1);
  });

  it('accepts value at exact max', () => {
    expect(parseIntClamped('100', 50, 1, 100)).toBe(100);
  });

  it('handles negative default', () => {
    expect(parseIntClamped(undefined, -1)).toBe(-1);
  });
});

describe('requireString', () => {
  it('returns null for non-string', () => {
    expect(requireString(123)).toBeNull();
    expect(requireString(null)).toBeNull();
    expect(requireString(undefined)).toBeNull();
  });

  it('returns null for empty string', () => {
    expect(requireString('')).toBeNull();
  });

  it('returns null for whitespace-only string', () => {
    expect(requireString('   ')).toBeNull();
  });

  it('returns trimmed value for valid string', () => {
    expect(requireString('  hello  ')).toBe('hello');
  });

  it('returns value as-is if no trimming needed', () => {
    expect(requireString('hello')).toBe('hello');
  });
});

describe('OpenClaw identifiers', () => {
  it('accepts real job ids and session keys', () => {
    expect(isValidCronId('00210b81-eb0d-4716-b93f-419a059c80e6')).toBe(true);
    expect(isValidSessionKey('agent:main:telegram:direct:12345')).toBe(true);
  });

  it('accepts cron expressions with 5 or 6 fields', () => {
    for (const ok of ['* * * * *', '*/15 8-18 * * 1-5', '0 30 9 * * MON-FRI', '0 0 1,15 * *']) expect([ok, isValidCronExpr(ok)]).toEqual([ok, true]);
    for (const bad of ['', '* * *', '* * * * * * *', '; rm -rf *', '--x * * * *', null]) expect([bad, Boolean(isValidCronExpr(bad))]).toEqual([bad, false]);
  });
});
