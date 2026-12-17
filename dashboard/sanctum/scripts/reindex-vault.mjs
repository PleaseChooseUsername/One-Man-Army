#!/usr/bin/env node
/**
 * Index every workspace markdown file for semantic search (Ollama + LanceDB).
 * Only rows of vault notes are replaced; the agents' own memories stay.
 *
 * Usage: node scripts/reindex-vault.mjs [--dry-run]
 */
import { AGENT, EMBED_MODEL, LANCEDB_PATH, OLLAMA_URL, WORKSPACE_PATH } from '../lib/env.js';
import { reindexVault } from '../lib/vault.js';

const dryRun = process.argv.includes('--dry-run');

console.log(`Workspace: ${WORKSPACE_PATH}`);
console.log(`LanceDB:   ${LANCEDB_PATH} (agent: ${AGENT})`);
console.log(`Ollama:    ${OLLAMA_URL} / ${EMBED_MODEL}`);
console.log(dryRun ? 'Dry run:   nothing is written\n' : '');

try {
  const result = await reindexVault({
    dryRun,
    onProgress: (done, total) => { if (done % 25 === 0 || done === total) console.log(`  ${done}/${total} files`); },
  });
  console.log(`\n${dryRun ? 'Would index' : 'Indexed'} ${result.chunks} chunks from ${result.files} files` +
    (result.removed ? `, removed ${result.removed} deleted notes` : ''));
  for (const f of result.failed) console.warn(`  Failed: ${f.path}: ${f.error}`);
  process.exitCode = result.failed.length ? 1 : 0;
} catch (err) {
  console.error(`Failed: ${err.message}`);
  process.exitCode = 1;
}
