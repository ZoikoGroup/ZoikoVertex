import { describe, it, expect, vi, beforeEach } from 'vitest';
import { waitFor } from '@testing-library/react';
import { renderWithIntl as render } from '../../../test-utils/intl';
import { screen } from '@testing-library/dom';

vi.mock('@/lib/api', () => ({ api: { get: vi.fn() } }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: any) => <a href={href} {...rest}>{children}</a>,
}));

import { api } from '@/lib/api';
import ValidationAgentsStatus from '../ValidationAgentsStatus';
import { VALIDATION_AGENT_NAMES } from '@/lib/agentSwitch';

function agentsReturn(status: (name: string) => string) {
  vi.mocked(api.get).mockImplementation(async (url: string) => {
    if (url.startsWith('/api/v1/user/context')) return { data: { workspace_id: 'ws-1' } };
    return { success: true, data: VALIDATION_AGENT_NAMES.map((name) => ({ name, status: status(name) })) };
  });
}

const banner = async () => (await screen.findByRole('status')).textContent?.replace(/\s+/g, ' ') ?? '';

// Braces: a function returned from beforeEach is run as a cleanup hook.
beforeEach(() => { vi.mocked(api.get).mockReset(); });

describe('ValidationAgentsStatus', () => {
  it('shows nothing while every agent is on', async () => {
    agentsReturn(() => 'ACTIVE');
    const { container } = render(<ValidationAgentsStatus refreshToken={0} />);
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    expect(container.textContent).toBe('');
  });

  it('Workflows: all off says posts publish without checks', async () => {
    agentsReturn(() => 'PAUSED');
    render(<ValidationAgentsStatus refreshToken={0} />);
    expect(await banner()).toContain('All validation agents are off. New posts publish without any checks.');
    expect(screen.getByRole('link').textContent).toContain('Manage in Agent Studio');
  });

  it('Operations: all off says no agent operations are detected, links to Agent Studio', async () => {
    agentsReturn(() => 'PAUSED');
    render(<ValidationAgentsStatus refreshToken={0} page="operations" />);
    expect(await banner()).toContain('All validation agents are off. Agents are not running, so no agent operations are detected for new posts.');
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe('/agents/studio');
    expect(link.textContent).toContain('Turn them on in Agent Studio');
  });

  it('Operations: some off names them', async () => {
    agentsReturn((name) => (name === 'Policy Check Agent' || name === 'Evidence / KB Agent' ? 'PAUSED' : 'ACTIVE'));
    render(<ValidationAgentsStatus refreshToken={0} page="operations" />);
    expect(await banner()).toContain('2 validation agents are off: Policy Check, Evidence / KB. Their operations are not detected for new posts.');
  });
});
