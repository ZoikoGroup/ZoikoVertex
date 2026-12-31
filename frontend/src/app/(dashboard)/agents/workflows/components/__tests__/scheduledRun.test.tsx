import { describe, it, expect } from 'vitest';
import { renderWithIntl as render } from '../../../../../../test-utils/intl';
import { scheduledRunView } from '../scheduledRun';
import ActiveOrchestrations from '../ActiveOrchestrations';

const now = new Date('2026-12-24T04:48:00.000Z');
const plain = (s?: string) => s?.replace(/\s/g, ' ');

const run = (extra: Record<string, unknown> = {}) => ({
  status: 'pending',
  scheduled: true,
  due_at: '2026-12-24T05:15:00.000Z',
  timezone: 'America/New_York',
  ...extra,
});

describe('scheduledRunView', () => {
  it('shows a waiting scheduled post as Scheduled, publishing at its time in its zone', () => {
    const view = scheduledRunView(run(), 'Asia/Kolkata', now);
    expect(view?.status).toBe('Scheduled');
    expect(plain(view?.nextStep)).toBe('Publishes Thu, Dec 24, 12:15 AM · New York (UTC-05:00)');
  });

  it('reads an older backend (no scheduled flag) from trigger_type', () => {
    const view = scheduledRunView(run({ scheduled: undefined, trigger_type: 'schedule', timezone: undefined }), 'Asia/Kolkata', now);
    expect(plain(view?.nextStep)).toBe('Publishes Thu, Dec 24, 10:45 AM · Kolkata (UTC+05:30)');
  });

  it('leaves Publish Now runs and finished or flagged scheduled runs alone', () => {
    expect(scheduledRunView(run({ scheduled: false }), 'UTC', now)).toBeNull();
    expect(scheduledRunView(run({ status: 'completed' }), 'UTC', now)).toBeNull();
    expect(scheduledRunView(run({ status: 'waiting_review' }), 'UTC', now)).toBeNull();
  });

  it('still says Scheduled when the publish time is missing', () => {
    expect(scheduledRunView(run({ due_at: null }), 'UTC', now)).toEqual({ status: 'Scheduled' });
  });
});

describe('ActiveOrchestrations Scheduled row', () => {
  it('renders the Scheduled badge and the publish time as next step', () => {
    const { container, getByText } = render(
      <ActiveOrchestrations
        data={[{
          id: 'wi-1',
          workflowId: 'wf-1',
          workflowName: 'Publishing',
          agentAssigned: 'Agent',
          status: 'Scheduled',
          timeInStep: '2m',
          nextStep: 'Publishes Thu, Dec 24, 12:15 AM · New York (UTC-05:00)',
          post: { id: 'post-1', platform: 'instagram' },
        }]}
      />,
    );
    const badge = getByText('Scheduled');
    expect(badge.className).toContain('text-info-text');
    expect(badge.querySelector('svg')).not.toBeNull();
    expect(container.textContent).toContain('Publishes Thu, Dec 24, 12:15 AM · New York (UTC-05:00)');
  });
});
