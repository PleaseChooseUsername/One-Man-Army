import * as OC from './openclaw.js';
import * as Vitals from './vitals.js';
import * as Spend from './spend.js';
import * as SSE from './sse.js';
import * as DB from './db.js';

// Each gateway question starts an OpenClaw process and takes a few seconds, so
// these run only while somebody has the dashboard open.
const SYSTEM_MS = 5_000;
const SESSIONS_MS = 15_000;
const CRONS_MS = 30_000;
const SPEND_MS = 60_000;
const SPEND_IDLE_MS = 10 * 60_000; // nobody watching: still needed for limit alerts

const timers = new Map(); // name -> timeout
let running = false;
const reported = new Set();

/** Log a failure once, and again only after it worked in between. */
async function attempt(name, fn) {
  try {
    await fn();
    reported.delete(name);
  } catch (err) {
    if (!reported.has(name)) console.error(`[poll] ${name}: ${err.message}`);
    reported.add(name);
  }
}

async function pollSystem() {
  if (!SSE.clientCount()) return;
  const [vitals, orBalance, providerHealth] = await Promise.all([
    Vitals.getVitals(), OC.getOpenRouterBalance(), OC.getProviderHealth(),
  ]);
  SSE.broadcast('system.update', { vitals, orBalance, providerHealth, gateway: OC.getGatewayState(), timestamp: Date.now() });
}

async function pollSessions() {
  if (SSE.clientCount()) SSE.broadcast('session.update', await OC.getSessions());
}

async function pollCrons() {
  if (SSE.clientCount()) SSE.broadcast('cron.update', await OC.getCrons());
}

let lastSpend = 0;
async function pollSpend() {
  const watched = SSE.clientCount() > 0;
  if (!watched && (Spend.getDailyCap() <= 0 || Date.now() - lastSpend < SPEND_IDLE_MS)) return;
  lastSpend = Date.now();
  const spend = await Spend.getSpendBreakdown();
  Spend.checkDailyCap(spend.today.cost, spend.cap);
  SSE.broadcast('cost.update', spend);
}

/** Run fn, wait, repeat. The wait starts when fn is done, so runs never pile up. */
function loop(name, fn, ms) {
  const tick = async () => {
    await attempt(name, fn);
    if (running) timers.set(name, setTimeout(tick, ms));
  };
  tick();
}

export function startPolling() {
  if (running) return;
  running = true;
  loop('system', pollSystem, SYSTEM_MS);
  loop('sessions', pollSessions, SESSIONS_MS);
  loop('crons', pollCrons, CRONS_MS);
  loop('spend', pollSpend, SPEND_MS);
  loop('heartbeat', async () => SSE.heartbeat(), 30_000);
  loop('cleanup', async () => DB.cleanExpiredSessions(), 60 * 60_000);
}

export function stopPolling() {
  running = false;
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
}
