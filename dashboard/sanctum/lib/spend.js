import * as DB from './db.js';
import * as OC from './openclaw.js';
import { raiseAlert } from './alerts.js';

const sum = (rows) => rows.reduce((acc, r) => ({
  cost: acc.cost + (r.totalCost || 0),
  tokensIn: acc.tokensIn + (r.input || 0) + (r.cacheRead || 0) + (r.cacheWrite || 0),
  tokensOut: acc.tokensOut + (r.output || 0),
}), { cost: 0, tokensIn: 0, tokensOut: 0 });

const round = (t) => ({ ...t, cost: Math.round(t.cost * 10_000) / 10_000 });

/** Daily limit in USD: the dashboard setting first, then TITHE_CAP_USD. 0 means no limit. */
export function getDailyCap() {
  for (const raw of [DB.getSetting('titheCap'), process.env.TITHE_CAP_USD]) {
    const n = parseFloat(raw);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return 0;
}

/** Turn OpenClaw's usage reports into what the dashboard shows. */
export function buildBreakdown(today, daily, cap = 0) {
  const days = daily?.daily || [];
  const totals = today?.totals || {};
  const byModel = (today?.aggregates?.byModel || []).map((m) => {
    const t = sum([m.totals || {}]);
    return {
      model: m.model || 'unknown',
      provider: m.provider || 'unknown',
      cost_usd: t.cost,
      tokens_in: t.tokensIn,
      tokens_out: t.tokensOut,
      calls: m.count || 0,
    };
  }).filter((m) => m.cost_usd || m.tokens_in || m.tokens_out);
  return {
    today: round(sum([totals])),
    week: round(sum(days.slice(-7))),
    month: round(sum(days.slice(-30))),
    byModel: byModel.sort((a, b) => b.cost_usd - a.cost_usd),
    // Calls OpenClaw had no price for: the totals are then too low.
    unpriced: totals.missingCostEntries || 0,
    cap,
  };
}

export async function getSpendBreakdown() {
  const [today, daily] = await Promise.all([OC.getUsageToday(), OC.getUsageDaily(30)]);
  return buildBreakdown(today, daily, getDailyCap());
}

export async function getSpendHistory(days) {
  const data = await OC.getUsageDaily(days);
  return (data.daily || []).map((d) => {
    const t = sum([d]);
    return { date: d.date, cost_usd: t.cost, tokens_in: t.tokensIn, tokens_out: t.tokensOut };
  });
}

/** Raise one alert per day at 80% of the limit and one when it is reached. */
export function checkDailyCap(cost, cap = getDailyCap(), { alert = raiseAlert, now = Date.now() } = {}) {
  if (cap <= 0) return null;
  // Start of the current day in the dashboard's time zone.
  let since = now - 25 * 3600_000;
  const today = OC.localDate(now);
  while (OC.localDate(since) !== today) since += 15 * 60_000;

  const money = (n) => `$${n.toFixed(2)}`;
  if (cost >= cap) {
    alert('SPEND_CAP_EXCEEDED', `Today's spend ${money(cost)} reached the daily limit of ${money(cap)}`, { since });
    return 'exceeded';
  }
  if (cost >= cap * 0.8) {
    alert('SPEND_CAP_WARNING', `Today's spend ${money(cost)} is above 80% of the daily limit of ${money(cap)}`, { since });
    return 'warning';
  }
  return null;
}
