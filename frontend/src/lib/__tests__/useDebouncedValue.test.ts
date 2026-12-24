import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useDebouncedValue } from '../useDebouncedValue';

describe('useDebouncedValue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const setup = (initial: string, immediate?: (v: string) => boolean) =>
    renderHook(({ value }) => useDebouncedValue(value, 350, { immediate }), {
      initialProps: { value: initial },
    });

  it('starts with the initial value', () => {
    const { result } = setup('a');
    expect(result.current[0]).toBe('a');
  });

  it('waits for a 350 ms pause before applying a new value', () => {
    const { result, rerender } = setup('');
    rerender({ value: 'ne' });
    act(() => { vi.advanceTimersByTime(349); });
    expect(result.current[0]).toBe('');
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current[0]).toBe('ne');
  });

  it('restarts the wait on every new keystroke', () => {
    const { result, rerender } = setup('');
    rerender({ value: 'n' });
    act(() => { vi.advanceTimersByTime(300); });
    rerender({ value: 'ne' });
    act(() => { vi.advanceTimersByTime(300); });
    rerender({ value: 'new' });
    act(() => { vi.advanceTimersByTime(300); });
    expect(result.current[0]).toBe('');
    act(() => { vi.advanceTimersByTime(50); });
    expect(result.current[0]).toBe('new');
  });

  it('applies a value at once when immediate() says so', () => {
    const { result, rerender } = setup('', v => v.trim() === '');
    rerender({ value: 'tokyo' });
    act(() => { vi.advanceTimersByTime(350); });
    expect(result.current[0]).toBe('tokyo');
    rerender({ value: '' });
    expect(result.current[0]).toBe('');
  });

  it('flush() applies the latest value without waiting', () => {
    const { result, rerender } = setup('');
    rerender({ value: 'lon' });
    expect(result.current[0]).toBe('');
    act(() => { result.current[1](); });
    expect(result.current[0]).toBe('lon');
  });

  it('flush() returns the latest value for the caller to use straight away', () => {
    const { result, rerender } = setup('');
    rerender({ value: 'dub' });
    let flushed = '';
    act(() => { flushed = result.current[1](); });
    expect(flushed).toBe('dub');
  });

  it('clears the pending timer on unmount', () => {
    const { rerender, unmount } = setup('');
    rerender({ value: 'x' });
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
