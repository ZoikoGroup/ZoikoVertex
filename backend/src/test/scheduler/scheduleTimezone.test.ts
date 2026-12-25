import { describe, it, expect, vi, beforeEach } from 'vitest';

// The zone a post was scheduled in ("America/New_York") is sent by the Publish
// Hub, kept on the post's workflow record, and returned with Published Content
// so the Workflows page shows the post's own clock, not the viewer's.

vi.mock('../../shared/supabase', () => import('../helpers/supabaseMock'));
vi.mock('../../shared/databaseLogger', () => ({ logToDatabase: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../services/evidenceVault.service', () => ({ preserveEvidence: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../workers/schedulerWorker', () => ({ getSchedulerStats: vi.fn() }));
vi.mock('../../domains/monitoring/usageController', () => ({ trackUsage: vi.fn() }));
vi.mock('../../shared/ai/aiRouter', () => ({ aiCompletion: vi.fn(), aiConfigured: vi.fn(() => false) }));
vi.mock('../../modules/prompts/GovernedModelGate', () => ({ GovernedModelGate: {} }));
vi.mock('../../services/workflowPublishLink.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/workflowPublishLink.service')>();
  return { ...actual, linkPublishToWorkflow: vi.fn().mockResolvedValue('wi-1') };
});

import { setFixtures, mockState } from '../helpers/supabaseMock';
import { schedulePost } from '../../domains/campaigns/schedulerController';
import { getRecentPublishedContent, linkPublishToWorkflow } from '../../services/workflowPublishLink.service';

function makeRes() {
  const res: any = { statusCode: 0, body: undefined };
  res.status = (code: number) => { res.statusCode = code; return res; };
  res.json = (payload: unknown) => { res.body = payload; return res; };
  return res;
}

async function schedule(body: Record<string, unknown>) {
  const req = { body, params: {}, query: {}, user: { id: 'u-1' } } as any;
  const res = makeRes();
  const next = vi.fn();
  await schedulePost(req, res, next);
  return { res, next };
}

const BASE = {
  content: 'these are the posts of the zoiko domain',
  platform: 'instagram',
  scheduledTime: '2026-12-24T05:15:00.000Z',
};

describe('schedulePost timezone', () => {
  beforeEach(() => {
    vi.mocked(linkPublishToWorkflow).mockClear();
    setFixtures({
      workspace_members: [{ user_id: 'u-1', workspace_id: 'ws-1' }],
      scheduled_posts: [],
      scheduler_jobs: [],
    });
  });

  it('passes the chosen zone to the workflow link', async () => {
    const { res, next } = await schedule({ ...BASE, timezone: 'America/New_York' });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(201);
    expect(vi.mocked(linkPublishToWorkflow).mock.calls[0][0]).toMatchObject({ timezone: 'America/New_York' });
  });

  it('stores the legacy browser name under its current name', async () => {
    await schedule({ ...BASE, timezone: 'Asia/Calcutta' });
    expect(vi.mocked(linkPublishToWorkflow).mock.calls[0][0]).toMatchObject({ timezone: 'Asia/Kolkata' });
  });

  it('still schedules without a zone (older clients)', async () => {
    const { res } = await schedule(BASE);
    expect(res.statusCode).toBe(201);
    expect(vi.mocked(linkPublishToWorkflow).mock.calls[0][0].timezone).toBeUndefined();
  });

  it('rejects a zone that does not exist and schedules nothing', async () => {
    const { res, next } = await schedule({ ...BASE, timezone: 'Mars/Olympus' });
    expect(res.statusCode).toBe(0);
    expect(next).toHaveBeenCalledTimes(1);
    expect(mockState.fixtures.scheduled_posts).toHaveLength(0);
    expect(linkPublishToWorkflow).not.toHaveBeenCalled();
  });
});

describe('getRecentPublishedContent timezone', () => {
  const link = (postId: string, extra: Record<string, unknown> = {}) => ({
    created_at: '2026-12-24T05:00:00.000Z',
    trigger_source: JSON.stringify({ src: 'publish_hub', post_id: postId, agent_name: 'Content Agent', check: null, ...extra }),
  });

  beforeEach(() => {
    setFixtures({
      agents: [],
      publish_intents: [
        { id: 'pi-1', content: 'now', platform: 'instagram', status: 'PUBLISHED', created_at: '2026-12-24T04:00:00.000Z' },
      ],
      scheduled_posts: [
        { id: 'sp-ny', content: 'ny', platform: 'instagram', status: 'SCHEDULED', scheduled_time: '2026-12-24T05:15:00.000Z', created_at: '2026-12-24T05:00:00.000Z' },
        { id: 'sp-old', content: 'old', platform: 'instagram', status: 'SCHEDULED', scheduled_time: '2026-12-24T06:00:00.000Z', created_at: '2026-12-23T05:00:00.000Z' },
      ],
      workflow_instances: [
        link('sp-ny', { timezone: 'America/New_York' }),
        link('sp-old'),
        link('pi-1'),
      ],
    });
  });

  it('returns the zone a post was scheduled in', async () => {
    const items = await getRecentPublishedContent('ws-1');
    expect(items.find(i => i.id === 'sp-ny')?.timezone).toBe('America/New_York');
  });

  it('returns null when no zone was stored', async () => {
    const items = await getRecentPublishedContent('ws-1');
    expect(items.find(i => i.id === 'sp-old')?.timezone).toBeNull();
    expect(items.find(i => i.id === 'pi-1')?.timezone).toBeNull();
  });

  it('ignores a stored value that is not a real zone', async () => {
    mockState.fixtures.workflow_instances = [link('sp-ny', { timezone: '<script>' })];
    const items = await getRecentPublishedContent('ws-1');
    expect(items.find(i => i.id === 'sp-ny')?.timezone).toBeNull();
  });
});
