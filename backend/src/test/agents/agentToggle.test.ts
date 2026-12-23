import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('../../shared/supabase', () => import('../helpers/supabaseMock'));
vi.mock('../../shared/databaseLogger', () => ({ logToDatabase: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../services/agentEventLogger.service', () => ({
  logAgentEvent: vi.fn().mockResolvedValue(undefined),
  createEvidenceRecord: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../services/agentVersion.service', () => ({
  createAgentVersion: vi.fn().mockResolvedValue(undefined),
  getAgentVersions: vi.fn(),
  rollbackAgentVersion: vi.fn(),
}));

import { setFixtures, mockState } from '../helpers/supabaseMock';
import { setAgentEnabled, setAllAgentsEnabled, pauseAgent } from '../../domains/agents/agentController';
import { logAgentEvent } from '../../services/agentEventLogger.service';
import { requireRole } from '../../shared/permissionMiddleware';

type User = { id: string; role?: string; workspace_id?: string | null; is_superadmin?: boolean };

function makeReq(id: string, body: unknown, user: User) {
  return { params: { id }, body, query: {}, user } as any;
}

function makeRes() {
  const res: any = { statusCode: 0, body: undefined };
  res.status = (code: number) => { res.statusCode = code; return res; };
  res.json = (payload: unknown) => { res.body = payload; return res; };
  return res;
}

const ADMIN: User = { id: 'u-admin', role: 'ADMIN', workspace_id: 'ws-1' };

function agentRow(status: string, over: Record<string, unknown> = {}) {
  return { id: 'a-1', name: 'Evidence / KB Agent', status, workspace_id: 'ws-1', runtime_controls: null, ...over };
}

async function call(handler: typeof setAgentEnabled, req: any) {
  const res = makeRes();
  const next = vi.fn();
  await handler(req, res, next);
  if (next.mock.calls.length) throw next.mock.calls[0][0];
  return res;
}

describe('PATCH /agents/:id/enabled — setAgentEnabled', () => {
  beforeEach(() => {
    vi.mocked(logAgentEvent).mockClear();
  });

  it('turns a live agent off (ACTIVE → PAUSED) and logs agent.disabled', async () => {
    setFixtures({ agents: [agentRow('ACTIVE')], agent_deployments: [] });
    const res = await call(setAgentEnabled, makeReq('a-1', { enabled: false }, ADMIN));
    expect(res.statusCode).toBe(200);
    expect(res.body.data.status).toBe('PAUSED');
    expect(mockState.fixtures.agents[0].status).toBe('PAUSED');
    expect(mockState.fixtures.agent_deployments).toHaveLength(1);
    expect(vi.mocked(logAgentEvent).mock.calls[0][0]).toBe('agent.disabled');
  });

  it('turns an off agent back on (PAUSED → ACTIVE)', async () => {
    setFixtures({ agents: [agentRow('PAUSED')] });
    const res = await call(setAgentEnabled, makeReq('a-1', { enabled: true }, ADMIN));
    expect(res.statusCode).toBe(200);
    expect(mockState.fixtures.agents[0].status).toBe('ACTIVE');
    expect(vi.mocked(logAgentEvent).mock.calls[0][0]).toBe('agent.enabled');
  });

  it('is a no-op when already in the requested state', async () => {
    setFixtures({ agents: [agentRow('ACTIVE')] });
    const res = await call(setAgentEnabled, makeReq('a-1', { enabled: true }, ADMIN));
    expect(res.statusCode).toBe(200);
    expect(logAgentEvent).not.toHaveBeenCalled();
  });

  it('refuses to switch an agent outside ACTIVE/PAUSED (e.g. DRAFT, SUSPENDED)', async () => {
    setFixtures({ agents: [agentRow('DRAFT')] });
    expect((await call(setAgentEnabled, makeReq('a-1', { enabled: true }, ADMIN))).statusCode).toBe(409);
    setFixtures({ agents: [agentRow('SUSPENDED')] });
    expect((await call(setAgentEnabled, makeReq('a-1', { enabled: false }, ADMIN))).statusCode).toBe(409);
    expect(mockState.fixtures.agents[0].status).toBe('SUSPENDED');
  });

  it('returns 404 for an agent in another workspace and leaves it unchanged', async () => {
    setFixtures({ agents: [agentRow('ACTIVE', { workspace_id: 'ws-2' })] });
    const res = await call(setAgentEnabled, makeReq('a-1', { enabled: false }, ADMIN));
    expect(res.statusCode).toBe(404);
    expect(mockState.fixtures.agents[0].status).toBe('ACTIVE');
  });

  it('lets a superadmin switch an agent in any workspace', async () => {
    setFixtures({ agents: [agentRow('ACTIVE', { workspace_id: 'ws-2' })] });
    const res = await call(
      setAgentEnabled,
      makeReq('a-1', { enabled: false }, { id: 'u-sa', is_superadmin: true, workspace_id: 'ws-1' }),
    );
    expect(res.statusCode).toBe(200);
    expect(mockState.fixtures.agents[0].status).toBe('PAUSED');
  });

  it('rejects a body without a boolean `enabled`', async () => {
    setFixtures({ agents: [agentRow('ACTIVE')] });
    const res = await call(setAgentEnabled, makeReq('a-1', { enabled: 'no' }, ADMIN));
    expect(res.statusCode).toBe(400);
  });
});

describe('POST /agents/kill-switch — setAllAgentsEnabled', () => {
  const fleet = () => [
    agentRow('ACTIVE', { id: 'a-1', name: 'Policy Check Agent' }),
    agentRow('ACTIVE', { id: 'a-2', name: 'Evidence / KB Agent' }),
    agentRow('PAUSED', { id: 'a-3', name: 'Image Validation Agent' }),
    agentRow('DRAFT', { id: 'a-4', name: 'Draft Agent' }),
    agentRow('ACTIVE', { id: 'a-9', name: 'Other Workspace Agent', workspace_id: 'ws-2' }),
  ];
  const statusOf = (id: string) => mockState.fixtures.agents.find((a: any) => a.id === id).status;

  it('turns every live agent in the caller workspace off and nothing else', async () => {
    setFixtures({ agents: fleet(), agent_deployments: [] });
    const res = await call(setAllAgentsEnabled, makeReq('', { enabled: false }, ADMIN));
    expect(res.statusCode).toBe(200);
    expect(res.body.data.changed).toBe(2);
    expect(statusOf('a-1')).toBe('PAUSED');
    expect(statusOf('a-2')).toBe('PAUSED');
    expect(statusOf('a-3')).toBe('PAUSED');
    expect(statusOf('a-4')).toBe('DRAFT');
    expect(statusOf('a-9')).toBe('ACTIVE');
    expect(mockState.fixtures.agent_deployments).toHaveLength(2);
  });

  it('turns every off agent back on', async () => {
    setFixtures({ agents: fleet() });
    const res = await call(setAllAgentsEnabled, makeReq('', { enabled: true }, ADMIN));
    expect(res.body.data.changed).toBe(1);
    expect(statusOf('a-3')).toBe('ACTIVE');
    expect(statusOf('a-4')).toBe('DRAFT');
  });

  it('ignores a workspaceId from a non-superadmin', async () => {
    setFixtures({ agents: fleet() });
    await call(setAllAgentsEnabled, makeReq('', { enabled: false, workspaceId: 'ws-2' }, ADMIN));
    expect(statusOf('a-9')).toBe('ACTIVE');
    expect(statusOf('a-1')).toBe('PAUSED');
  });

  it('lets a superadmin target another workspace', async () => {
    setFixtures({ agents: fleet() });
    await call(
      setAllAgentsEnabled,
      makeReq('', { enabled: false, workspaceId: 'ws-2' }, { id: 'u-sa', is_superadmin: true, workspace_id: 'ws-1' }),
    );
    expect(statusOf('a-9')).toBe('PAUSED');
    expect(statusOf('a-1')).toBe('ACTIVE');
  });

  it('rejects a missing `enabled` and a caller with no workspace', async () => {
    setFixtures({ agents: fleet() });
    expect((await call(setAllAgentsEnabled, makeReq('', {}, ADMIN))).statusCode).toBe(400);
    expect(
      (await call(setAllAgentsEnabled, makeReq('', { enabled: false }, { id: 'u', role: 'ADMIN', workspace_id: null }))).statusCode,
    ).toBe(400);
  });
});

describe('POST /agents/:id/pause — workspace scope', () => {
  it('returns 404 for an agent in another workspace', async () => {
    setFixtures({ agents: [agentRow('ACTIVE', { workspace_id: 'ws-2' })] });
    const res = await call(pauseAgent, makeReq('a-1', {}, ADMIN));
    expect(res.statusCode).toBe(404);
    expect(mockState.fixtures.agents[0].status).toBe('ACTIVE');
  });
});

describe('agent on/off guard — owners and admins only', () => {
  const guard = requireRole('SUPERADMIN', 'WORKSPACE_OWNER', 'ADMIN');
  const run = (user: User) => {
    const res = makeRes();
    const next = vi.fn();
    guard({ user } as any, res, next);
    return { status: res.statusCode, passed: next.mock.calls.length === 1 };
  };

  it('passes ADMIN, WORKSPACE_OWNER and superadmins', () => {
    expect(run({ id: 'u', role: 'ADMIN' }).passed).toBe(true);
    expect(run({ id: 'u', role: 'WORKSPACE_OWNER' }).passed).toBe(true);
    expect(run({ id: 'u', role: 'MEMBER', is_superadmin: true }).passed).toBe(true);
  });

  it('blocks every other role with 403', () => {
    for (const role of ['AGENT_OPERATOR', 'AGENT_ARCHITECT', 'GOVERNANCE_ADMIN', 'MEMBER', 'VIEWER']) {
      expect(run({ id: 'u', role })).toEqual({ status: 403, passed: false });
    }
  });
});

describe('server.ts route wiring', () => {
  let src = '';
  beforeAll(() => {
    src = readFileSync(resolve(__dirname, '../../server.ts'), 'utf8');
  });

  it('defines the toggle guard as owners/admins only', () => {
    expect(src).toContain("const agentToggleGuard       = requireRole('SUPERADMIN','WORKSPACE_OWNER','ADMIN');");
  });

  it.each([
    "app.patch('/api/v1/agents/:id/enabled', authenticate, agentToggleGuard,",
    "app.post('/api/v1/agents/:id/pause', authenticate, agentToggleGuard,",
    "app.post('/api/v1/agents/:id/resume', authenticate, agentToggleGuard,",
    "app.post('/api/v1/agents/kill-switch', authenticate, agentToggleGuard,",
  ])('%s', (route) => {
    expect(src).toContain(route);
  });

  it('boot self-heal leaves PAUSED (turned-off) agents alone', () => {
    expect(src).toContain(".not('status', 'in', '(ACTIVE,PAUSED)')");
  });
});
