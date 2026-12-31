import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { renderWithIntl as render } from '../../../test-utils/intl';
import TimezoneSelect from '../TimezoneSelect';

function setup(value = 'Asia/Kolkata') {
  const onChange = vi.fn();
  render(<TimezoneSelect value={value} onChange={onChange} browserZone="Asia/Calcutta" />);
  const input = screen.getByRole('combobox') as HTMLInputElement;
  return { input, onChange };
}

const optionTexts = () => screen.getAllByRole('option').map(o => o.textContent ?? '');

describe('TimezoneSelect', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the selected zone and its offset while closed', () => {
    const { input } = setup('Asia/Kolkata');
    expect(input.value).toBe('Kolkata · UTC+05:30');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('opens a dropdown with Your timezone and Popular groups on focus', () => {
    const { input } = setup();
    fireEvent.focus(input);
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(input.value).toBe('');
    expect(screen.getByRole('listbox')).toBeTruthy();
    expect(screen.getByText('Your timezone')).toBeTruthy();
    expect(screen.getByText('Popular')).toBeTruthy();
    expect(optionTexts()[0]).toContain('Asia/Kolkata');
  });

  it('waits for a pause in typing before filtering the list', () => {
    const { input } = setup();
    fireEvent.focus(input);
    const before = optionTexts();
    fireEvent.change(input, { target: { value: 'tokyo' } });
    expect(input.value).toBe('tokyo');
    expect(optionTexts()).toEqual(before);
    expect(screen.getByTestId('tz-search-pending')).toBeTruthy();

    act(() => { vi.advanceTimersByTime(349); });
    expect(optionTexts()).toEqual(before);

    act(() => { vi.advanceTimersByTime(1); });
    expect(optionTexts()[0]).toContain('Asia/Tokyo');
    expect(optionTexts().length).toBeLessThan(before.length);
    expect(screen.queryByTestId('tz-search-pending')).toBeNull();
  });

  it('selects the top match with Enter', () => {
    const { input, onChange } = setup();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'new york' } });
    act(() => { vi.advanceTimersByTime(350); });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('America/New_York');
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it('moves the highlight with the arrow keys', () => {
    const { input, onChange } = setup();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'america new' } });
    act(() => { vi.advanceTimersByTime(350); });
    expect(optionTexts()[0]).toContain('America/New_York');
    expect(optionTexts()[1]).toContain('America/North_Dakota/New_Salem');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('America/North_Dakota/New_Salem');
  });

  it('uses the latest text when Enter is pressed before the pause ends', () => {
    const { input, onChange } = setup();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'tokyo' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('Asia/Tokyo');
  });

  it('applies a cleared box at once', () => {
    const { input } = setup();
    fireEvent.focus(input);
    const full = optionTexts().length;
    fireEvent.change(input, { target: { value: 'tokyo' } });
    act(() => { vi.advanceTimersByTime(350); });
    fireEvent.change(input, { target: { value: '' } });
    expect(optionTexts().length).toBe(full);
  });

  it('Escape closes and keeps the current zone', () => {
    const { input, onChange } = setup('Asia/Kolkata');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'tokyo' } });
    act(() => { vi.advanceTimersByTime(350); });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onChange).not.toHaveBeenCalled();
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(input.value).toBe('Kolkata · UTC+05:30');
  });

  it('selects an option by click', () => {
    const { input, onChange } = setup();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'dubai' } });
    act(() => { vi.advanceTimersByTime(350); });
    fireEvent.click(screen.getAllByRole('option')[0]);
    expect(onChange).toHaveBeenCalledWith('Asia/Dubai');
  });

  it('finds a zone by abbreviation', () => {
    const { input, onChange } = setup('UTC');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'pst' } });
    act(() => { vi.advanceTimersByTime(350); });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('America/Los_Angeles');
  });

  it('says so when nothing matches', () => {
    const { input } = setup();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'zzqqxx' } });
    act(() => { vi.advanceTimersByTime(350); });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByText(/No timezone matches/)).toBeTruthy();
  });

  it('closes on a click outside', () => {
    const { input } = setup();
    fireEvent.focus(input);
    fireEvent.mouseDown(document.body);
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });
});
