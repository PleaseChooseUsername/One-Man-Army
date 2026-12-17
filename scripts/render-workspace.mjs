#!/usr/bin/env node
/**
 * Copy the workspace template and fill in its {{PLACEHOLDERS}}.
 * Existing files are never overwritten. setup.sh calls this with the answers in
 * the environment.
 *
 * Usage: COMPANY=… FOUNDER=… node scripts/render-workspace.mjs <target directory>
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join, relative, resolve } from 'path';
import { fileURLToPath } from 'url';

const SOURCE = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'workspace');

const DEFAULTS = {
  FOUNDER_TZ: 'UTC', COMPANY_DOMAIN: 'example.com',
  COS_NAME: 'Sophie', CTO_NAME: 'Daniel', CFO_NAME: 'Alex', CMO_NAME: 'Vanessa',
  COO_NAME: 'James', GROWTH_NAME: 'Elena', HEALTH_NAME: 'Wendy',
};

/** All placeholder values. Throws if a required answer is missing. */
export function buildValues(env) {
  const values = {};
  for (const key of ['COMPANY', 'FOUNDER', ...Object.keys(DEFAULTS)]) {
    values[key] = (env[key] || '').trim() || DEFAULTS[key];
    if (!values[key]) throw new Error(`${key} is required`);
  }
  for (const key of Object.keys(DEFAULTS).filter((k) => k.endsWith('_NAME'))) {
    values[`${key}_LOWER`] = mailbox(values[key], key.replace('_NAME', '').toLowerCase());
  }
  values.COS_EMAIL = `${values.COS_NAME_LOWER}@${values.COMPANY_DOMAIN}`;

  const health = /^y/i.test(env.INCLUDE_HEALTH || '');
  const name = cell(values.HEALTH_NAME);
  values.HEALTH_ADVISOR_ROW = health ? `| Health Advisor | ${name} | health, self-dev | RESTRICTED | Opus |` : null;
  values.HEALTH_ADVISOR_ROSTER_ROW = health
    ? `| 7 | \`health-advisor\` | ${name} | Health & Wellness Advisor | health, self-dev | RESTRICTED | Opus | Active |` : null;
  return values;
}

/** The part of an email address before the @: "Mary Ann" → mary.ann, "Zoë" → zoe. */
function mailbox(name, fallback) {
  const plain = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return plain.replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '') || fallback;
}

const cell = (text) => text.replace(/\|/g, '\\|'); // a bare | would start a new table column

/** Fill in one file. A line that holds only a placeholder without a value is left out. */
export function render(text, values) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const alone = line.match(/^\{\{([A-Z_]+)\}\}$/)?.[1];
    if (alone && values[alone] === null) continue;
    const inTable = line.trimStart().startsWith('|');
    out.push(line.replace(/\{\{([A-Z_]+)\}\}/g, (match, key) => {
      const value = values[key];
      if (value === undefined || value === null) return match;
      return inTable ? cell(value) : value;
    }));
  }
  return out.join('\n');
}

export function renderWorkspace(target, env, log = console.log) {
  const values = buildValues(env);
  const copied = [];
  const entries = readdirSync(SOURCE, { recursive: true, withFileTypes: true });
  mkdirSync(target, { recursive: true });

  for (const entry of entries) {
    const from = join(entry.parentPath, entry.name);
    const rel = relative(SOURCE, from).replace(/\\/g, '/');
    const to = join(target, rel);
    if (entry.isDirectory()) { mkdirSync(to, { recursive: true }); continue; }
    if (entry.name !== '.gitkeep' && !entry.name.endsWith('.md')) continue;
    if (rel === 'agents/health-advisor.md' && !values.HEALTH_ADVISOR_ROW) continue;
    if (existsSync(to)) {
      if (entry.name !== '.gitkeep') log(`  kept    ${rel} (already there)`);
      continue;
    }
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, render(readFileSync(from, 'utf-8'), values));
    if (entry.name !== '.gitkeep') { copied.push(rel); log(`  created ${rel}`); }
  }
  return copied;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = process.argv[2];
  if (!target) { console.error('Usage: render-workspace.mjs <target directory>'); process.exit(2); }
  try {
    const files = renderWorkspace(resolve(target), process.env);
    console.log(`\n${files.length} files created in ${resolve(target)}`);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}
