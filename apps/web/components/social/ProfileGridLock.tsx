'use client';

import { EmptyState } from '@rede-social/ui';
import { Lock } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ProfileGridSkeleton } from '@/components/profile/ProfileGridSkeleton';
import { FollowControl } from './FollowControl';
import { markFocusAfterFollow } from './post-focus';

export interface ProfileGridLockProps {
  /** The profile's membership: the follow target and the key of the focus mark. */
  membershipId: string;
  /** The person's display name, used only in the control's accessible name. */
  name: string;
  /** "Siga para ver as publicações": the catalog string, never carrying the name. */
  title: string;
  /** "As publicações de {name} aparecem aqui quando você seguir." (or the blocker's body), interpolated. */
  body: string;
  /** False for the viewer who BLOCKED this person: the block is drawn without a control (A-UI-10). */
  showControl: boolean;
  /** "Carregando publicações": the name of the skeleton shown while the route refreshes. */
  loadingLabel: string;
}

/**
 * The lock block of a profile whose posts are behind the follow (12.6, D-902, UI-D-906): the shipped
 * `EmptyState variant="card"` with the `Lock` icon, the title, the body and, as its single action, the
 * SAME `FollowControl` the counts zone and the "Siga para ver" post screen use. It is handed the name,
 * the two strings and one boolean, and NOTHING about the author's posts, so no number, thumbnail,
 * caption or "nothing yet" can render here even by mistake (T-12.6-45).
 *
 * **Following opens the grid.** On the server's confirmed follow this marks the focus
 * (`markFocusAfterFollow(membershipId)`) and calls `router.refresh()` in a transition, exactly as
 * `LockedPostScreen`. The server then answers the same route with the grid (this component is no longer
 * rendered) and `ProfileGridHeading` takes focus. While the refresh is in flight the card is replaced by
 * the grid's own nine-square skeleton. A failed follow keeps the card and the button (the control toasts
 * its own fixed sentence); a refresh that fails returns the card showing "Seguindo", because the follow
 * really happened. The block unlocks only when the route is re-read from the API, never from a local
 * follow flag (T-12.6-47).
 *
 * Two Seguir buttons are on screen at once (the zone's and this one): the accepted A-UI-8.
 */
export function ProfileGridLock({
  membershipId,
  name,
  title,
  body,
  showControl,
  loadingLabel,
}: ProfileGridLockProps) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [followed, setFollowed] = useState(false);

  const onFollowed = () => {
    setFollowed(true);
    markFocusAfterFollow(membershipId);
    startRefresh(() => router.refresh());
  };

  if (refreshing) return <ProfileGridSkeleton label={loadingLabel} />;

  return (
    <div className="px-4 md:px-0">
      <EmptyState
        variant="card"
        icon={Lock}
        title={title}
        body={body}
        className="[&_p]:break-words"
        action={
          showControl ? (
            <div className="w-full max-w-[260px]">
              <FollowControl
                membershipId={membershipId}
                name={name}
                size="md"
                fullWidth
                initialFollowing={followed}
                onFollowed={onFollowed}
              />
            </div>
          ) : undefined
        }
      />
    </div>
  );
}
