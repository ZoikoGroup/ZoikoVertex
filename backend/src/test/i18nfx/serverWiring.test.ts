/**
 * server.ts is compiled to CommonJS: imports become `require` calls in SOURCE ORDER, so an
 * import placed below a module-level use throws "Cannot access … before initialization" at
 * start-up (this happened to registerI18nFxRoutes). Type-checking does not catch it and the
 * unit tests never load server.ts, so check the order statically.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

const SRC = readFileSync(join(__dirname, '../../server.ts'), 'utf8');
const lines = SRC.split('\n');

function importLine(name: string): number {
  return lines.findIndex(l => /^import\s/.test(l) && new RegExp(`\\b${name}\\b`).test(l));
}

describe('server.ts wiring for i18n/FX', () => {
  it('imports registerI18nFxRoutes before the module-level call', () => {
    const imp = importLine('registerI18nFxRoutes');
    const call = lines.findIndex(l => /^registerI18nFxRoutes\(/.test(l));
    expect(imp).toBeGreaterThanOrEqual(0);
    expect(call).toBeGreaterThan(imp);
  });

  it('every identifier called at module level (column 0) is imported above that call', () => {
    const offenders: string[] = [];
    lines.forEach((l, i) => {
      const m = /^([A-Za-z_$][\w$]*)\(/.exec(l);
      if (!m) return;
      const imp = importLine(m[1]);
      if (imp > i) offenders.push(`${m[1]} used on line ${i + 1}, imported on line ${imp + 1}`);
    });
    expect(offenders).toEqual([]);
  });

  // The browser preflights cross-origin PATCHes; a header missing from allowedHeaders makes
  // every preference save fail with a CORS error (found in the authenticated browser test).
  it('CORS allows the i18n/FX contract headers and exposes the response markers', () => {
    const cfg = /app\.use\(cors\(\{([\s\S]*?)\n\}\)\);/.exec(SRC)?.[1] ?? '';
    const list = (key: string) => (new RegExp(`${key}:\\s*\\[([^\\]]*)\\]`).exec(cfg)?.[1] ?? '')
      .split(',').map(s => s.trim().replace(/^'|'$/g, '').toLowerCase()).filter(Boolean);
    expect(list('allowedHeaders')).toEqual(expect.arrayContaining(['if-match', 'idempotency-key', 'authorization', 'content-type']));
    expect(list('exposedHeaders')).toEqual(expect.arrayContaining(['etag', 'idempotent-replayed']));
  });
});
