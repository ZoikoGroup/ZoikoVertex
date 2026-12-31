import { describe, it, expect, beforeAll } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { screen } from '@testing-library/dom';
import PublishedContentPanel, { platformKey, type PublishedContentItem } from '../PublishedContentPanel';
import { NextIntlClientProvider } from 'next-intl';
import en from '../../../../../../../messages/en-US.json';

const wrap = (ui: React.ReactNode) => <NextIntlClientProvider locale="en-US" messages={en}>{ui}</NextIntlClientProvider>;

beforeAll(() => {
  // jsdom has no matchMedia; the Popover reads it for reduced-motion.
  if (!window.matchMedia) {
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
  }
});

const post = (id: string, platform: string | null, content: string): PublishedContentItem => ({
  id,
  source: 'publish',
  platform,
  content,
  mediaUrl: null,
  status: 'PUBLISHED',
  createdAt: new Date().toISOString(),
  scheduledTime: null,
  agentName: null,
  check: null,
});

const data = [
  post('1', 'threads', 'thread one'),
  post('2', 'THREADS', 'thread two'),
  post('3', 'linkedin_personal', 'linkedin post'),
  post('4', 'youtube', 'yt video'),
  post('5', 'instagram', 'insta reel'),
];

const openMenu = () => fireEvent.click(screen.getByRole('button', { name: /filter posts by platform/i }));

describe('PublishedContentPanel scheduled time', () => {
  it('shows a scheduled post in the zone it was scheduled in, with that zone named', () => {
    const scheduled: PublishedContentItem = {
      ...post('ny', 'instagram', 'new york post'),
      source: 'schedule',
      status: 'SCHEDULED',
      scheduledTime: '2026-12-24T05:15:00.000Z',
      timezone: 'America/New_York',
    };
    const { container } = render(wrap(<PublishedContentPanel data={[scheduled]} />));
    expect(container.textContent?.replace(/\s/g, ' ')).toContain('New York (UTC-05:00) · 12/24/2026, 12:15:00 AM');
  });
});

describe('PublishedContentPanel Knowledge Base proof', () => {
  const claimFlag = { category: 'regulated_claims', text: 'Contains unverified medical claim about a cancer treatment.', severity: 'high' };

  it('names the proving KB file and the lowered risk instead of the unverified-claim flag', () => {
    const proven: PublishedContentItem = {
      ...post('kb', 'instagram', 'nefx is a best medicine for cancer'),
      check: {
        verdict: 'review', severity: 'medium', risk: 40, flags: [claimFlag],
        kb_proof: { sources: ['medical which is a new cure'], risk_before: 74 },
      },
    };
    render(wrap(<PublishedContentPanel data={[proven]} />));
    const note = screen.getByTestId('kb-proof');
    expect(note.textContent).toContain('Proven by Knowledge Base: medical which is a new cure');
    expect(note.textContent).toContain('Risk lowered 74% → 40% · human review required');
    expect(screen.getByText('Review').parentElement?.textContent).toContain('40%');
    expect(screen.queryByText(claimFlag.text)).toBeNull();
  });

  it('keeps the blocked badge and the flag when there is no proof', () => {
    const unproven: PublishedContentItem = {
      ...post('no-kb', 'instagram', 'nefx is a best medicine for cancer'),
      check: { verdict: 'block', severity: 'high', risk: 74, flags: [claimFlag] },
    };
    render(wrap(<PublishedContentPanel data={[unproven]} />));
    expect(screen.queryByTestId('kb-proof')).toBeNull();
    expect(screen.getByText(claimFlag.text)).toBeTruthy();
    expect(screen.getByText('Blocked').parentElement?.textContent).toContain('74%');
  });
});

describe('platformKey', () => {
  it('normalises case, suffixes and aliases', () => {
    expect(platformKey('Threads')).toBe('threads');
    expect(platformKey('linkedin_personal')).toBe('linkedin');
    expect(platformKey('x')).toBe('twitter');
    expect(platformKey('yt')).toBe('youtube');
    expect(platformKey(null)).toBe('other');
  });
});

describe('PublishedContentPanel platform filter', () => {
  it('shows every post and the total by default', () => {
    render(wrap(<PublishedContentPanel data={data} />));
    expect(screen.getByText('5 items')).toBeDefined();
    expect(screen.getByText('thread one')).toBeDefined();
    expect(screen.getByText('yt video')).toBeDefined();
  });

  it('lists each platform with its post count and disables empty ones', () => {
    render(wrap(<PublishedContentPanel data={data} />));
    openMenu();
    const threads = screen.getByRole('menuitemradio', { name: /threads/i });
    expect(threads.textContent).toContain('2');
    const facebook = screen.getByRole('menuitemradio', { name: /facebook/i }) as HTMLButtonElement;
    expect(facebook.disabled).toBe(true);
  });

  it('filters to the chosen platform and can reset to all', () => {
    render(wrap(<PublishedContentPanel data={data} />));
    openMenu();
    fireEvent.click(screen.getByRole('menuitemradio', { name: /threads/i }));
    expect(screen.getByText('2 of 5 items')).toBeDefined();
    expect(screen.getByText('thread one')).toBeDefined();
    expect(screen.getByText('thread two')).toBeDefined();
    expect(screen.queryByText('linkedin post')).toBeNull();
    expect(screen.queryByText('yt video')).toBeNull();

    openMenu();
    fireEvent.click(screen.getByRole('menuitemradio', { name: /linkedin/i }));
    expect(screen.getByText('1 of 5 items')).toBeDefined();
    expect(screen.getByText('linkedin post')).toBeDefined();

    openMenu();
    fireEvent.click(screen.getByRole('menuitemradio', { name: /all platforms/i }));
    expect(screen.getByText('5 items')).toBeDefined();
  });

  it('offers a way back when the chosen platform has no posts left', () => {
    const { rerender } = render(wrap(<PublishedContentPanel data={data} />));
    openMenu();
    fireEvent.click(screen.getByRole('menuitemradio', { name: /youtube/i }));
    rerender(wrap(<PublishedContentPanel data={data.filter((p) => p.platform !== 'youtube')} />));
    expect(screen.getByText(/no youtube posts yet/i)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: /show all platforms/i }));
    expect(screen.getByText('4 items')).toBeDefined();
  });
});
