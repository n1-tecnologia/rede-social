import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { consumeGridScrollAfterPin, markGridScrollAfterPin } from './pin-return';

/**
 * 12.7 (D-922, UI-D-918, T-12.7-35): the one-shot mark of the scroll to the grid after a pin write. Keyed
 * by membership, consumed once, stale after 60 seconds.
 */

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-30T12:00:00.000Z'));
  consumeGridScrollAfterPin(ME);
  consumeGridScrollAfterPin(OTHER);
});
afterEach(() => vi.useRealTimers());

describe('pin-return', () => {
  it('R1: with no mark nothing is consumed', () => {
    expect(consumeGridScrollAfterPin(ME)).toBe(false);
  });

  it('R2: a mark is consumed once, for the marked membership', () => {
    markGridScrollAfterPin(ME);
    expect(consumeGridScrollAfterPin(ME)).toBe(true);
    expect(consumeGridScrollAfterPin(ME)).toBe(false);
  });

  it('R3: another membership consumes nothing and leaves the mark', () => {
    markGridScrollAfterPin(ME);
    expect(consumeGridScrollAfterPin(OTHER)).toBe(false);
    expect(consumeGridScrollAfterPin(ME)).toBe(true);
  });

  it('R4: a mark is still fresh at 60 seconds and stale after', () => {
    markGridScrollAfterPin(ME);
    vi.advanceTimersByTime(60_000);
    expect(consumeGridScrollAfterPin(ME)).toBe(true);

    markGridScrollAfterPin(ME);
    vi.advanceTimersByTime(60_001);
    expect(consumeGridScrollAfterPin(ME)).toBe(false);
    // The stale mark is dropped, not kept for a later visit.
    expect(consumeGridScrollAfterPin(ME)).toBe(false);
  });

  it('R5: a second mark replaces the first', () => {
    markGridScrollAfterPin(OTHER);
    markGridScrollAfterPin(ME);
    expect(consumeGridScrollAfterPin(OTHER)).toBe(false);
    expect(consumeGridScrollAfterPin(ME)).toBe(true);
  });
});
