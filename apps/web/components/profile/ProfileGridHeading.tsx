'use client';

import { type ReactNode, useEffect, useRef } from 'react';
import { consumeFocusAfterFollow } from '@/components/social/post-focus';
import { consumeGridScrollAfterPin } from './pin-return';

export interface ProfileGridHeadingProps {
  /** The id the grid names itself by (`aria-labelledby`). */
  id: string;
  /** The profile's membership: the key of the one-shot focus mark a follow leaves (UI-D-906). */
  membershipId: string;
  /** The already-translated text ("Publicações"). */
  children: ReactNode;
}

/**
 * The grid section's visually hidden heading (12.6, UI-D-906): the `h2` the grid and the lock block sit
 * under, made programmatically focusable (`tabIndex={-1}`) so that after a follow opens the grid a
 * keyboard or screen-reader member lands on what opened.
 *
 * It consumes the one-shot mark `ProfileGridLock` (or the counts block's control) set with
 * `markFocusAfterFollow(membershipId)` just before `router.refresh()`. The mark is for ONE profile, is
 * consumed once and goes stale after ten seconds, so this never steals focus on a plain visit.
 *
 * The effect has no dependency list on purpose: the heading is the SAME element before and after the
 * route refresh (only the lock block swaps for the grid), so a mount-only effect would not run again
 * when the grid arrives. Consuming is cheap and one-shot, so it is attempted after every commit.
 *
 * 12.7 (D-922, UI-D-918, A-UI-9): it also consumes the one-shot mark a successful pin or unpin leaves
 * (`pin-return.ts`, keyed by membership, stale after a minute) and scrolls the grid section's top into
 * view ONCE, instantly: the author sees the first square with no restored deep offset. Nothing animates
 * under any setting, a plain visit has no mark, and the follow focus above is untouched.
 */
export function ProfileGridHeading({ id, membershipId, children }: ProfileGridHeadingProps) {
  const ref = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (consumeFocusAfterFollow(membershipId)) ref.current?.focus();
    if (consumeGridScrollAfterPin(membershipId)) {
      const section = ref.current?.closest('section');
      // An environment without `scrollIntoView` simply does nothing.
      if (section && typeof section.scrollIntoView === 'function') {
        section.scrollIntoView({ block: 'start', behavior: 'instant' });
      }
    }
  });

  return (
    <h2 id={id} ref={ref} tabIndex={-1} className="sr-only focus:outline-none">
      {children}
    </h2>
  );
}
