/**
 * Every audit event type the i18n/FX code emits must be registered by migration 93: the
 * platform trigger trg_validate_audit_event_type rejects unregistered types, which made
 * saving a language/currency preference fail (500) against a real schema.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

const ROOT = join(__dirname, '../..');
const MIGRATION = readFileSync(join(ROOT, '../../db_migrations/93_i18n_fx_foundation.sql'), 'utf8');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap(f => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
  });
}

const DIRS = ['domains/localization', 'domains/fx', 'shared/i18nfx'].map(d => join(ROOT, d));
const emitted = new Set<string>();
for (const f of DIRS.flatMap(files)) {
  for (const m of readFileSync(f, 'utf8').matchAll(/event_type:\s*'([a-z_.]+)'/g)) emitted.add(m[1]);
}

describe('i18n/FX audit event types', () => {
  it('finds the emitted types (sanity)', () => {
    expect(emitted.has('preference.updated')).toBe(true);
    expect(emitted.size).toBeGreaterThanOrEqual(10);
  });

  it.each([...emitted].sort())('%s is registered in migration 93', (type) => {
    expect(MIGRATION).toContain(`('${type}', `);
  });

  it('re-applying the migration reactivates types a rollback deactivated', () => {
    expect(MIGRATION).toMatch(/ON CONFLICT \(event_type\) DO UPDATE SET is_active = true/);
  });
});
