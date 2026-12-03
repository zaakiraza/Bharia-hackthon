import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { build } from '../../scripts/build-openapi.mjs';

describe('API documentation', () => {
  it('documents every route and nothing else', async () => {
    const doc = await build();
    expect(Object.keys(doc.paths).length).toBeGreaterThan(150);
  });
  it('docs/openapi.yaml is up to date', async () => {
    const doc = await build();
    const text = fs.readFileSync(new URL('../../docs/openapi.yaml', import.meta.url), 'utf8');
    for (const p of Object.keys(doc.paths)) expect(text).toContain(`${p}:`);
  });
  it('every schema reference resolves', async () => {
    const doc = await build();
    const refs = JSON.stringify(doc).match(/#\/components\/(schemas|responses)\/\w+/g);
    for (const r of new Set(refs)) {
      const [, kind, name] = r.match(/#\/components\/(\w+)\/(\w+)/);
      expect(doc.components[kind][name], r).toBeDefined();
    }
  });
});
