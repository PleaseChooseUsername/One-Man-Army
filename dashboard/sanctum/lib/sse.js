// ─── SSE Broadcaster ────────────────────────────────────
// Keeps the connected dashboards and sends them events.

const clients = new Map(); // response -> check that its session is still valid

export function addClient(res, isValid = () => true) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(':ok\n\n');
  clients.set(res, isValid);
  res.on('close', () => clients.delete(res));
}

export function broadcast(eventType, data) {
  const payload = `event: ${eventType}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of clients.keys()) {
    try {
      client.write(payload);
    } catch {
      clients.delete(client);
    }
  }
}

/** Keep connections open, and end those whose session has been logged out. */
export function heartbeat() {
  for (const [client, isValid] of clients) {
    if (isValid()) continue;
    clients.delete(client);
    client.end();
  }
  broadcast('heartbeat', { ts: Date.now() });
}

export function clientCount() {
  return clients.size;
}
