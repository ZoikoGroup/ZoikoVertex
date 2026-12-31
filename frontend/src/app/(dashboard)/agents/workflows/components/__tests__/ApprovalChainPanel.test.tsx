import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { screen } from '@testing-library/dom';
import ApprovalChainPanel from '../ApprovalChainPanel';
import { api } from '@/lib/api';
import { NextIntlClientProvider } from 'next-intl';
import en from '../../../../../../../messages/en-US.json';

const wrap = (ui: React.ReactNode) => <NextIntlClientProvider locale="en-US" messages={en}>{ui}</NextIntlClientProvider>;

vi.mock('@/lib/api', () => ({
  api: {
    getThreeKeyChain: vi.fn(),
    getThreeKeyQuorum: vi.fn(),
  },
}));

describe('ApprovalChainPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders empty state when no versionId', () => {
    render(wrap(<ApprovalChainPanel versionId={null} />));
    expect(screen.getByText(/no three-key approval chain configured/i)).toBeDefined();
  });

  it('renders loading state when versionId provided', () => {
    render(wrap(<ApprovalChainPanel versionId="ver-1" />));
    expect(screen.getByText(/loading approval chain/i)).toBeDefined();
  });
});
