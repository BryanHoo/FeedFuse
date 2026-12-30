import { getEventListeners } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { pollWithBackoff } from '@/lib/api/polling';

describe('polling', () => {
  it('releases abort listeners when the delay expires', async () => {
    const { signal } = new AbortController();
    let attempt = 0;
    const result = await pollWithBackoff({
      signal, scheduleMs: [0], fn: async () => ++attempt, stop: value => value === 3,
    });
    expect(result).toEqual({ value: 3, timedOut: false });
    expect(getEventListeners(signal, 'abort')).toHaveLength(0);
  });

  it('ignores a successful response after leaving the article', async () => {
    const controller = new AbortController();
    const onValue = vi.fn();
    const pending = pollWithBackoff({
      signal: controller.signal, fn: async () => 'succeeded', stop: () => true, onValue,
    });
    controller.abort();
    expect(await pending).toEqual({ value: null, timedOut: false });
    expect(onValue).not.toHaveBeenCalled();
  });
});

