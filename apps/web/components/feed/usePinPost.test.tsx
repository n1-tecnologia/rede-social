// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 12.7 (D-911, D-916, D-922, PIN-20): one hook, four outcomes of the pin write. The notice is a catalog
 * string handed in through `labels`; the limit notice is formatted from the SERVER's number; a failure
 * REJECTS (the sheet stays open and a second tap retries) after exactly one error notice; a success is
 * never shown for a write that failed.
 */

const { toast } = vi.hoisted(() => ({ toast: { show: vi.fn(), dismiss: vi.fn() } }));

vi.mock('@rede-social/ui', () => ({ useToast: () => toast }));
vi.mock('@/app/(app)/post/[postId]/pin-actions', () => ({
  pinPostAction: vi.fn(),
  unpinPostAction: vi.fn(),
}));

const { usePinPost } = await import('./usePinPost');
const { consumeGridScrollAfterPin } = await import('@/components/profile/pin-return');

const ME = '11111111-1111-4111-8111-111111111111';

const LABELS = {
  pinned: 'pinned-label',
  unpinned: 'unpinned-label',
  limit: (limit: number) => `limit-label-${limit}`,
  errorPin: 'error-pin-label',
  errorUnpin: 'error-unpin-label',
};

function setup(pin = vi.fn(), unpin = vi.fn(), membershipId?: string) {
  const view = renderHook(() => usePinPost({ pin, unpin }, LABELS, membershipId));
  return { ...view, pin, unpin };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  consumeGridScrollAfterPin(ME);
});
afterEach(cleanup);

describe('usePinPost - success', () => {
  it('P1: a pin calls the pin action and toasts the pinned sentence, in tone success', async () => {
    const { result, pin, unpin } = setup(vi.fn().mockResolvedValue({ ok: true, pinned: true }));
    await act(async () => {
      await result.current('post-1', true);
    });
    expect(pin).toHaveBeenCalledWith('post-1');
    expect(unpin).not.toHaveBeenCalled();
    expect(toast.show).toHaveBeenCalledTimes(1);
    expect(toast.show).toHaveBeenCalledWith({ tone: 'success', message: LABELS.pinned });
  });

  it('P2: an unpin calls the unpin action and toasts the unpinned sentence', async () => {
    const { result, pin, unpin } = setup(
      vi.fn(),
      vi.fn().mockResolvedValue({ ok: true, pinned: false }),
    );
    await act(async () => {
      await result.current('post-1', false);
    });
    expect(unpin).toHaveBeenCalledWith('post-1');
    expect(pin).not.toHaveBeenCalled();
    expect(toast.show).toHaveBeenCalledTimes(1);
    expect(toast.show).toHaveBeenCalledWith({ tone: 'success', message: LABELS.unpinned });
  });
});

describe('usePinPost - refused at the limit (UIC-03)', () => {
  it.each([3, 5])(
    'P3: the notice is info, lasts 5000 ms and carries the SERVER number %s; it resolves',
    async (limit) => {
      const { result } = setup(vi.fn().mockResolvedValue({ ok: false, code: 'limit', limit }));
      await act(async () => {
        await expect(result.current('post-1', true)).resolves.toBeUndefined();
      });
      expect(toast.show).toHaveBeenCalledTimes(1);
      expect(toast.show).toHaveBeenCalledWith({
        tone: 'info',
        message: `limit-label-${limit}`,
        durationMs: 5000,
      });
    },
  );
});

describe('usePinPost - failure (UIC-02)', () => {
  it.each(['not_found', 'generic'] as const)(
    'P4: %s toasts the error of the direction and rejects, never a success',
    async (code) => {
      const { result } = setup(
        vi.fn().mockResolvedValue({ ok: false, code }),
        vi.fn().mockResolvedValue({ ok: false, code }),
      );
      await act(async () => {
        await expect(result.current('post-1', true)).rejects.toThrow('post_pin_refused');
      });
      expect(toast.show).toHaveBeenCalledTimes(1);
      expect(toast.show).toHaveBeenCalledWith({ tone: 'error', message: LABELS.errorPin });

      toast.show.mockClear();
      await act(async () => {
        await expect(result.current('post-1', false)).rejects.toThrow('post_pin_refused');
      });
      expect(toast.show).toHaveBeenCalledTimes(1);
      expect(toast.show).toHaveBeenCalledWith({ tone: 'error', message: LABELS.errorUnpin });
    },
  );

  it('P5: an action that never reached the server is the same failure, logged by shape only', async () => {
    const { result } = setup(vi.fn().mockRejectedValue(new Error('network')));
    await act(async () => {
      await expect(result.current('post-1', true)).rejects.toThrow('post_pin_refused');
    });
    expect(toast.show).toHaveBeenCalledTimes(1);
    expect(toast.show).toHaveBeenCalledWith({ tone: 'error', message: LABELS.errorPin });
    expect(console.error).toHaveBeenCalledWith('feed.post.pin_failed', {
      error: 'Error: network',
    });
  });

  it('P6: a second tap after a failure retries and can succeed', async () => {
    const pin = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, code: 'generic' })
      .mockResolvedValueOnce({ ok: true, pinned: true });
    const { result } = setup(pin);
    await act(async () => {
      await expect(result.current('post-1', true)).rejects.toThrow('post_pin_refused');
    });
    await act(async () => {
      await result.current('post-1', true);
    });
    expect(pin).toHaveBeenCalledTimes(2);
    expect(toast.show).toHaveBeenLastCalledWith({ tone: 'success', message: LABELS.pinned });
  });
});

describe('usePinPost - the scroll mark of the return to the profile (UI-D-918)', () => {
  it("M1: a successful pin leaves the mark for the author's membership, consumable once", async () => {
    const { result } = setup(vi.fn().mockResolvedValue({ ok: true, pinned: true }), vi.fn(), ME);
    await act(async () => {
      await result.current('post-1', true);
    });
    expect(consumeGridScrollAfterPin(ME)).toBe(true);
    expect(consumeGridScrollAfterPin(ME)).toBe(false);
  });

  it('M2: a successful unpin leaves the mark too', async () => {
    const { result } = setup(vi.fn(), vi.fn().mockResolvedValue({ ok: true, pinned: false }), ME);
    await act(async () => {
      await result.current('post-1', false);
    });
    expect(consumeGridScrollAfterPin(ME)).toBe(true);
  });

  it('M3: the limit refusal changed nothing and leaves no mark', async () => {
    const { result } = setup(
      vi.fn().mockResolvedValue({ ok: false, code: 'limit', limit: 3 }),
      vi.fn(),
      ME,
    );
    await act(async () => {
      await result.current('post-1', true);
    });
    expect(consumeGridScrollAfterPin(ME)).toBe(false);
  });

  it('M4: a failure leaves no mark', async () => {
    const { result } = setup(
      vi.fn().mockResolvedValue({ ok: false, code: 'generic' }),
      vi.fn(),
      ME,
    );
    await act(async () => {
      await expect(result.current('post-1', true)).rejects.toThrow('post_pin_refused');
    });
    expect(consumeGridScrollAfterPin(ME)).toBe(false);
  });

  it('M5: with no membership id a success leaves no mark', async () => {
    const { result } = setup(vi.fn().mockResolvedValue({ ok: true, pinned: true }));
    await act(async () => {
      await result.current('post-1', true);
    });
    expect(consumeGridScrollAfterPin(ME)).toBe(false);
  });
});
