/**
 * Regression tests for the two approved, scoped security fixes:
 *  1. review-queue createItem no longer trusts a client-supplied workspace_id
 *  2. checkAiTokenQuota is mounted on the AI generation routes
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

vi.mock('../../shared/supabase', () => ({ supabaseAdmin: {}, supabase: {} }));
vi.mock('../../services/auditTrail.service', () => ({ createAuditEvent: vi.fn().mockResolvedValue({}) }));
vi.mock('../../services/reviewQueue.service', () => ({ createReviewItem: vi.fn() }));
vi.mock('../../services/validationDesk.service', () => ({}));
vi.mock('../../services/reviewEvidence.service', () => ({}));

import * as reviewQueueService from '../../services/reviewQueue.service';
import { createItem } from '../../domains/governance/reviewQueueController';

function res() {
  const r: any = { statusCode: 200 };
  r.status = vi.fn((c: number) => { r.statusCode = c; return r; });
  r.json = vi.fn((b: unknown) => { r.body = b; return r; });
  return r;
}

beforeEach(() => vi.clearAllMocks());

describe('review queue tenant isolation', () => {
  it('rejects a body workspace_id that differs from the session workspace', async () => {
    const r = res();
    await createItem({ user: { id: 'u1', workspace_id: 'ws-A', role: 'ADMIN' }, body: { workspace_id: 'ws-B', item_type: 'CONTENT', title: 't' } } as any, r, vi.fn());
    expect(r.statusCode).toBe(403);
    expect(reviewQueueService.createReviewItem).not.toHaveBeenCalled();
  });

  it('always writes the session workspace', async () => {
    (reviewQueueService.createReviewItem as any).mockResolvedValue({ id: 'i1' });
    const r = res();
    await createItem({ user: { id: 'u1', workspace_id: 'ws-A', role: 'ADMIN' }, body: { item_type: 'CONTENT', title: 't' } } as any, r, vi.fn());
    expect((reviewQueueService.createReviewItem as any).mock.calls[0][0].workspace_id).toBe('ws-A');
  });
});

describe('AI token quota is enforced on AI generation routes', () => {
  const server = readFileSync(join(__dirname, '../../server.ts'), 'utf8');
  it.each([
    "/api/v1/ai/generate'",
    "/api/v1/ai/generate-ad-copy'",
    "/api/v1/ai/analyze-image'",
    "/api/v1/inbox/messages/:id/reply/generate'",
  ])('%s includes checkAiTokenQuota before its handler', route => {
    const line = server.split('\n').find(l => l.includes(route) && l.startsWith('app.post'));
    expect(line).toBeDefined();
    expect(line).toContain('checkAiTokenQuota');
  });
});
