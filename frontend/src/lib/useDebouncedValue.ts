import { useCallback, useEffect, useRef, useState } from 'react';

interface DebounceOptions<T> {
  /** Return true to apply a value at once, without waiting (e.g. an empty search box). */
  immediate?: (value: T) => boolean;
}

/**
 * Debounce: returns `value` only after it has stopped changing for `delayMs`.
 * Every change restarts the wait. `flush()` applies the latest value now and
 * returns it, e.g. when the user presses Enter before the pause ends.
 */
export function useDebouncedValue<T>(
  value: T,
  delayMs: number,
  options: DebounceOptions<T> = {},
): [T, () => T] {
  const [debounced, setDebounced] = useState(value);
  const latest = useRef(value);
  const immediate = useRef(options.immediate);

  useEffect(() => {
    immediate.current = options.immediate;
  });

  useEffect(() => {
    latest.current = value;
    if (immediate.current?.(value)) {
      setDebounced(value);
      return;
    }
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  const flush = useCallback(() => {
    setDebounced(latest.current);
    return latest.current;
  }, []);

  return [debounced, flush];
}
