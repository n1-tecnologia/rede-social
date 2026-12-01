'use server';

import { feedQuerySchema } from '@rede-social/module-feed/contracts';
import type { PostCardView } from '@rede-social/module-feed/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { readAdminIconChoice } from '@/lib/admin-icon-cookie';
import { withAuthorInstagrams } from '@/lib/author-instagram';
import { ApiClientError, bootstrapRedirectPath, getBootstrap } from '@/lib/bootstrap';
import { getFeed } from '@/lib/feed';
import { postAdminLabel, postCardView } from '@/lib/feed-view';
import { isSearchableTerm, searchTermOf } from '@/lib/search-term';
import { primaryHostOrigin } from '@/lib/tenant-host';
import { type SearchStatusTranslator, searchStatusSentence } from './status';

/**
 * The search page's two paging actions (12.8-10, SRCH-25, SRCH-26, D-935, D-938, D-943), in the
 * `comunidades/actions.ts` conventions: the SAME Zod the API validates with runs BEFORE the request
 * (a server action is a public endpoint and its arguments are untrusted), a session refusal is a
 * navigation OUTSIDE the try/catch (Next 16: `redirect()` throws), and the cursor is forwarded
 * exactly as the previous page returned it.
 *
 * **Every answer carries the term it was asked for.** The list is keyed by the term on screen; a late
 * answer of a term the member has since replaced must never append to the new list, and the surface
 * can only drop it if the answer says whose it is.
 *
 * **The term is never logged** (D-943, T-12.8-10): the failure path writes `{ status, code }` for an
 * API error and `{ kind: 'unexpected' }` for anything else, never the term, a caption, the URL or
 * `String(error)` (an error string can carry the request URL).
 *
 * **This module must not re-export anything.** Turbopack drops re-exports from a `'use server'`
 * module; the surface imports the card view type from the module's own file.
 */

export type SearchPageOutcome =
  | {
      term: string;
      ok: true;
      items: PostCardView[];
      nextCursor: string | null;
      /** Only on a re-read of page one: the sentence the status line holds once that read settles. */
      status?: string;
    }
  | { term: string; ok: false };

async function searchPage(
  term: string,
  cursor?: string,
  withStatus = false,
): Promise<SearchPageOutcome> {
  // A client value is never trusted: the same helpers the page and the field use decide again here.
  const checked = typeof term === 'string' ? searchTermOf(term) : '';
  if (!isSearchableTerm(checked)) return { term, ok: false };
  const query = feedQuerySchema.safeParse(cursor ? { q: checked, cursor } : { q: checked });
  if (!query.success) return { term, ok: false };

  let refusal: string | null = null;
  let result: SearchPageOutcome = { term, ok: false };
  try {
    // The share origin, the zone and the admin icon are resolved HERE too, not inherited from page one:
    // a server action runs in its own request, and an appended card must carry the same link and clock
    // the server-rendered cards do (FEED-07, T-04-51).
    const [{ page, instagrams }, tf, shareOrigin, bootstrap, adminIcon] = await Promise.all([
      getFeed({ q: query.data.q, cursor: query.data.cursor, limit: query.data.limit }).then(
        withAuthorInstagrams,
      ),
      getTranslations('feed'),
      primaryHostOrigin(),
      getBootstrap(),
      readAdminIconChoice(),
    ]);
    const now = Date.now();
    const timeZone = bootstrap.tenant.timezone;
    result = {
      term,
      ok: true,
      items: page.items.map((post) =>
        postCardView(
          post,
          now,
          tf,
          shareOrigin,
          timeZone,
          postAdminLabel(post, tf),
          adminIcon,
          instagrams,
        ),
      ),
      nextCursor: page.nextCursor,
      ...(withStatus
        ? {
            status: searchStatusSentence(tf as unknown as SearchStatusTranslator, checked, {
              itemCount: page.items.length,
              hasMore: page.nextCursor !== null,
            }),
          }
        : {}),
    };
  } catch (error) {
    if (error instanceof ApiClientError) {
      refusal = bootstrapRedirectPath(error);
      if (!refusal)
        console.error('feed.search.page_failed', { status: error.status, code: error.code });
    } else {
      console.error('feed.search.page_failed', { kind: 'unexpected' });
    }
  }

  if (refusal) redirect(refusal);
  return result;
}

/** The next page of a term, from the opaque cursor the previous page returned. */
export async function loadMoreSearchAction(
  term: string,
  cursor: string,
): Promise<SearchPageOutcome> {
  return searchPage(term, cursor);
}

/** Page one of the same term again: what pull-to-refresh and the first-read retry call. */
export async function refreshSearchAction(term: string): Promise<SearchPageOutcome> {
  return searchPage(term, undefined, true);
}
