import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { expect, it } from 'vitest';
import { buildValues, render, renderWorkspace } from '../../../../scripts/render-workspace.mjs';

const base = { COMPANY: 'R&D / Co | \\1 $& "x"', FOUNDER: "O'Brien" };

it('fills in every placeholder and keeps special characters', () => {
  const dir = mkdtempSync(join(tmpdir(), 'workspace-'));
  renderWorkspace(dir, { ...base, INCLUDE_HEALTH: 'y' }, () => {});
  for (const file of readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.md'))) {
    expect([file, readFileSync(join(dir, file), 'utf-8').match(/\{\{[A-Z_]+\}\}/g)]).toEqual([file, null]);
  }
  expect(readFileSync(join(dir, 'SOUL.md'), 'utf-8')).toContain(base.COMPANY);

  writeFileSync(join(dir, 'SOUL.md'), 'mine');
  expect(renderWorkspace(dir, base, () => {})).toEqual([]);
  expect(readFileSync(join(dir, 'SOUL.md'), 'utf-8')).toBe('mine');
});

it('leaves out the Health Advisor unless it is wanted', () => {
  const dir = mkdtempSync(join(tmpdir(), 'workspace-'));
  renderWorkspace(dir, base, () => {});
  expect(existsSync(join(dir, 'agents', 'health-advisor.md'))).toBe(false);
  expect(readFileSync(join(dir, 'agents', 'README.md'), 'utf-8')).not.toContain('HEALTH_');
});

it('builds usable addresses and table cells', () => {
  const values = buildValues({ ...base, COS_NAME: 'Mary Ann', CFO_NAME: 'Zoë', CMO_NAME: '李', COO_NAME: 'A|B', COMPANY_DOMAIN: 'acme.example' });
  expect([values.COS_EMAIL, values.CFO_NAME_LOWER, values.CMO_NAME_LOWER]).toEqual(['mary.ann@acme.example', 'zoe', 'cmo']);
  expect(render('| {{COO_NAME}} |\n{{COO_NAME}}', values)).toBe('| A\\|B |\nA|B');
  expect(() => buildValues({ COMPANY: 'x' })).toThrow('FOUNDER is required');
});
