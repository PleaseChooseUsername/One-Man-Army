// ─── Vault: workspace markdown files and their search index ─────────────────

import { readFile, readdir } from 'fs/promises';
import { basename, extname, join, relative } from 'path';
import { randomUUID } from 'crypto';
import { AGENT, EMBED_MODEL, LANCEDB_PATH, OLLAMA_URL, WORKSPACE_PATH } from './env.js';
import { UserError } from './validate.js';

export const SKIP_DIRS = new Set(['.git', '.obsidian', '.openclaw', '.clawhub', 'node_modules', 'attachments', '__pycache__']);

/** All markdown files under the workspace, as paths with forward slashes. */
export async function listMarkdown(root = WORKSPACE_PATH) {
  const found = [];
  async function scan(dir) {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) await scan(full);
      } else if (entry.isFile() && extname(entry.name) === '.md') {
        found.push(relative(root, full).replace(/\\/g, '/'));
      }
    }
  }
  await scan(root);
  return found;
}

export const readNote = (rel, root = WORKSPACE_PATH) => readFile(join(root, rel), 'utf-8');

export function parseFrontmatter(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};
  const fm = {};
  for (const line of match[1].split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim();
    const raw = line.slice(colon + 1).trim();
    fm[key] = raw.startsWith('[') && raw.endsWith(']')
      ? raw.slice(1, -1).split(',').map((s) => s.trim()).filter(Boolean)
      : raw;
  }
  return fm;
}

export function extractFirstHeading(content) {
  return content.match(/^#{1,6}\s+(.+)$/m)?.[1].trim() || null;
}

export function extractWikilinks(content) {
  return [...content.matchAll(/\[\[([^\]|#]+?)(?:[#|][^\]]*?)?\]\]/g)].map((m) => m[1].trim());
}

export function topFolder(relPath) {
  const parts = relPath.split('/');
  return parts.length > 1 ? parts[0] : 'root';
}

// ─── Chunking ───────────────────────────────────────────

const MAX_CHUNK = 1500;

function splitLong(text) {
  const parts = [];
  let rest = text;
  while (rest.length > MAX_CHUNK) {
    const at = Math.max(rest.lastIndexOf('\n', MAX_CHUNK), rest.lastIndexOf(' ', MAX_CHUNK));
    const cut = at > MAX_CHUNK / 2 ? at : MAX_CHUNK;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}

/** Split a note into pieces small enough to embed. Each starts with "[path] ". */
export function chunkNote(rel, content) {
  const title = extractFirstHeading(content) || basename(rel, '.md');
  const body = content.trim();
  if (!body) return [];
  if (body.length <= 1200) return [`[${rel}] ${title}: ${body}`];
  const chunks = [];
  for (const section of body.split(/^(?=#{1,3}\s)/m)) {
    const text = section.trim();
    if (text.length < 30) continue;
    const heading = text.match(/^#{1,3}\s+(.+)$/m)?.[1].trim();
    const label = heading && heading !== title ? `${title} > ${heading}` : title;
    for (const part of splitLong(text)) chunks.push(`[${rel}] ${label}: ${part}`);
  }
  return chunks;
}

// ─── Embeddings ─────────────────────────────────────────

export async function embed(texts) {
  const out = [];
  for (let i = 0; i < texts.length; i += 32) {
    let res;
    try {
      res = await fetch(`${OLLAMA_URL}/api/embed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: EMBED_MODEL, input: texts.slice(i, i + 32) }),
        signal: AbortSignal.timeout(120_000),
      });
    } catch {
      throw new UserError(`Can't reach Ollama at ${OLLAMA_URL}`, 503);
    }
    if (!res.ok) throw new UserError(`Ollama could not embed the text (${res.status}). Is "${EMBED_MODEL}" pulled?`, 503);
    out.push(...(await res.json()).embeddings);
  }
  return out;
}

// ─── LanceDB (optional) ─────────────────────────────────
// The index lives in the `memories` table of OpenClaw's memory-lancedb plugin, so
// agents find vault notes with their normal memory search. That table also holds
// the agents' own memories: only rows written here may ever be deleted.

const TABLE = 'memories';

async function openDb() {
  let lance;
  try {
    lance = await import(process.env.LANCEDB_MODULE || '@lancedb/lancedb');
  } catch {
    throw new UserError('Semantic search needs LanceDB. Run: npm install @lancedb/lancedb', 503);
  }
  return lance.connect(LANCEDB_PATH);
}

/** The memories table, or null if there is none yet. */
export async function openTable() {
  const db = await openDb();
  if (!(await db.tableNames()).includes(TABLE)) return null;
  const table = await db.openTable(TABLE);
  const columns = (await table.schema()).fields.map((f) => f.name);
  if (!columns.includes('agentId')) {
    throw new UserError('The memory table is from an older OpenClaw. Run "openclaw doctor --fix" first.', 409);
  }
  return table;
}

const sqlString = (s) => `'${s.replace(/'/g, "''")}'`;
const ownRows = () => `agentId = ${sqlString(AGENT)}`;

/** Matches every row this index wrote for one note, and nothing else. */
export function noteFilter(rel) {
  const prefix = `[${rel}] `;
  return `${ownRows()} AND substr(text, 1, ${[...prefix].length}) = ${sqlString(prefix)}`;
}

export function toRows(rel, chunks, vectors) {
  const folder = topFolder(rel);
  return chunks.map((text, i) => ({
    id: randomUUID(),
    text,
    vector: vectors[i],
    importance: folder === 'entities' ? 0.9 : folder === 'skills' ? 0.4 : 0.7,
    category: folder === 'entities' ? 'entity' : folder === 'memory' ? 'fact' : 'other',
    createdAt: Date.now(),
    agentId: AGENT,
  }));
}

/** Paths of notes that have rows in the index. */
async function indexedNotes(table) {
  const rows = await table.query().where(`${ownRows()} AND text LIKE '[%.md] %'`).select(['text']).toArray();
  return new Set(rows.map((r) => r.text.match(/^\[([^\n]+?\.md)\] /)?.[1]).filter(Boolean));
}

/** Replace the rows of one note. With content null (file deleted) the rows are removed. */
export async function indexNote(rel, content) {
  const chunks = content === null ? [] : chunkNote(rel, content);
  const vectors = chunks.length ? await embed(chunks) : []; // first: if it fails, the old rows stay
  const table = await openTable();
  if (!table) {
    if (chunks.length) await (await openDb()).createTable(TABLE, toRows(rel, chunks, vectors));
    return chunks.length;
  }
  await table.delete(noteFilter(rel));
  if (chunks.length) await table.add(toRows(rel, chunks, vectors));
  return chunks.length;
}

/** Index every note and remove rows of notes that are gone. */
export async function reindexVault({ root = WORKSPACE_PATH, dryRun = false, onProgress = () => {} } = {}) {
  const notes = await listMarkdown(root);
  const summary = { files: notes.length, chunks: 0, removed: 0, failed: [] };

  for (const [i, rel] of notes.entries()) {
    try {
      const content = await readNote(rel, root);
      summary.chunks += dryRun ? chunkNote(rel, content).length : await indexNote(rel, content);
    } catch (err) {
      if (err.status === 503 || err.status === 409) throw err; // Ollama or LanceDB missing: every file would fail
      summary.failed.push({ path: rel, error: err.message });
    }
    onProgress(i + 1, notes.length);
  }

  // An empty scan more likely means a wrong path than a wiped workspace.
  const table = dryRun || !notes.length ? null : await openTable();
  if (table) {
    const present = new Set(notes);
    for (const rel of await indexedNotes(table)) {
      if (present.has(rel)) continue;
      await table.delete(noteFilter(rel));
      summary.removed++;
    }
  }
  return summary;
}

export async function semanticSearch(query, limit = 5) {
  const table = await openTable();
  if (!table) throw new UserError('Nothing is indexed yet. Run a reindex first.', 503);
  const [vector] = await embed([query]);
  const rows = await table.vectorSearch(vector).where(ownRows()).limit(limit).toArray();
  return rows.map((r) => ({
    text: r.text,
    category: r.category,
    importance: r.importance,
    distance: r._distance,
    createdAt: Number(r.createdAt),
  }));
}
