import { describe, it, expect, vi, beforeEach } from 'vitest';

// POST /api/v1/drafts/bulk-delete — deletes only drafts the user may delete,
// in the user's workspace, in a single request; reports the rest.

const { db } = vi.hoisted(() => ({ db: { rows: [] as any[], deletedIds: [] as string[], deleteCalls: 0 } }));

vi.mock('../../shared/supabase', () => {
  const make = () => {
    const filters: Array<(r: any) => boolean> = [];
    let mode: 'select' | 'delete' = 'select';
    const qb: any = {
      select: () => qb,
      delete: () => { mode = 'delete'; return qb; },
      eq: (col: string, val: unknown) => { filters.push(r => r[col] === val); return qb; },
      in: (col: string, vals: unknown[]) => { filters.push(r => vals.includes(r[col])); return qb; },
      then: (res: any, rej: any) => {
        const match = db.rows.filter(r => filters.every(f => f(r)));
        if (mode === 'delete') {
          db.deleteCalls++;
          db.deletedIds.push(...match.map(r => r.id));
          db.rows = db.rows.filter(r => !match.includes(r));
          return Promise.resolve({ data: null, error: null }).then(res, rej);
        }
        return Promise.resolve({ data: match.map(r => ({ id: r.id, creator_id: r.creator_id, title: r.title ?? null, topic: r.topic ?? null })), error: null }).then(res, rej);
      },
    };
    return qb;
  };
  return { supabaseAdmin: { from: () => make() } };
});
const { audit } = vi.hoisted(() => ({ audit: vi.fn(async () => ({})) }));
vi.mock('../../services/auditTrail.service', () => ({ createAuditEvent: audit }));
vi.mock('../../shared/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { bulkDeleteDrafts } from '../../domains/agents/draftsController';

const WS = '11111111-1111-1111-1111-111111111111';
const OTHER_WS = '22222222-2222-2222-2222-222222222222';
const ME = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const SOMEONE = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;

function run(body: unknown, role = 'CREATOR') {
  const res: any = { statusCode: 200, body: null };
  res.status = (c: number) => { res.statusCode = c; return res; };
  res.json = (b: unknown) => { res.body = b; return res; };
  const next = vi.fn();
  return bulkDeleteDrafts({ body, user: { id: ME, workspace_id: WS, role, full_name: 'Alice' } } as any, res, next).then(() => ({ res, next }));
}

beforeEach(() => {
  audit.mockClear();
  db.deletedIds = []; db.deleteCalls = 0;
  db.rows = [
    { id: id(1), workspace_id: WS, creator_id: ME, title: 'Post A' },
    { id: id(2), workspace_id: WS, creator_id: ME, title: 'Post B' },
    { id: id(3), workspace_id: WS, creator_id: SOMEONE },
    { id: id(4), workspace_id: OTHER_WS, creator_id: ME },
  ];
});

describe('bulkDeleteDrafts', () => {
  it('deletes all selected own drafts in one delete call', async () => {
    const { res } = await run({ ids: [id(1), id(2)] });
    expect(res.statusCode).toBe(200);
    expect(res.body.deleted).toEqual([id(1), id(2)]);
    expect(res.body.skipped).toEqual([]);
    expect(db.deleteCalls).toBe(1);
  });

  it("skips other users' drafts for non-oversight roles and reports them", async () => {
    const { res } = await run({ ids: [id(1), id(3)] });
    expect(res.body.deleted).toEqual([id(1)]);
    expect(res.body.skipped).toEqual([{ id: id(3), reason: 'not_authorized' }]);
    expect(db.rows.some(r => r.id === id(3))).toBe(true);
  });

  it("oversight roles can delete other users' drafts", async () => {
    const { res } = await run({ ids: [id(1), id(3)] }, 'WORKSPACE_OWNER');
    expect(res.body.deleted.sort()).toEqual([id(1), id(3)]);
  });

  it('never touches drafts from another workspace', async () => {
    const { res } = await run({ ids: [id(4)] }, 'WORKSPACE_OWNER');
    expect(res.body.deleted).toEqual([]);
    expect(res.body.skipped).toEqual([{ id: id(4), reason: 'not_found' }]);
    expect(db.rows.some(r => r.id === id(4))).toBe(true);
    expect(db.deleteCalls).toBe(0);
  });

  it('validates the request', async () => {
    expect((await run({})).res.statusCode).toBe(400);
    expect((await run({ ids: [] })).res.statusCode).toBe(400);
    expect((await run({ ids: ['not-a-uuid', 42] })).res.statusCode).toBe(400);
    expect((await run({ ids: Array.from({ length: 501 }, (_, i) => id(1000 + i)) })).res.statusCode).toBe(400);
  });

  it('de-duplicates ids', async () => {
    const { res } = await run({ ids: [id(1), id(1)] });
    expect(res.body.deleted).toEqual([id(1)]);
  });
});

describe("bulk delete audit trail", () => {
  it("records one entry: who deleted how many drafts, listing each", async () => {
    await run({ ids: [id(1), id(2)] });
    expect(audit).toHaveBeenCalledTimes(1);
    const ev = audit.mock.calls[0][0];
    expect(ev.event_type).toBe("content.bulk_deleted");
    expect(ev.event_summary).toBe("Alice deleted 2 drafts from Drafts");
    expect(ev.actor).toMatchObject({ actor_id: ME, actor_name: "Alice" });
    expect(ev.related_objects).toEqual([{ type: "draft", id: id(1) }, { type: "draft", id: id(2) }]);
    expect(ev.change.previous_value).toEqual(["Post A", "Post B"]);
  });
  it("writes nothing when nothing was deleted", async () => {
    await run({ ids: [id(3)] });
    expect(audit).not.toHaveBeenCalled();
  });
});
