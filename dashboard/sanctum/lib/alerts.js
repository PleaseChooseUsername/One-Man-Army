import * as DB from './db.js';
import { broadcast } from './sse.js';

/**
 * Store an alert and push it to connected dashboards.
 * With `since`, nothing happens if the same type was already raised after that time.
 */
export function raiseAlert(type, message, { since } = {}) {
  if (since !== undefined && DB.hasAlertSince(type, since)) return null;
  const alert = DB.addAlert(type, message);
  broadcast('alert', alert);
  return alert;
}
