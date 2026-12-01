'use client';

import {
  FeedListSkeleton,
  type FeedPageOutcome,
  type PostCardView,
} from '@rede-social/module-feed/ui';
import { Button, EmptyState, SearchBar, useDebounce } from '@rede-social/ui';
import { SearchX, TriangleAlert } from 'lucide-react';
import { useRouter } from 'next/navigation';
import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
  useTransition,
} from 'react';
import { FeedSurface, type FeedSurfaceProps } from '@/components/feed/FeedSurface';
import { isSearchableTerm, searchTermOf, searchUrl } from '@/lib/search-term';
import type { SearchPageOutcome } from './actions';

/**
 * The search page's client surface (12.8-10, SRCH-24 to SRCH-28; D-931, D-936, D-938; UI-D-925,
 * UI-D-926, UI-D-927, UI-D-928, UI-D-932, UI-D-933, UI-D-934).
 *
 * **The URL is the source of truth**, the way `/membros` does it (`MembersList`): the field is local
 * state; a 300 ms debounce of its trimmed value, or Enter, writes `?q=` with `router.replace` inside a
 * transition (never `push`), and the SERVER answers with page one for that term. The field follows an
 * external change of the URL's term (a link to `/busca`, the browser's back and forward) and never
 * fights the member's own typing: the terms the field itself wrote are remembered until they land.
 *
 * **What the body shows at each moment** (UI-D-926, four parts, each a named test case):
 *  1. during the 300 ms pause there is no write and no request, so the body keeps what the server last
 *     rendered (the old list, the hint or the empty card) and the status line does not change;
 *  2. under three characters, derived from the field's OWN value, the hint enters at once, with no
 *     skeleton and no request, the status line is cleared and the list is gone (so any in-flight read of
 *     the previous term can no longer append: the list is keyed by the term);
 *  3. from three characters, while the transition is pending, the skeleton takes the WHOLE body;
 *  4. the status line changes only when a read settles (the server renders a new page, a re-read
 *     answers), or is cleared by (2).
 *
 * Every word arrives as a prop built on the server from the catalog; nothing here is a literal. Nothing
 * here logs, stores or caches the term (D-943); a term is rendered only as React text.
 */

export interface SearchSurfaceLabels {
  fieldLabel: string;
  placeholder: string;
  clear: string;
  hint: string;
  /** The empty card's title, with the trimmed term already inside it as text. */
  emptyTitle: string;
  emptyBody: string;
  errorTitle: string;
  errorBody: string;
  errorRetry: string;
}

export interface SearchSurfaceProps {
  /** The URL's term, normalised by the page (`searchTermOf`); the URL, not this component, is the truth. */
  term: string;
  /** What the server rendered for that term: the hint (short, or a 400), page one, or a failed read. */
  state: 'hint' | 'ok' | 'error';
  items: PostCardView[];
  nextCursor: string | null;
  /** The finished sentence of the settled read (`''` for the hint), written to the status line. */
  status: string;
  /** The contract's term cap, `FEED_SEARCH_MAX_CHARS`, passed by the page. */
  maxChars: number;
  labels: SearchSurfaceLabels;
  /** What the feed's own list needs, composed on the server exactly as the community page does. */
  feed: Pick<
    FeedSurfaceProps,
    'captionTruncateAt' | 'locale' | 'labels' | 'onLike' | 'onUnlike' | 'share' | 'menu'
  >;
  loadMore: (term: string, cursor: string) => Promise<SearchPageOutcome>;
  refresh: (term: string) => Promise<SearchPageOutcome>;
}

const HINT_ID = 'busca-dica';

/** The term a field value would write: the trimmed term when searchable, else none. */
function writableTerm(value: string): string {
  const term = searchTermOf(value);
  return isSearchableTerm(term) ? term : '';
}

/** A re-read of page one that settled after the server's render (a retry or a pull to refresh). */
interface Reread {
  /** The `items` prop the server rendered when the re-read was asked: a new render invalidates it. */
  base: PostCardView[];
  term: string;
  items: PostCardView[];
  nextCursor: string | null;
  status: string;
}

export function SearchSurface({
  term,
  state,
  items,
  nextCursor,
  status,
  maxChars,
  labels,
  feed,
  loadMore,
  refresh,
}: SearchSurfaceProps) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [value, setValue] = useState(term);
  const debounced = useDebounce(value, 300);
  const [pending, startNavigation] = useTransition();

  /** The member has typed (or cleared): only then does the pause write the URL. */
  const touched = useRef(false);
  /** The term the field last wrote and the URL has not shown yet; `null` when the URL is the intent. */
  const lastWrite = useRef<string | null>(null);
  /** Every term the field wrote that has not landed in the URL yet, oldest first. */
  const writes = useRef<string[]>([]);
  /** The term on screen NOW, for the stale-answer check of the paging wrappers. */
  const termOnScreen = useRef(term);

  // The URL's term changed. One the field wrote is simply landing (typing is never overwritten); any
  // other (a link to `/busca`, back, forward) moves the field.
  useEffect(() => {
    termOnScreen.current = term;
    const at = writes.current.indexOf(term);
    if (at >= 0) {
      writes.current.splice(0, at + 1);
      if (writes.current.length === 0) lastWrite.current = null;
      return;
    }
    writes.current = [];
    lastWrite.current = null;
    touched.current = false;
    setValue(term);
  }, [term]);

  /** One write, shared by the pause and by Enter: the last one wins and a repeat is not written twice. */
  const write = useCallback(
    (next: string) => {
      if (next === (lastWrite.current ?? term)) return;
      lastWrite.current = next;
      writes.current.push(next);
      startNavigation(() => router.replace(searchUrl(next)));
    },
    [router, term],
  );

  useEffect(() => {
    if (!touched.current) return;
    write(writableTerm(debounced));
  }, [debounced, write]);

  const onChange = (next: string) => {
    touched.current = true;
    setValue(next);
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    touched.current = true;
    write(writableTerm(value));
    // A phone's keyboard would cover the results; a desktop keeps the caret where it was.
    if (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) {
      inputRef.current?.blur();
    }
  };

  // The member's own value decides what the body may show, never the debounced value or the URL.
  const typedSearchable = isSearchableTerm(searchTermOf(value));
  const skeleton = typedSearchable && pending;

  // A re-read that settled after the server's render (the first-read retry, pull to refresh).
  const [reread, setReread] = useState<Reread | null>(null);
  const current = reread && reread.base === items && reread.term === term ? reread : null;
  // Only a recovered first read replaces the server's page; after a pull to refresh the list holds
  // the new page itself and only the status line follows.
  const recovered = current !== null && state === 'error';
  const shownState = recovered ? 'ok' : state;
  const shownItems = recovered ? current.items : items;
  const shownCursor = recovered ? current.nextCursor : nextCursor;
  const shownStatus = current ? current.status : status;

  const openPost = useCallback(
    (postId: string) => router.push(`/post/${encodeURIComponent(postId)}`),
    [router],
  );

  /** An answer for a term that is no longer on screen is dropped as a failure; it can never append. */
  const loadMoreFor = useCallback(
    async (cursor: string): Promise<FeedPageOutcome> => {
      const page = await loadMore(term, cursor);
      if (!page.ok || page.term !== termOnScreen.current) return { ok: false };
      return { ok: true, items: page.items, nextCursor: page.nextCursor };
    },
    [loadMore, term],
  );

  const refreshFor = useCallback(async (): Promise<FeedPageOutcome> => {
    const page = await refresh(term);
    if (!page.ok || page.term !== termOnScreen.current) return { ok: false };
    setReread({
      base: items,
      term: page.term,
      items: page.items,
      nextCursor: page.nextCursor,
      status: page.status ?? '',
    });
    return { ok: true, items: page.items, nextCursor: page.nextCursor };
  }, [refresh, term, items]);

  // The first-read retry: one read in flight, a second tap while it runs is ignored, a failure leaves
  // the same card with no toast and no escalation (UI-D-933, UIC-33).
  const retrying = useRef(false);
  const [retryBusy, setRetryBusy] = useState(false);
  const retryFirstRead = async () => {
    if (retrying.current) return;
    retrying.current = true;
    setRetryBusy(true);
    try {
      const page = await refresh(term);
      if (page.ok && page.term === termOnScreen.current) {
        setReread({
          base: items,
          term: page.term,
          items: page.items,
          nextCursor: page.nextCursor,
          status: page.status ?? '',
        });
      }
    } catch {
      // The same card stays; nothing is logged (D-943).
    } finally {
      retrying.current = false;
      setRetryBusy(false);
    }
  };

  // The hint is the same sentence in every state that shows it. It stays in the DOM as the field's
  // description and is hidden once the term is searchable; a 400 for a searchable term the web did
  // not catch shows it again (UIC-12).
  const hintVisible = !typedSearchable || (state === 'hint' && isSearchableTerm(term) && !pending);

  let body: ReactNode = null;
  if (typedSearchable) {
    if (skeleton) {
      body = <FeedListSkeleton />;
    } else if (shownState === 'ok') {
      body = (
        <FeedSurface
          key={term}
          {...feed}
          initialItems={shownItems}
          initialCursor={shownCursor}
          canPost={false}
          highlight={term}
          onLoadMore={loadMoreFor}
          onRefresh={refreshFor}
          onOpenComments={openPost}
          empty={
            <EmptyState
              variant="card"
              icon={SearchX}
              title={labels.emptyTitle}
              body={labels.emptyBody}
            />
          }
        />
      );
    } else if (shownState === 'error') {
      body = (
        <div className="px-4 md:px-0">
          <EmptyState
            variant="card"
            icon={TriangleAlert}
            title={labels.errorTitle}
            body={labels.errorBody}
            action={
              <Button variant="outline" loading={retryBusy} onClick={retryFirstRead}>
                {labels.errorRetry}
              </Button>
            }
          />
        </div>
      );
    }
  }

  return (
    <div className="flex flex-col">
      {/* Sticky under the page header exactly as the directory's field is (`MembersList`): the header
          pins 0.5rem above the content edge and is 52px tall, so the pill pins at 2.75rem; from `md`
          the header is static and the pill owns the top of the column. */}
      <div className="sticky top-[2.75rem] z-30 bg-bg/95 px-4 pt-2 pb-3 backdrop-blur-sm md:top-0">
        {/* biome-ignore lint/a11y/useSemanticElements: a submitting form that is also the search landmark (UI-D-925); the `<search>` element is not a form. */}
        <form role="search" aria-label={labels.fieldLabel} onSubmit={onSubmit}>
          <SearchBar
            id="busca-campo"
            value={value}
            onChange={onChange}
            ariaLabel={labels.fieldLabel}
            placeholder={labels.placeholder}
            clearLabel={labels.clear}
            maxLength={maxChars}
            enterKeyHint="search"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            ariaDescribedBy={HINT_ID}
            autoFocus={term === ''}
            inputRef={inputRef}
          />
        </form>
      </div>

      {/* Written only when a read settles, never per keystroke, never during the pause, never when the
          skeleton enters: it keeps the last settled sentence and is cleared only under three typed
          characters (UI-D-926 rule 4, UI-D-934). Arriving results never move focus. */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {typedSearchable ? shownStatus : ''}
      </div>

      <p
        id={HINT_ID}
        hidden={!hintVisible}
        className="px-4 pt-4 text-sm font-normal text-text-secondary"
      >
        {labels.hint}
      </p>

      <div data-search-results aria-busy={skeleton ? 'true' : undefined}>
        {body}
      </div>
    </div>
  );
}
