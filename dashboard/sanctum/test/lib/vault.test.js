import { describe, expect, it } from 'vitest';
import { chunkNote, extractWikilinks, noteFilter, parseFrontmatter, toRows, topFolder } from '../../lib/vault.js';
import { createLinkResolver } from '../../routes/vault.js';
import { parseEnv } from '../../lib/env.js';
import { csvEscape } from '../../lib/csv.js';

describe('chunkNote', () => {
  it('keeps a short note whole', () => {
    expect(chunkNote('a.md', '# Title\ntext')).toEqual(['[a.md] Title: # Title\ntext']);
    expect(chunkNote('a.md', '  \n')).toEqual([]);
  });

  it('splits long notes by heading and loses no text', () => {
    const words = Array.from({ length: 900 }, (_, i) => `word${i}`).join(' ');
    const chunks = chunkNote('dir/b.md', `# Title\n\n## Part\n\n${words}`);
    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks.every((c) => c.startsWith('[dir/b.md] Title') && c.length < 1600)).toBe(true);
    for (const w of ['word0', 'word450', 'word899']) expect(chunks.some((c) => new RegExp(`${w}\\b`).test(c))).toBe(true);
  });
});

describe('index rows', () => {
  it('belong to the agent and can be found again by path', () => {
    const [row] = toRows("entities/o'brien.md", ["[entities/o'brien.md] x: y"], [[0.1]]);
    expect(row).toMatchObject({ agentId: 'main', category: 'entity', importance: 0.9, vector: [0.1] });
    expect(noteFilter("entities/o'brien.md")).toBe("agentId = 'main' AND substr(text, 1, 22) = '[entities/o''brien.md] '");
  });
});

describe('note parsing', () => {
  it('reads frontmatter, folders and links', () => {
    expect(parseFrontmatter('---\r\ntags: [a, b]\r\ntype: person\r\n---\r\n')).toEqual({ tags: ['a', 'b'], type: 'person' });
    expect([topFolder('a.md'), topFolder('x/y/a.md')]).toEqual(['root', 'x']);
    expect(extractWikilinks('[[One]] [[two|label]] [[Three#part]]')).toEqual(['One', 'two', 'Three']);
  });

  it('matches links by file name, title and alias, and nothing similar', () => {
    const resolve = createLinkResolver([
      { rel: 'people/anna-b.md', title: 'Anna Berg', aliases: ['AB'] },
      { rel: 'a.md', title: null, aliases: [] },
    ]);
    expect(['Anna B', 'anna-b', 'Anna Berg', 'ab'].map(resolve)).toEqual(Array(4).fill('people/anna-b.md'));
    expect(resolve('Anna')).toBeNull();
  });
});

describe('small helpers', () => {
  it('parses .env files the way systemd does', () => {
    expect(parseEnv('# c\nA=1\r\nexport B="two words"\nC=\'x\'\nD=a=b\nnonsense\n')).toEqual({ A: '1', B: 'two words', C: 'x', D: 'a=b' });
  });

  it('escapes CSV values', () => {
    expect(['plain', 'a,b', 'q"q', 'x\ry', '=1+1', '@x', -5, null].map(csvEscape)).toEqual(['plain', '"a,b"', '"q""q"', '"x\ry"', "'=1+1", "'@x", '-5', '']);
  });
});
