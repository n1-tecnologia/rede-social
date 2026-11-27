'use client';

import type { FeedPost } from '@rede-social/module-feed/contracts';
import { ProfilePostGrid } from '@rede-social/module-feed/ui';
import { InfiniteScroll } from '@rede-social/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadMoreProfileGridAction } from '@/app/(app)/perfil/profile-grid-actions';
import { gridTileView, type TileTranslator } from '@/lib/profile-grid-view';
import { ProfileGridError } from './ProfileGridError';
import { ProfileGridSkeleton } from './ProfileGridSkeleton';

export interface ProfileGridClientProps {
  /** The profile's membership: the only thing a paging call carries besides the cursor. */
  membershipId: string;
  /** The first page, read on the server (24 posts, newest first). */
  initialItems: FeedPost[];
  /** The opaque cursor of the second page, or null when the first page was the last. */
  initialCursor: string | null;
  /** The DOM id of the section heading that names the list. */
  headingId: string;
}

/**
 * The name of the busy region while the section's first page is in flight (12.6, UI-D-901). A tiny
 * client component so the non-async `ProfileGrid` can name its `Suspense` fallback from the catalog
 * without an `await`.
 */
export function ProfileGridPending() {
  const t = useTranslations('profile');
  return <ProfileGridSkeleton label={t('grid.loading')} />;
}

/**
 * The paged half of the profile's publications grid (12.6, GRID-21, GRID-24, D-909): the first page
 * arrives from the server, the next ones are this component's through `loadMoreProfileGridAction`.
 * `FeedList`'s recipe, applied to a tile grid:
 *
 * - **APPEND, never reorder**: a page adds the posts whose id is not already on screen, in the order
 *   the API sent them, so a repeated cursor (a double sentinel hit, a retry after a success) can never
 *   draw a tile twice and no earlier tile remounts or moves (EP-059).
 * - **One page in flight**: `InfiniteScroll` guards the sentinel and the `inFlight` ref guards this
 *   component, so two near-simultaneous hits fire ONE action call (EP-060). A page that resolves after
 *   the component is gone touches no state.
 * - **A failed page keeps every tile** and draws the inline retry under the last row. The retry only
 *   clears the failure, which re-arms the sentinel (it is on screen right above the line); it never
 *   fetches by itself, so one tap is one page.
 * - **No store**: nothing survives a navigation, so a post deleted on its own page can never come
 *   back as a tile on return (T-12.6-53). The grid does not poll and does not update live (A-UI-9).
 *
 * The component never decides what a viewer may see: every page was re-authorized by the API.
 */
export function ProfileGridClient({
  membershipId,
  initialItems,
  initialCursor,
  headingId,
}: ProfileGridClientProps) {
  const t = useTranslations('profile');
  const [items, setItems] = useState<FeedPost[]>(initialItems);
  const [cursor, setCursor] = useState<string | null>(initialCursor);
  const [pageFailed, setPageFailed] = useState(false);
  // The announcement and a counter that remounts its text, so two equal sentences in a row (two
  // pages of 24) are both spoken: a live region only reads what changes.
  const [announcement, setAnnouncement] = useState<{ seq: number; text: string }>({
    seq: 0,
    text: '',
  });

  const itemsRef = useRef(items);
  const inFlight = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const tileTranslator = useMemo<TileTranslator>(
    () => (key, values) => t(key as never, values as never),
    [t],
  );
  const labels = useMemo(
    () => ({ processing: t('grid.tile.processing'), failed: t('grid.tile.failed') }),
    [t],
  );
  const tiles = useMemo(
    () => items.map((post) => gridTileView(post, tileTranslator)),
    [items, tileTranslator],
  );

  const loadMore = useCallback(async () => {
    if (!cursor || inFlight.current) return;
    const from = cursor;
    inFlight.current = true;
    let outcome: Awaited<ReturnType<typeof loadMoreProfileGridAction>> = {
      ok: false,
      code: 'generic',
    };
    try {
      outcome = await loadMoreProfileGridAction(membershipId, from);
    } catch (error) {
      // The sentinel hook swallows a rejection so it cannot reach render; without this catch a dead
      // network would spin the sentinel with no retry ever offered.
      console.error('feed.grid.load_more_failed', { error: String(error) });
    } finally {
      inFlight.current = false;
    }
    if (!mounted.current) return;
    if (!outcome.ok) {
      setPageFailed(true);
      return;
    }

    const known = new Set(itemsRef.current.map((post) => post.id));
    const fresh: FeedPost[] = [];
    for (const post of outcome.items) {
      if (known.has(post.id)) continue;
      known.add(post.id);
      fresh.push(post);
    }
    setPageFailed(false);
    setCursor(outcome.nextCursor);
    if (fresh.length > 0) {
      const next = [...itemsRef.current, ...fresh];
      itemsRef.current = next;
      setItems(next);
      setAnnouncement((previous) => ({
        seq: previous.seq + 1,
        text: t('grid.loadedMore', { count: fresh.length }),
      }));
    }
  }, [cursor, membershipId, t]);

  /**
   * The retry RE-ARMS the sentinel rather than fetching itself. The line renders right under the
   * sentinel, so the sentinel is on screen; re-enabling it rebuilds the observer, which fires at once for
   * a target already intersecting. Calling `loadMore()` here as well would load two pages for one tap.
   */
  const retryPage = useCallback(() => {
    setPageFailed(false);
  }, []);

  return (
    <>
      <ProfilePostGrid labelledBy={headingId} tiles={tiles} labels={labels} />
      <InfiniteScroll
        hasMore={cursor !== null}
        onLoadMore={loadMore}
        enabled={!pageFailed}
        rootMargin="0px 0px 400px 0px"
        skeleton={<ProfileGridSkeleton rows={1} decorative label="" />}
      />
      {pageFailed ? (
        <ProfileGridError
          kind="more"
          message={t('grid.errors.more')}
          retryLabel={t('grid.errors.retry')}
          onRetry={retryPage}
        />
      ) : null}
      <p role="status" aria-live="polite" className="sr-only" data-testid="profile-grid-status">
        <span key={announcement.seq}>{announcement.text}</span>
      </p>
    </>
  );
}
