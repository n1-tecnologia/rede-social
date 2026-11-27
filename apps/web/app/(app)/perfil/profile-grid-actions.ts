'use server';

import {
  FEED_GRID_PAGE_SIZE,
  type FeedPost,
  feedQuerySchema,
} from '@rede-social/module-feed/contracts';
import { redirect } from 'next/navigation';
import { ApiClientError, bootstrapRedirectPath } from '@/lib/bootstrap';
import { getFeed } from '@/lib/feed';

/**
 * The paging action of the profile's publications grid (12.6, GRID-21, GRID-27, D-909, T-12.6-35), in
 * the `social-list-actions.ts` conventions: the SAME Zod the API validates with runs BEFORE any
 * request, a session refusal becomes a navigation OUTSIDE the try/catch (Next 16: `redirect()`
 * throws), and every other failure is the one `generic` code, never the server's words.
 *
 * **It takes a membership id and an opaque cursor and NOTHING else.** An action is a public POST
 * endpoint, so the id and the cursor are untrusted: both are re-validated with `feedQuerySchema`, the
 * page size is the constant `FEED_GRID_PAGE_SIZE` (the API refuses an oversized `limit` with a 400
 * rather than clamping it, so a size must never come from a caller), and no role, audience or filter
 * is accepted. The API re-authorizes every call (follow, block, role, module), and that is the ONLY
 * authorization: this action never decides what a caller may see.
 *
 * A later page that turns 403 or 404 (the audience changed between pages: an unfollow, a block, the
 * module switched off) is the same generic failure, so the tiles already drawn stay and the inline
 * retry appears; it is never mistaken for "no more posts".
 *
 * The items stay `FeedPost`s: the client component maps them with `gridTileView`, which is pure.
 */

export type LoadMoreProfileGridResult =
  | { ok: true; items: FeedPost[]; nextCursor: string | null }
  | { ok: false; code: 'generic' };

export async function loadMoreProfileGridAction(
  membershipId: string,
  cursor: string,
): Promise<LoadMoreProfileGridResult> {
  // An empty or missing cursor would be the FIRST page again and loop the sentinel, so the action
  // refuses it itself: `feedQuerySchema` accepts an absent or empty cursor because page 1 is legal there.
  if (typeof cursor !== 'string' || cursor === '') return { ok: false, code: 'generic' };
  const query = feedQuerySchema.safeParse({ authorId: membershipId, cursor });
  if (!query.success || !query.data.authorId || !query.data.cursor) {
    return { ok: false, code: 'generic' };
  }

  let refusal: string | null = null;
  let result: LoadMoreProfileGridResult = { ok: false, code: 'generic' };
  try {
    const page = await getFeed({
      authorId: query.data.authorId,
      cursor: query.data.cursor,
      limit: FEED_GRID_PAGE_SIZE,
    });
    result = { ok: true, items: page.items, nextCursor: page.nextCursor };
  } catch (error) {
    if (error instanceof ApiClientError) refusal = bootstrapRedirectPath(error);
    // Shape only: a caption or a display name is member content and never reaches a log line.
    if (!refusal) console.error('feed.grid.load_more_failed', { error: String(error) });
  }

  if (refusal) redirect(refusal);
  return result;
}
