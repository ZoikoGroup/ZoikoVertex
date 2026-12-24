import { describe, it, expect, vi, beforeEach } from 'vitest';

// A scheduled post's workflow instance (Active Workflows on the Workflows page)
// says it is scheduled and in which zone, and moves to completed / failed /
// cancelled when the scheduler publishes, fails or the user cancels the post.

vi.mock('../../shared/supabase', () => import('../helpers/supabaseMock'));
vi.mock('../../shared/databaseLogger', () => ({ logToDatabase: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../domains/channels/executionService', () => ({ ExecutionService: { publishIntent: vi.fn() } }));
vi.mock('../../services/evidenceVault.service', () => ({ preserveEvidence: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../domains/monitoring/usageController', () => ({ trackUsage: vi.fn() }));
vi.mock('../../shared/ai/aiRouter', () => ({ aiCompletion: vi.fn(), aiConfigured: vi.fn(() => false) }));
vi.mock('../../modules/prompts/GovernedModelGate', () => ({ GovernedModelGate: {} }));

import { setFixtures, mockState } from '../helpers/supabaseMock';
import { enrichPublishInstance, syncPublishWorkflowStatus } from '../../services/workflowPublishLink.service';
import { publishPost } from '../../workers/schedulerWorker';
import { cancelScheduledPost } from '../../domains/campaigns/schedulerController';
import { ExecutionService } from '../../domains/channels/executionService';

const POST = '7d1c2c1e-1111-4a5b-9c1d-000000000001';
const OTHER = '7d1c2c1e-1111-4a5b-9c1d-000000000002';

const meta = (postId: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ src: 'publish_hub', post_id: postId, platform: 'instagram', excerpt: 'x', scheduled: true, check: { verdict: 'safe' }, ...extra });

const instance = (id: string, postId: string, extra: Record<string, unknown> = {}) => ({
  id,
  status: 'pending',
  trigger_type: 'schedule',
  trigger_source: meta(postId, { timezone: 'America/New_York' }),
  due_at: '2026-12-24T05:15:00.000Z',
  completed_at: null,
  ...extra,
});

const instances = () => mockState.fixtures.workflow_instances as any[];

describe('enrichPublishInstance for scheduled posts', () => {
  it('marks the run as scheduled and returns the zone it was scheduled in', () => {
    const out = enrichPublishInstance(instance('wi-1', POST));
    expect(out).toMatchObject({ status: 'pending', scheduled: true, timezone: 'America/New_York' });
  });

  it('returns a null zone when none was stored, and scheduled false for Publish Now', () => {
    const now = enrichPublishInstance({ id: 'wi-2', status: 'completed', trigger_source: JSON.stringify({ src: 'publish_hub', post_id: OTHER, check: { verdict: 'safe' } }) });
    expect(now).toMatchObject({ scheduled: false, timezone: null });
  });

  it('keeps a scheduled post that ended as failed (not restored to pending)', () => {
    const out = enrichPublishInstance(instance('wi-3', POST, { status: 'failed', completed_at: '2026-12-24T05:16:00.000Z' }));
    expect(out.status).toBe('failed');
  });

  it('still restores a safe scheduled post swept to failed without an end time', () => {
    const out = enrichPublishInstance(instance('wi-4', POST, { status: 'failed' }));
    expect(out.status).toBe('pending');
  });
});

describe('syncPublishWorkflowStatus', () => {
  beforeEach(() => {
    setFixtures({
      workflow_instances: [
        instance('wi-1', POST),
        // Mentions POST in its text but belongs to another post.
        instance('wi-2', OTHER, { trigger_source: meta(OTHER, { excerpt: `see ${POST}` }) }),
      ],
    });
  });

  it('moves only the post’s own run, stamping the end time for a final state', async () => {
    await syncPublishWorkflowStatus(POST, 'completed');
    expect(instances()[0]).toMatchObject({ status: 'completed' });
    expect(instances()[0].completed_at).toBeTruthy();
    expect(instances()[1]).toMatchObject({ status: 'pending', completed_at: null });
  });
});

describe('scheduler moves the run with the post', () => {
  const due = () => ({ id: POST, platform: 'instagram', content: 'c', media_url: null, workspace_id: 'ws-1', scheduled_time: new Date().toISOString() });

  beforeEach(() => {
    vi.mocked(ExecutionService.publishIntent).mockReset();
    setFixtures({
      workflow_instances: [instance('wi-1', POST)],
      scheduled_posts: [{ ...due(), status: 'SCHEDULED' }],
      scheduler_jobs: [{ post_id: POST, execution_status: 'PENDING', retry_count: 0 }],
    });
  });

  it('published -> completed', async () => {
    vi.mocked(ExecutionService.publishIntent).mockResolvedValueOnce(undefined as any);
    await publishPost(due());
    expect(instances()[0].status).toBe('completed');
  });

  it('retry -> still pending', async () => {
    vi.mocked(ExecutionService.publishIntent).mockRejectedValueOnce(new Error('timeout'));
    await publishPost(due());
    expect(instances()[0].status).toBe('pending');
  });

  it('last retry failed -> failed', async () => {
    mockState.fixtures.scheduler_jobs[0].retry_count = 3;
    vi.mocked(ExecutionService.publishIntent).mockRejectedValueOnce(new Error('timeout'));
    await publishPost(due());
    expect(instances()[0].status).toBe('failed');
  });

  it('expired -> failed', async () => {
    await publishPost({ ...due(), scheduled_time: new Date(Date.now() - 3 * 3_600_000).toISOString() });
    expect(instances()[0].status).toBe('failed');
  });

  it('cancelled by the user -> cancelled', async () => {
    const res: any = { statusCode: 0 };
    res.status = (c: number) => { res.statusCode = c; return res; };
    res.json = () => res;
    await cancelScheduledPost({ params: { id: POST }, body: {}, query: {}, user: { id: 'u-1', workspace_id: 'ws-1' } } as any, res, vi.fn());
    expect(res.statusCode).toBe(200);
    expect(instances()[0].status).toBe('cancelled');
  });
});
