import { existsSync, watch } from 'fs';
import { WORKSPACE_PATH } from './env.js';
import { SKIP_DIRS, indexNote, readNote } from './vault.js';

const DEBOUNCE_MS = 5000; // wait until editing has paused
const pending = new Map(); // path -> timeout
let queue = Promise.resolve(); // one note at a time

async function update(rel) {
  let content = null;
  try {
    content = await readNote(rel);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err; // deleted: remove it from the index
  }
  const chunks = await indexNote(rel, content);
  console.log(`[vault-watch] ${rel}: ${content === null ? 'removed' : `${chunks} chunks`}`);
}

/** Keep the semantic index up to date while notes change. Off unless VAULT_INDEX=1. */
export function startVaultWatcher() {
  if (process.env.VAULT_INDEX !== '1') return null;
  if (!existsSync(WORKSPACE_PATH)) {
    console.warn(`   Vault index: workspace not found (${WORKSPACE_PATH})`);
    return null;
  }
  try {
    const watcher = watch(WORKSPACE_PATH, { recursive: true }, (_event, filename) => {
      if (!filename || !filename.endsWith('.md')) return;
      const rel = filename.replace(/\\/g, '/');
      if (rel.split('/').some((part) => SKIP_DIRS.has(part))) return;
      clearTimeout(pending.get(rel));
      pending.set(rel, setTimeout(() => {
        pending.delete(rel);
        queue = queue.then(() => update(rel)).catch((err) => console.warn(`[vault-watch] ${rel}: ${err.message}`));
      }, DEBOUNCE_MS));
    });
    watcher.on('error', (err) => console.warn(`[vault-watch] ${err.message}`));
    console.log('   Vault index: watching for changes');
    return watcher;
  } catch (err) {
    console.warn(`   Vault index: can't watch the workspace (${err.message})`);
    return null;
  }
}
