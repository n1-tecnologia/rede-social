import { FollowCounts } from '@rede-social/module-social/ui';
import { Skeleton } from '@rede-social/ui';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { getAuthorCount } from '@/lib/feed';
import { formatFollowCount } from '@/lib/format-follow-count';

export interface OwnPostsCountProps {
  /** The caller's own membership: the count is their own, never anyone else's. */
  membershipId: string;
}

/**
 * The one-cell skeleton of the admin's lone "Publicações" cell (UI-D-907): the row's chrome with one
 * placeholder, busy, and never a "0".
 */
export function OwnPostsCountSkeleton() {
  return (
    <div aria-busy className="grid grid-cols-1 border-y border-border py-4">
      <div className="flex flex-col items-center gap-1">
        <Skeleton variant="text" width="2rem" className="h-4" />
        <Skeleton variant="text" width="4rem" className="h-3" />
      </div>
    </div>
  );
}

/** Exported for the unit test only: the awaited half, rendered without the Suspense. */
export async function OwnPostsCountData({ membershipId }: OwnPostsCountProps) {
  const [result, t] = await Promise.all([getAuthorCount(membershipId), getTranslations('social')]);

  // Only an answered count draws. A locked, absent or failed read draws NOTHING: the shipped counts error
  // sentence speaks of followers, which the admin has none of (D-467), and the grid below carries its own
  // retry line. A locked answer cannot happen on one's own profile, and would never print a number anyway.
  if (result.status !== 'ok') return null;

  return (
    <FollowCounts
      posts={{
        value: formatFollowCount(result.count),
        label: t('counts.posts', { count: result.count }),
      }}
    />
  );
}

/**
 * The admin's own `/perfil` has no follower counts (D-467), so the "Publicações" cell stands alone
 * (12.6, D-910, UI-D-907): the row chrome with one cell centred, directly under the hero and above the
 * grid. A small server component with its own `Suspense`, so its loading state is one skeleton cell and
 * the grid below is an independent read. The HOST decides who gets it: this makes no role check, and it
 * is mounted for the admin only, so no other role triggers a request.
 */
export function OwnPostsCount({ membershipId }: OwnPostsCountProps) {
  return (
    <Suspense fallback={<OwnPostsCountSkeleton />}>
      <OwnPostsCountData membershipId={membershipId} />
    </Suspense>
  );
}
