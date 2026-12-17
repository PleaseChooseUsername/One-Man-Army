import { OPENCLAW_DIR, AGENT, SPEECH_BASE_URL } from './lib/env.js';
import { createApp } from './app.js';
import * as Auth from './lib/auth.js';
import { startPolling, stopPolling } from './lib/poller.js';
import { startVaultWatcher } from './lib/vault-watcher.js';
import { attachVoiceWebSocket } from './routes/voice.js';

const PORT = Number(process.env.SANCTUM_PORT || 7777);
const HOST = process.env.SANCTUM_HOST || '127.0.0.1';

const server = createApp().listen(PORT, HOST, () => {
  console.log('📊  Mission Control — Dashboard');
  console.log(`   Running on http://${HOST}:${PORT}`);
  console.log(`   OpenClaw:  ${OPENCLAW_DIR} (agent: ${AGENT})`);
  console.log(`   Voice:     ${SPEECH_BASE_URL ? 'on' : 'off (SPEECH_BASE_URL is not set)'}`);
  const setupToken = Auth.getSetupToken();
  if (setupToken) {
    console.log('\n   First-time setup: open the dashboard and enter this setup token:');
    console.log(`   ${setupToken}\n`);
  }
  startPolling();
  startVaultWatcher();
});

server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Set SANCTUM_PORT to another one.` : err);
  process.exit(1);
});

attachVoiceWebSocket(server, Auth.validateSession);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    stopPolling();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref(); // open event streams never close by themselves
  });
}
