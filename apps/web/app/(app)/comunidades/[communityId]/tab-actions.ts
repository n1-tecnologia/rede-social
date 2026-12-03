'use server';

import {
  FEED_GRID_PAGE_SIZE,
  FEED_MAX_PAGE_SIZE,
  type FeedPost,
  feedQuerySchema,
} from '@rede-social/module-feed/contracts';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ApiClientError, bootstrapRedirectPath } from '@/lib/bootstrap';
import {
  COMMUNITY_LAZY_TABS,
  COMMUNITY_TAB_SCAN_PAGES,
  COMMUNITY_TAB_SCAN_TARGET,
  type CommunityDocumentRow,
  type CommunityLazyTab,
  communityDocumentRows,
  communityTabQuery,
  inCommunityTab,
  scansCommunityTab,
} from '@/lib/community-tabs';
import { getFeed } from '@/lib/feed';
import { attachmentDescriptor } from '@/lib/feed-view';
import {
  gridTileView,
  type ProfileGridTileView,
  type TileTranslator,
} from '@/lib/profile-grid-view';

/**
 * One page of a community tab (2026-12-01): the tiles of a grid tab or the rows of "Documentos", and
 * the cursor to continue from. `found` is how many posts this request kept, so the client can tell
 * "nothing in the newest posts, look further back" from "nothing at all" (`nextCursor` null).
 */
export type CommunityTabPageResult =
  | {
      ok: true;
      tiles: ProfileGridTileView[];
      documents: CommunityDocumentRow[];
      nextCursor: string | null;
      found: number;
    }
  | { ok: false };

/**
 * A READ only: the same `GET /v1/feed?communityId=` the feed tab makes (plus `media=video` for the
 * videos), as THIS viewer. The API stays the authority on what the viewer may see; this action never
 * writes and never widens a page.
 *
 * Videos and the full grid are one API page each. "Documentos" and "Posts estáticos" have no API
 * filter: they read up to `COMMUNITY_TAB_SCAN_PAGES` pages of 25 and keep what matches, stopping at
 * `COMMUNITY_TAB_SCAN_TARGET` matches or at the community's last page.
 */
export async function loadCommunityTabPageAction(
  communityId: string,
  tab: CommunityLazyTab,
  cursor: string | null,
): Promise<CommunityTabPageResult> {
  if (!(COMMUNITY_LAZY_TABS as readonly string[]).includes(tab)) return { ok: false };
  const query = feedQuerySchema.safeParse({
    communityId,
    ...communityTabQuery(tab),
    ...(cursor ? { cursor } : {}),
  });
  if (!query.success || !query.data.communityId) return { ok: false };

  const scan = scansCommunityTab(tab);
  const matches: FeedPost[] = [];
  let next: string | null = query.data.cursor ?? null;
  let pages = 0;
  let refusal: string | null = null;
  let failed = false;
  try {
    do {
      const page = await getFeed({
        communityId: query.data.communityId,
        media: query.data.media,
        cursor: next ?? undefined,
        limit: scan ? FEED_MAX_PAGE_SIZE : FEED_GRID_PAGE_SIZE,
      });
      pages += 1;
      for (const post of page.items) if (inCommunityTab(post, tab)) matches.push(post);
      next = page.nextCursor;
    } while (
      scan &&
      next !== null &&
      pages < COMMUNITY_TAB_SCAN_PAGES &&
      matches.length < COMMUNITY_TAB_SCAN_TARGET
    );
  } catch (error) {
    failed = true;
    if (error instanceof ApiClientError) refusal = bootstrapRedirectPath(error);
    // Shape only: a caption or a display name is member content and never reaches a log line.
    if (!refusal) console.error('communities.tab_page_failed', { tab, error: String(error) });
  }
  // `redirect()` throws in Next 16: it runs outside the try, never swallowed by its catch.
  if (refusal) redirect(refusal);
  if (failed) return { ok: false };

  if (tab === 'documentos') {
    const tf = await getTranslations('feed');
    return {
      ok: true,
      tiles: [],
      documents: matches.flatMap((post) =>
        communityDocumentRows(post, (item) => attachmentDescriptor(item, tf)),
      ),
      nextCursor: next,
      found: matches.length,
    };
  }
  const tp = await getTranslations('profile');
  const tile: TileTranslator = (key, values) => tp(key as never, values as never);
  return {
    ok: true,
    tiles: matches.map((post) => gridTileView(post, tile)),
    documents: [],
    nextCursor: next,
    found: matches.length,
  };
}
