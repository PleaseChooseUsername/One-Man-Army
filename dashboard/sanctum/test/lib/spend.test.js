import { describe, expect, it } from 'vitest';
import * as DB from '../../lib/db.js';
import { buildBreakdown, checkDailyCap, getDailyCap } from '../../lib/spend.js';

describe('buildBreakdown', () => {
  it('copes with missing data', () => {
    const none = { cost: 0, tokensIn: 0, tokensOut: 0 };
    expect(buildBreakdown(null, null)).toEqual({ today: none, week: none, month: none, byModel: [], unpriced: 0, cap: 0 });
  });

  it('counts the last 7 and 30 days and sorts models by cost', () => {
    const daily = { daily: Array.from({ length: 40 }, () => ({ totalCost: 2, input: 10, output: 1 })) };
    const today = {
      totals: { totalCost: 3, input: 5, cacheRead: 5, output: 1, missingCostEntries: 2 },
      aggregates: { byModel: [{ model: 'a', totals: { totalCost: 1 } }, { model: 'b', totals: { totalCost: 2 } }] },
    };
    const r = buildBreakdown(today, daily, 5);
    expect([r.today.cost, r.week.cost, r.month.cost]).toEqual([3, 14, 60]);
    expect(r.today.tokensIn).toBe(10);
    expect(r.byModel.map((m) => m.model)).toEqual(['b', 'a']);
    expect([r.unpriced, r.cap]).toEqual([2, 5]);
  });
});

describe('daily limit', () => {
  it('comes from the setting first, then the environment', () => {
    expect(getDailyCap()).toBe(0);
    process.env.TITHE_CAP_USD = '8';
    expect(getDailyCap()).toBe(8);
    DB.upsertSetting('titheCap', '3');
    expect(getDailyCap()).toBe(3);
    DB.upsertSetting('titheCap', '0');
    expect(getDailyCap()).toBe(0);
  });

  it('raises each alert once a day', () => {
    const count = () => DB.getActiveAlerts().length;
    expect(checkDailyCap(1, 10)).toBeNull();
    expect(checkDailyCap(100, 0)).toBeNull();
    expect(count()).toBe(0);
    expect(checkDailyCap(8, 10)).toBe('warning');
    expect(checkDailyCap(9, 10)).toBe('warning');
    expect(count()).toBe(1);
    expect(checkDailyCap(10, 10)).toBe('exceeded');
    expect(checkDailyCap(11, 10)).toBe('exceeded');
    expect(count()).toBe(2);
  });

  it('starts again at midnight', () => {
    const seen = [];
    checkDailyCap(10, 10, { alert: (_type, _msg, { since }) => seen.push(since), now: Date.parse('2026-03-10T15:07:00Z') });
    expect(seen[0]).toBeGreaterThanOrEqual(Date.parse('2026-03-10T00:00:00Z'));
    expect(seen[0]).toBeLessThan(Date.parse('2026-03-10T00:16:00Z'));
  });
});
