import {
  FEED_CAPTION_TRUNCATE_AT,
  FEED_SEARCH_MAX_CHARS,
} from '@rede-social/module-feed/contracts';
import { PageHeader } from '@rede-social/ui';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import {
  deletePostAction,
  likePostAction,
  unlikePostAction,
} from '@/app/(app)/inicio/feed-actions';
import { readAdminIconChoice } from '@/lib/admin-icon-cookie';
import { withAuthorInstagrams } from '@/lib/author-instagram';
import { requireBootstrap } from '@/lib/bootstrap';
import { loadSearchPage, type SearchPageResult } from '@/lib/feed';
import { postAdminLabel, postCardView } from '@/lib/feed-view';
import { postCardLabels, postMenuLabels, postMenuSafety } from '@/lib/registry';
import { isSearchableTerm, searchTermOf } from '@/lib/search-term';
import { primaryHostOrigin } from '@/lib/tenant-host';
import { loadMoreSearchAction, refreshSearchAction } from './actions';
import { SearchSurface } from './SearchSurface';
import { type SearchStatusTranslator, searchStatusSentence } from './status';

/**
 * `/busca` (SRCH-23, D-929, D-931, D-933, D-935, D-936, UI-D-924) — the lupa's destination, reached from
 * the topbar slot the feed module's manifest declares (UI-D-922). A destination of the top bar and not a
 * tab: no BottomNav or rail entry.
 *
 * It copies `/notificacoes`: the module gate (`feed` off for the tenant, or the platform shell, is the
 * shipped 404), the 680 px column, `PageHeader` with the title from the catalog and a back control that
 * falls to `/inicio` only on a direct entry.
 *
 * **The URL is the source of truth, read on the SERVER.** `?q=` is normalised with `searchTermOf`; only a
 * searchable term reaches `loadSearchPage`, so a shared or restored link renders page one WITH results
 * and a shorter term renders the hint with no API call (D-931). `absent` is the 404, `unavailable` the
 * first-read error card, a 400 the hint (never an error, D-938). The cards are the feed's own
 * `postCardView`, built from ONE request instant; the web never filters, re-sorts, re-counts or
 * de-duplicates what the API sent (D-927).
 *
 * The list is composed as the post page composes it: NO comment sheet (a tap on the comment control or
 * count navigates to `/post/[postId]`), the shipped menu, no Reels overlay (a tap on a video keeps
 * pausing it), `canPost={false}` and no compose control (D-935). Nothing here logs the term (D-943).
 *
 * Next 16: `searchParams` is a Promise and is awaited (`page.md`); the paging actions are `'use server'`
 * functions imported from their own file.
 */
export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const bootstrap = await requireBootstrap();
  if (!bootstrap.modules.some((module) => module.key === 'feed')) notFound();

  const [query, tf, te, locale, shareOrigin, adminIcon] = await Promise.all([
    searchParams,
    getTranslations('feed'),
    getTranslations('app.error'),
    getLocale(),
    primaryHostOrigin(),
    readAdminIconChoice(),
  ]);

  const term = searchTermOf(query.q);
  const result: SearchPageResult = isSearchableTerm(term)
    ? await loadSearchPage(term)
    : { status: 'hint' };
  if (result.status === 'absent') notFound();

  const translate = tf as unknown as SearchStatusTranslator;
  let state: 'hint' | 'ok' | 'error' = 'hint';
  let status = '';
  let items: ReturnType<typeof postCardView>[] = [];
  let nextCursor: string | null = null;
  if (result.status === 'ok') {
    state = 'ok';
    const { page, instagrams } = await withAuthorInstagrams(result.page);
    // ONE clock read for the whole page: every relative label is computed from the same instant.
    const now = Date.now();
    items = page.items.map((post) =>
      postCardView(
        post,
        now,
        tf,
        shareOrigin,
        bootstrap.tenant.timezone,
        postAdminLabel(post, tf),
        adminIcon,
        instagrams,
      ),
    );
    nextCursor = page.nextCursor;
    status = searchStatusSentence(translate, term, {
      itemCount: items.length,
      hasMore: nextCursor !== null,
    });
  } else if (result.status === 'unavailable') {
    state = 'error';
    status = searchStatusSentence(translate, term, 'error');
  }

  // The SAME block `/post/[postId]` renders its card with; `FeedList` flattens `media` into its own labels.
  const { media, ...card } = postCardLabels(tf);

  return (
    <div className="mx-auto flex w-full max-w-[680px] flex-col">
      <PageHeader
        title={tf('search.title')}
        backHref="/inicio"
        backLabel={tf('search.back')}
        className="md:static md:px-0"
      />
      <SearchSurface
        term={term}
        state={state}
        items={items}
        nextCursor={nextCursor}
        status={status}
        maxChars={FEED_SEARCH_MAX_CHARS}
        labels={{
          fieldLabel: tf('search.field.label'),
          placeholder: tf('search.field.placeholder'),
          clear: tf('search.field.clear'),
          hint: tf('search.hint'),
          emptyTitle: tf('search.empty.title', { term }),
          emptyBody: tf('search.empty.body'),
          errorTitle: tf('search.error.title'),
          errorBody: tf('search.error.body'),
          errorRetry: tf('search.error.retry'),
        }}
        feed={{
          captionTruncateAt: FEED_CAPTION_TRUNCATE_AT,
          locale,
          onLike: likePostAction,
          onUnlike: unlikePostAction,
          share: {
            title: bootstrap.tenant.displayName,
            copied: tf('share.copied'),
            error: tf('errors.generic'),
          },
          menu: {
            labels: postMenuLabels(tf),
            deletedLabel: tf('toasts.deleted'),
            removedLabel: tf('toasts.removed'),
            onDelete: deletePostAction,
            safety: postMenuSafety(bootstrap),
          },
          labels: {
            ...card,
            region: tf('search.region'),
            carousel: media.carousel,
            attachmentError: media.attachmentError,
            emptyTitle: tf('search.empty.title', { term }),
            emptyBody: tf('search.empty.body'),
            emptyBodyAuthor: tf('search.empty.body'),
            emptyCta: '',
            errorTitle: tf('search.error.title'),
            errorBody: tf('search.error.body'),
            errorRetry: tf('search.error.retry'),
            loadMoreError: tf('errors.loadMore'),
            loadMoreRetry: te('retry'),
            createCta: '',
            createFab: '',
            genericError: tf('errors.generic'),
          },
        }}
        loadMore={loadMoreSearchAction}
        refresh={refreshSearchAction}
      />
    </div>
  );
}
