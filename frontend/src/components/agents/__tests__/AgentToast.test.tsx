import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent } from '@testing-library/react';
import { renderWithIntl as render } from '../../../test-utils/intl';
import { screen } from '@testing-library/dom';
import AgentToast from '../AgentToast';

describe('AgentToast', () => {
  it('renders title and description as a polite status', () => {
    render(
      <AgentToast
        toast={{ id: 1, tone: 'warning', title: 'All agents were turned off', description: '6 agents stopped.' }}
        onClose={() => {}}
      />,
    );
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('All agents were turned off');
    expect(status.textContent).toContain('6 agents stopped.');
  });

  it('uses an assertive alert for errors', () => {
    render(<AgentToast toast={{ id: 2, tone: 'error', title: 'Kill switch failed' }} onClose={() => {}} />);
    expect(screen.getByRole('alert').textContent).toContain('Kill switch failed');
  });

  it('calls onClose after the dismiss button is pressed', () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    render(<AgentToast toast={{ id: 3, tone: 'success', title: 'Policy Check Agent turned on' }} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: /dismiss notification/i }));
    act(() => { vi.advanceTimersByTime(250); });
    expect(onClose).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
