'use client';

import { useToast } from '@rede-social/ui';
import { useCallback } from 'react';
import type { pinPostAction, unpinPostAction } from '@/app/(app)/post/[postId]/pin-actions';
import { markGridScrollAfterPin } from '@/components/profile/pin-return';

/**
 * 12.7 (D-911, D-916, D-922): THE composition point of the post page's pin row, in the shape of
 * `useDeletePost` and for the same reason: the outcome branch is a TOAST, `useToast` is a hook, and
 * nothing inside `@rede-social/module-feed` decides what an outcome means or holds a catalog string.
 *
 * | Outcome of the action          | What happens here                                   | What the menu does |
 * |--------------------------------|-----------------------------------------------------|--------------------|
 * | `ok`                           | success notice (pinned or unpinned), RESOLVES       | the sheet closes   |
 * | `limit`                        | info notice with the SERVER's number, RESOLVES      | the sheet closes, nothing changed |
 * | `not_found`, `generic`, a throw| error notice of the direction, then a REJECTION     | the sheet stays open, the row is at rest and a second tap retries |
 *
 * `not_found` also covers an API older than the web (D-925: the web ships first, a bare 404 from a route
 * that does not exist yet), so it is the failure notice and never a crash.
 *
 * The limit is whatever number the typed refusal carried: the web holds no constant for it. Every sentence
 * is a catalog string handed in through `labels`; none quotes a caption, a name or a community, and the log
 * line carries `String(error)` only. No success is ever shown for a write that failed.
 *
 * After a SUCCESSFUL write (never the limit refusal, which changed nothing, and never a failure) the hook
 * leaves the one-shot mark of the author's own membership (`pin-return.ts`), so the profile shows the first
 * square of the re-read grid once when the author goes back. Without a `membershipId` it leaves none.
 *
 * A lost or blocked session never returns from the action (it redirects), so there is no branch for it.
 */
export type PinPostLabels = {
  pinned: string;
  unpinned: string;
  /** The notice of the refusal at the limit, formatted from the SERVER's number. */
  limit: (limit: number) => string;
  errorPin: string;
  errorUnpin: string;
};

export type PinPostActions = { pin: typeof pinPostAction; unpin: typeof unpinPostAction };

/** The limit notice stays up long enough to be read in full on the narrowest phone. */
const LIMIT_NOTICE_MS = 5000;

export function usePinPost(
  actions: PinPostActions,
  labels: PinPostLabels,
  /** The author's own membership id (the post's author): the key of the scroll mark. */
  membershipId?: string,
) {
  const toast = useToast();
  const { pin: pinAction, unpin: unpinAction } = actions;
  const { pinned, unpinned, limit, errorPin, errorUnpin } = labels;

  return useCallback(
    async (postId: string, pin: boolean) => {
      let result: Awaited<ReturnType<typeof pinPostAction>> = { ok: false, code: 'generic' };
      try {
        result = await (pin ? pinAction(postId) : unpinAction(postId));
      } catch (error) {
        // A server action that never reached the server rejects; for the author that is the same
        // outcome as a refusal, and letting it escape would skip the notice entirely.
        console.error(pin ? 'feed.post.pin_failed' : 'feed.post.unpin_failed', {
          error: String(error),
        });
      }

      if (result.ok) {
        if (membershipId) markGridScrollAfterPin(membershipId);
        toast.show({ tone: 'success', message: pin ? pinned : unpinned });
        return;
      }
      if (result.code === 'limit') {
        // Nothing changed: the notice names the server's number and the sheet closes.
        toast.show({ tone: 'info', message: limit(result.limit), durationMs: LIMIT_NOTICE_MS });
        return;
      }
      toast.show({ tone: 'error', message: pin ? errorPin : errorUnpin });
      throw new Error('post_pin_refused');
    },
    [pinAction, unpinAction, toast, pinned, unpinned, limit, errorPin, errorUnpin, membershipId],
  );
}
