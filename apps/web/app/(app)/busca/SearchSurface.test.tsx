// @vitest-environment happy-dom
import { FEED_SEARCH_MAX_CHARS } from '@rede-social/module-feed/contracts';
import type { FeedPageOutcome, PostCardView } from '@rede-social/module-feed/ui';
import { ToastProvider } from '@rede-social/ui';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedSurfaceProps } from '@/components/feed/FeedSurface';
import type { SearchPageOutcome } from './actions';
import type { SearchSurfaceProps } from './SearchSurface';

/**
 * 12.8-10 (SRCH-24 to SRCH-28; D-931, D-936, D-938; UI-D-925, UI-D-926, UI-D-927, UI-D-928, UI-D-932,
 * UI-D-933, UI-D-934) — the search page's client surface, with fake timers and a mocked router.
 *
 * The feed's `FeedSurface` is replaced by a stand-in that records the props it gets and renders the
 * REAL `FeedList` (so the cards, the empty card and the retry line are the shipped ones, and the focus
 * order is read off a real card). The server actions are stubs; the term is a sentinel ASCII string so
 * a logged marker can be found.
 */

const { router, surfaces, mounts } = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
  surfaces: [] as FeedSurfaceProps[],
  mounts: { count: 0 },
}));

vi.mock('next/navigation', () => ({ useRouter: () => router }));

vi.mock('motion/react', async () => {
  const { createElement, forwardRef } = await import('react');
  const MOTION_ONLY = new Set(['initial', 'animate', 'exit', 'transition', 'variants', 'layout']);
  const cache = new Map<string, unknown>();
  const proxy = new Proxy(
    {},
    {
      get: (_target, tag: string) => {
        const cached = cache.get(tag);
        if (cached) return cached;
        const component = forwardRef((props: Record<string, unknown>, ref: unknown) => {
          const plain: Record<string, unknown> = {};
          for (const [key, value] of Object.entries(props)) {
            if (!MOTION_ONLY.has(key)) plain[key] = value;
          }
          return createElement(tag, { ...plain, ref });
        });
        cache.set(tag, component);
        return component;
      },
    },
  );
  return {
    motion: proxy,
    AnimatePresence: ({ children }: { children?: unknown }) => children,
    useReducedMotion: () => true,
  };
});

vi.mock('@/components/feed/FeedSurface', async () => {
  const { useEffect } = await import('react');
  const { FeedList } = await import('@rede-social/module-feed/ui');
  return {
    FeedSurface: (props: FeedSurfaceProps) => {
      surfaces.push(props);
      useEffect(() => {
        mounts.count += 1;
      }, []);
      const { share: _share, menu, reels: _reels, communityId: _community, ...list } = props;
      return <FeedList {...list} onShare={() => {}} onMore={menu ? () => {} : undefined} />;
    },
  };
});

const { SearchSurface } = await import('./SearchSurface');

const MARKER = 'zxqmarker';
const GENERIC = 'generic-error-copy';

const listLabels: FeedSurfaceProps['labels'] = {
  region: 'region-label',
  more: 'more-label',
  carousel: 'carousel-label',
  attachmentError: 'attachment-error',
  like: 'like-label',
  unlike: 'unlike-label',
  comment: 'comment-label',
  share: 'share-label',
  moreOptions: 'more-options-label',
  likes: { one: '{count}-like', other: '{count}-likes' },
  comments: { one: '{count}-comment', other: '{count}-comments' },
  edited: 'edited-label',
  emptyTitle: 'list-empty-title',
  emptyBody: 'list-empty-body',
  emptyBodyAuthor: 'list-empty-body-author',
  emptyCta: '',
  errorTitle: 'list-error-title',
  errorBody: 'list-error-body',
  errorRetry: 'list-error-retry',
  loadMoreError: 'load-more-error',
  loadMoreRetry: 'load-more-retry',
  createCta: '',
  createFab: '',
  genericError: GENERIC,
};

const ok = async () => ({ ok: true as const, liked: true, likeCount: 1 });

function post(n: number, caption = `caption-${n}`): PostCardView {
  return {
    id: `0000000${n}-0000-4000-8000-000000000001`,
    caption,
    author: { displayName: `author-${n}`, profileHref: `/membros/m${n}`, avatarUrl: null },
    createdAtIso: '2026-10-08T10:00:00.000Z',
    createdAtRelative: 'relative-time',
    createdAtAbsolute: 'absolute-time',
    community: null,
    shareUrl: null,
    edited: false,
    canManage: false,
    editHref: null,
    likeCount: 0,
    commentCount: 0,
    viewerLiked: false,
    ariaLabel: `post-${n}`,
    media: { mediaKind: 'none' as const, images: [], attachments: [] },
  };
}

const outcomeOk = (
  term: string,
  items: PostCardView[] = [],
  nextCursor: string | null = null,
  status?: string,
): SearchPageOutcome => ({ term, ok: true, items, nextCursor, ...(status ? { status } : {}) });

const loadMore = vi.fn<(term: string, cursor: string) => Promise<SearchPageOutcome>>();
const refresh = vi.fn<(term: string) => Promise<SearchPageOutcome>>();

function props(over: Partial<SearchSurfaceProps> = {}): SearchSurfaceProps {
  return {
    term: '',
    state: 'hint',
    items: [],
    nextCursor: null,
    status: '',
    maxChars: FEED_SEARCH_MAX_CHARS,
    labels: {
      fieldLabel: 'field-label',
      placeholder: 'field-placeholder',
      clear: 'clear-label',
      hint: 'HINT-LINE',
      emptyTitle: 'EMPTY-TITLE',
      emptyBody: 'EMPTY-BODY',
      errorTitle: 'ERROR-TITLE',
      errorBody: 'ERROR-BODY',
      errorRetry: 'ERROR-RETRY',
    },
    feed: {
      captionTruncateAt: 100,
      locale: 'pt-BR',
      labels: listLabels,
      onLike: ok,
      onUnlike: ok,
      share: { title: 'tenant', copied: 'copied', error: GENERIC },
      menu: {
        labels: {} as never,
        deletedLabel: 'deleted',
        removedLabel: 'removed',
        onDelete: (async () => ({ ok: true })) as never,
      },
    },
    loadMore,
    refresh,
    ...over,
  };
}

function ui(p: SearchSurfaceProps) {
  return (
    <ToastProvider>
      <SearchSurface {...p} />
    </ToastProvider>
  );
}

function show(p: SearchSurfaceProps) {
  const view = render(ui(p));
  return { ...view, update: (next: SearchSurfaceProps) => view.rerender(ui(next)) };
}

/** Not hidden by the `hidden` attribute (the hint is the one element shown and hidden this way). */
const isShown = (el: HTMLElement | null) => el !== null && !el.hasAttribute('hidden');
const field = () => screen.getByRole('searchbox', { name: 'field-label' }) as HTMLInputElement;
const hint = () => document.getElementById('busca-dica') as HTMLElement;
const statusLine = () => screen.getByRole('status');
const skeleton = () => screen.queryByTestId('feed-skeleton');
const cards = () => screen.queryAllByRole('article');

function type(value: string) {
  fireEvent.change(field(), { target: { value } });
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

/** Holds the router's replace open, as a navigation waiting on the server does. */
function holdReplace() {
  let release: () => void = () => {};
  router.replace.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  return async () => {
    await act(async () => {
      release();
    });
  };
}

function matchMedia(coarse: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: coarse && query === '(pointer: coarse)',
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  });
}

let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  router.push.mockReset();
  router.replace.mockReset();
  loadMore.mockReset();
  refresh.mockReset();
  surfaces.length = 0;
  mounts.count = 0;
  matchMedia(false);
  consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  );
});

afterEach(() => {
  const logged = consoleSpies.flatMap((spy) => spy.mock.calls).flat();
  expect(JSON.stringify(logged)).not.toContain(MARKER);
  for (const spy of consoleSpies) spy.mockRestore();
  cleanup();
  vi.useRealTimers();
});

describe('SearchSurface - the field, the pause and the URL (SRCH-24, D-931, D-936)', () => {
  it('typing two characters writes nothing and the hint stays', () => {
    show(props());
    type('ab');
    advance(1000);

    expect(router.replace).not.toHaveBeenCalled();
    expect(isShown(hint())).toBe(true);
    expect(hint().textContent).toContain('HINT-LINE');
  });

  it('three characters write nothing at 299 ms and replace the URL at 300 ms, never push', () => {
    show(props());
    type('abc');
    advance(299);
    expect(router.replace).not.toHaveBeenCalled();

    advance(1);
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledWith('/busca?q=abc');
    expect(router.push).not.toHaveBeenCalled();
  });

  it('the written term is trimmed and collapsed', () => {
    show(props());
    type('  abc   def ');
    advance(300);

    expect(router.replace).toHaveBeenCalledWith('/busca?q=abc+def');
  });

  it('Enter writes at once and the later pause does not write a second time', () => {
    show(props());
    type('abc');
    fireEvent.submit(field().closest('form') as HTMLFormElement);

    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledWith('/busca?q=abc');

    advance(1000);
    expect(router.replace).toHaveBeenCalledTimes(1);
  });

  it('Enter on a coarse pointer blurs the field so the keyboard closes', () => {
    matchMedia(true);
    show(props());
    act(() => field().focus());
    type('abc');
    fireEvent.submit(field().closest('form') as HTMLFormElement);

    expect(document.activeElement).not.toBe(field());
  });

  it('Enter on a fine pointer keeps the focus in the field', () => {
    matchMedia(false);
    show(props());
    act(() => field().focus());
    type('abc');
    fireEvent.submit(field().closest('form') as HTMLFormElement);

    expect(document.activeElement).toBe(field());
  });

  it('Enter with a term under three characters writes the plain /busca only when the URL had a term', () => {
    show(props({ term: 'abc', state: 'ok', items: [post(1)] }));
    type('ab');
    fireEvent.submit(field().closest('form') as HTMLFormElement);

    expect(router.replace).toHaveBeenCalledWith('/busca');
  });

  it('clearing writes the plain /busca after the pause, shows the hint and leaves the field focused', () => {
    show(props({ term: 'abc', state: 'ok', items: [post(1)], status: 'SETTLED' }));
    expect(document.body.contains(screen.queryByRole('button', { name: 'clear-label' }))).toBe(
      true,
    );

    fireEvent.click(screen.getByRole('button', { name: 'clear-label' }));

    expect(field().value).toBe('');
    expect(document.activeElement).toBe(field());
    expect(isShown(hint())).toBe(true);
    expect(document.body.contains(screen.queryByRole('button', { name: 'clear-label' }))).toBe(
      false,
    );

    advance(300);
    expect(router.replace).toHaveBeenCalledWith('/busca');
  });

  it('a changed term prop the field did not write moves the field (back, forward, a link)', () => {
    const view = show(props({ term: 'abc', state: 'ok', items: [post(1)] }));
    expect(field().value).toBe('abc');

    view.update(props({ term: 'xyz', state: 'ok', items: [post(2)] }));
    expect(field().value).toBe('xyz');

    view.update(props({ term: '', state: 'hint' }));
    expect(field().value).toBe('');
    advance(1000);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('the landing of the term the field itself wrote never overwrites what the member types next', () => {
    const view = show(props());
    type('abc');
    advance(300);
    type('abcd');
    // The first write lands while the member has already typed one more letter.
    view.update(props({ term: 'abc', state: 'ok', items: [post(1)] }));

    expect(field().value).toBe('abcd');
    advance(300);
    expect(router.replace).toHaveBeenLastCalledWith('/busca?q=abcd');
    view.update(props({ term: 'abcd', state: 'ok', items: [post(1)] }));
    expect(field().value).toBe('abcd');
  });

  it('two quick writes end with the last one: erasing back to the URL term still writes it', () => {
    show(props({ term: 'abc', state: 'ok', items: [post(1)] }));
    type('abcd');
    advance(300);
    type('abc');
    advance(300);

    expect(router.replace).toHaveBeenNthCalledWith(1, '/busca?q=abcd');
    expect(router.replace).toHaveBeenNthCalledWith(2, '/busca?q=abc');
  });

  it('the field is focused on mount only when the URL carries no term', () => {
    const empty = show(props());
    expect(document.activeElement).toBe(field());
    empty.unmount();

    show(props({ term: 'abc', state: 'ok', items: [post(1)] }));
    expect(document.activeElement).not.toBe(field());
  });

  it('carries the contract cap and the search attributes, described by the hint', () => {
    show(props());

    expect(field().getAttribute('maxlength')).toBe(String(FEED_SEARCH_MAX_CHARS));
    expect(field().getAttribute('enterkeyhint')).toBe('search');
    expect(field().getAttribute('autocapitalize')).toBe('off');
    expect(field().getAttribute('autocorrect')).toBe('off');
    expect(field().getAttribute('spellcheck')).toBe('false');
    expect(field().getAttribute('aria-describedby')).toBe('busca-dica');
    expect(document.body.contains(screen.getByRole('search', { name: 'field-label' }))).toBe(true);
  });
});

describe('SearchSurface - the hint (D-937, UI-D-927)', () => {
  it('is one paragraph with the secondary style, no icon and no alert, in the empty state', () => {
    show(props());

    expect(hint().tagName).toBe('P');
    expect(Array.from(hint().classList)).toEqual(
      expect.arrayContaining(['text-sm', 'font-normal', 'text-text-secondary']),
    );
    expect(hint().querySelector('svg')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(hint().textContent).toContain('HINT-LINE');
  });

  it('is the same sentence for one or two characters and hidden, yet describing the field, from three', () => {
    show(props());
    type('a');
    const first = hint().textContent;
    type('ab');
    expect(hint().textContent).toBe(first);
    expect(isShown(hint())).toBe(true);

    type('abc');
    expect(isShown(hint())).toBe(false);
    expect(hint().hasAttribute('hidden')).toBe(true);
    expect(field().getAttribute('aria-describedby')).toBe(hint().id);
  });

  it('is visible again for a searchable term the API answered 400 for (UIC-12)', () => {
    show(props({ term: 'abc', state: 'hint' }));

    expect(isShown(hint())).toBe(true);
    expect(cards()).toHaveLength(0);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('SearchSurface - what the body shows at each moment (UI-D-926, the four parts)', () => {
  it('(1) during the pause the old list stays, no skeleton, nothing written, the status unchanged', () => {
    show(props({ term: 'abc', state: 'ok', items: [post(1), post(2)], status: 'SETTLED-ABC' }));
    type('abcd');
    advance(299);

    expect(cards()).toHaveLength(2);
    expect(skeleton()).toBeNull();
    expect(router.replace).not.toHaveBeenCalled();
    expect(statusLine().textContent).toContain('SETTLED-ABC');
  });

  it('(2) under three characters the hint enters at once: no skeleton, no request, status cleared, then the plain URL', () => {
    show(props({ term: 'abc', state: 'ok', items: [post(1), post(2)], status: 'SETTLED-ABC' }));
    type('ab');

    expect(isShown(hint())).toBe(true);
    expect(cards()).toHaveLength(0);
    expect(skeleton()).toBeNull();
    expect(statusLine().textContent).toBe('');
    expect(router.replace).not.toHaveBeenCalled();
    expect(loadMore).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();

    advance(300);
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledWith('/busca');
  });

  it('(3) from three characters the skeleton takes the WHOLE body once the pause ends, the old list is gone', async () => {
    const settle = holdReplace();
    show(props({ term: 'abc', state: 'ok', items: [post(1), post(2)], status: 'SETTLED-ABC' }));
    type('abcd');
    expect(cards()).toHaveLength(2);

    advance(300);

    expect(router.replace).toHaveBeenCalledWith('/busca?q=abcd');
    expect(document.body.contains(skeleton())).toBe(true);
    expect(screen.getAllByTestId('feed-skeleton')).toHaveLength(1);
    expect(cards()).toHaveLength(0);
    expect(
      (document.querySelector('[data-search-results]') as HTMLElement).getAttribute('aria-busy'),
    ).toBe('true');
    // The field stays editable and shows nothing of its own while the read is in flight.
    expect(field().disabled).toBe(false);
    expect(field().value).toBe('abcd');
    expect(screen.queryByRole('progressbar')).toBeNull();

    await settle();
    expect(
      (document.querySelector('[data-search-results]') as HTMLElement).hasAttribute('aria-busy'),
    ).toBe(false);
  });

  it('(3b) the same through Enter, and typing and clearing stay possible while it is in flight', async () => {
    const settle = holdReplace();
    show(props({ term: 'abc', state: 'ok', items: [post(1)], status: 'SETTLED-ABC' }));
    type('abcd');
    fireEvent.submit(field().closest('form') as HTMLFormElement);

    expect(document.body.contains(skeleton())).toBe(true);
    type('abcde');
    expect(field().value).toBe('abcde');
    type('ab');
    expect(skeleton()).toBeNull();
    expect(isShown(hint())).toBe(true);
    await settle();
  });

  it('(4) the status line holds the last settled sentence while a read is in flight and changes only when a read settles', async () => {
    const settle = holdReplace();
    const view = show(props({ term: 'abc', state: 'ok', items: [post(1)], status: 'SETTLED-ABC' }));
    type('abcd');
    expect(statusLine().textContent).toContain('SETTLED-ABC');
    type('abcde');
    expect(statusLine().textContent).toContain('SETTLED-ABC');
    advance(300);
    expect(document.body.contains(skeleton())).toBe(true);
    expect(statusLine().textContent).toContain('SETTLED-ABC');

    await settle();
    view.update(props({ term: 'abcde', state: 'ok', items: [post(2)], status: 'SETTLED-ABCDE' }));
    expect(statusLine().textContent).toContain('SETTLED-ABCDE');
  });

  it('the status line is a polite, atomic, screen-reader-only status region between the field and the body', () => {
    show(props({ term: 'abc', state: 'ok', items: [post(1)], status: 'SETTLED-ABC' }));

    const line = statusLine();
    expect(line.getAttribute('aria-live')).toBe('polite');
    expect(line.getAttribute('aria-atomic')).toBe('true');
    expect(Array.from(line.classList)).toEqual(expect.arrayContaining(['sr-only']));
    expect(line.compareDocumentPosition(field()) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(
      line.compareDocumentPosition(screen.getByRole('article')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('arriving results never move focus', () => {
    const view = show(props());
    act(() => field().focus());
    type('abc');
    view.update(props({ term: 'abc', state: 'ok', items: [post(1)], status: 'S' }));

    expect(document.activeElement).toBe(field());
  });
});

describe('SearchSurface - the results (D-933, D-935, UI-D-929)', () => {
  it('draws the feed list keyed by the term, highlighted with it, with no sheet, no Reels and no compose control', () => {
    show(props({ term: 'abc', state: 'ok', items: [post(1, 'xx abc yy')], status: 'S' }));

    const surface = surfaces.at(-1) as FeedSurfaceProps;
    expect(surface.highlight).toBe('abc');
    expect(surface.canPost).toBe(false);
    expect(surface).not.toHaveProperty('comments');
    expect(surface.reels).toBeUndefined();
    expect(surface.createHref).toBeUndefined();
    expect((document.querySelector('mark') as HTMLElement).textContent).toContain('abc');
  });

  it('a tap on the comment control navigates to the post and never opens a sheet', () => {
    const item = { ...post(1), commentCount: 3 };
    show(props({ term: 'abc', state: 'ok', items: [item], status: 'S' }));

    fireEvent.click(screen.getByRole('button', { name: 'comment-label' }));
    expect(router.push).toHaveBeenCalledWith(`/post/${item.id}`);
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '3-comments' }));
    expect(router.push).toHaveBeenCalledTimes(2);
  });

  it('keys the list by the term: a new term remounts it so its state cannot leak', () => {
    const view = show(props({ term: 'abc', state: 'ok', items: [post(1)], status: 'S' }));
    expect(mounts.count).toBe(1);

    view.update(props({ term: 'abcd', state: 'ok', items: [post(2)], status: 'S' }));
    expect(mounts.count).toBe(2);

    view.update(props({ term: 'abcd', state: 'ok', items: [post(2)], status: 'S2' }));
    expect(mounts.count).toBe(2);
  });

  it('keeps the API order and renders nothing at the end of the list', () => {
    show(props({ term: 'abc', state: 'ok', items: [post(3), post(1), post(2)], status: 'S' }));

    expect(cards().map((card) => card.getAttribute('aria-label'))).toEqual([
      'post-3',
      'post-1',
      'post-2',
    ]);
    expect(document.querySelector('[data-infinite-scroll-skeleton]')).toBeNull();
    expect(screen.queryByText(/fim/i)).toBeNull();
  });

  it('the first card holds its tabbable controls in the UI-D-934 order, with the "mais" button and the count', () => {
    const long = `abc ${'x'.repeat(160)}`;
    const item: PostCardView = {
      ...post(1, long),
      shareUrl: 'https://tenant.test/post/1',
      commentCount: 2,
    };
    show(props({ term: 'abc', state: 'ok', items: [item, post(2)], status: 'S' }));

    const first = screen.getAllByRole('article')[0] as HTMLElement;
    const stops = Array.from(
      first.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]'),
    )
      .filter((el) => el !== first && el.getAttribute('tabindex') !== '-1')
      .map((el) => el.getAttribute('aria-label') ?? el.textContent?.trim() ?? '');

    expect(stops).toEqual([
      expect.stringContaining('author-1'),
      'more-options-label',
      'more-label',
      'like-label',
      'comment-label',
      'share-label',
      '2-comments',
    ]);
  });
});

describe('SearchSurface - paging and the stale drop (SRCH-25, T-12.8-12)', () => {
  it('forwards the cursor untouched with the term on screen and answers the list its own outcome', async () => {
    loadMore.mockResolvedValue(outcomeOk('abc', [post(2)], 'next-2'));
    show(props({ term: 'abc', state: 'ok', items: [post(1)], nextCursor: 'c1', status: 'S' }));

    const surface = surfaces.at(-1) as FeedSurfaceProps;
    const page = await surface.onLoadMore('c1');

    expect(loadMore).toHaveBeenCalledWith('abc', 'c1');
    expect(page).toEqual({ ok: true, items: [post(2)], nextCursor: 'next-2' });
  });

  it('a late answer for a term the member has since replaced is discarded as a failure', async () => {
    let resolve: (value: SearchPageOutcome) => void = () => {};
    loadMore.mockImplementation(
      () =>
        new Promise<SearchPageOutcome>((r) => {
          resolve = r;
        }),
    );
    const view = show(
      props({ term: 'abc', state: 'ok', items: [post(1)], nextCursor: 'c1', status: 'S' }),
    );
    const stale = surfaces.at(-1) as FeedSurfaceProps;
    const pendingPage = stale.onLoadMore('c1');

    view.update(props({ term: 'abcd', state: 'ok', items: [post(5)], nextCursor: null }));
    resolve(outcomeOk('abc', [post(9)], 'x'));

    await expect(pendingPage).resolves.toEqual({ ok: false } satisfies FeedPageOutcome);
  });

  it('a failed page answers the list a failure, which keeps every card and shows its inline retry', async () => {
    const callbacks: IntersectionObserverCallback[] = [];
    class Observer {
      constructor(cb: IntersectionObserverCallback) {
        callbacks.push(cb);
      }
      observe() {}
      disconnect() {}
      unobserve() {}
      takeRecords() {
        return [];
      }
    }
    vi.stubGlobal('IntersectionObserver', Observer);
    loadMore.mockResolvedValue({ term: 'abc', ok: false });
    show(
      props({
        term: 'abc',
        state: 'ok',
        items: [post(1), post(2)],
        nextCursor: 'c1',
        status: 'S',
      }),
    );

    await act(async () => {
      callbacks.at(-1)?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as never);
    });

    expect(document.body.contains(document.querySelector('[data-feed-page-error]'))).toBe(true);
    expect(document.body.contains(screen.getByText('load-more-error'))).toBe(true);
    expect(cards()).toHaveLength(2);
    vi.unstubAllGlobals();
  });

  it('a pull to refresh re-reads page one of the same term and moves the status line to the new sentence', async () => {
    refresh.mockResolvedValue(outcomeOk('abc', [post(7)], null, 'REFRESHED'));
    show(props({ term: 'abc', state: 'ok', items: [post(1)], status: 'SETTLED-ABC' }));

    const surface = surfaces.at(-1) as FeedSurfaceProps;
    let page: FeedPageOutcome | undefined;
    await act(async () => {
      page = await surface.onRefresh();
    });

    expect(refresh).toHaveBeenCalledWith('abc');
    expect(page).toEqual({ ok: true, items: [post(7)], nextCursor: null });
    expect(statusLine().textContent).toContain('REFRESHED');
  });
});

describe('SearchSurface - empty and error (SRCH-26, UI-D-932, UI-D-933)', () => {
  it('a zero-post first page is the empty card with the term as text, a body and no action', () => {
    const hostile = '<img src=x onerror=alert(1)>';
    show(
      props({
        term: hostile,
        state: 'ok',
        items: [],
        status: 'NONE',
        labels: { ...props().labels, emptyTitle: `Nada para “${hostile}”` },
      }),
    );

    expect(screen.getByRole('heading', { level: 3 }).textContent).toContain(hostile);
    expect(document.querySelector('img')).toBeNull();
    expect(document.body.contains(screen.getByText('EMPTY-BODY'))).toBe(true);
    expect(document.querySelector('[data-search-results] button')).toBeNull();
    expect(cards()).toHaveLength(0);
    expect(skeleton()).toBeNull();
    expect(isShown(hint())).toBe(false);
  });

  it('a failed first read is the error card with the field still filled and editable, no toast', () => {
    show(props({ term: 'abc', state: 'error', status: 'Failed-sentence' }));

    expect(document.body.contains(screen.getByText('ERROR-TITLE'))).toBe(true);
    expect(document.body.contains(screen.getByText('ERROR-BODY'))).toBe(true);
    expect(document.body.contains(screen.getByRole('button', { name: 'ERROR-RETRY' }))).toBe(true);
    expect(field().value).toBe('abc');
    expect(field().disabled).toBe(false);
    expect(statusLine().textContent).toContain('Failed-sentence');
    expect(screen.queryByText(GENERIC)).toBeNull();
    type('abcd');
    expect(field().value).toBe('abcd');
  });

  it('the retry re-reads page one of the SAME term; a second failure shows the same card with no toast', async () => {
    refresh.mockResolvedValue({ term: 'abc', ok: false });
    show(props({ term: 'abc', state: 'error', status: 'Failed-sentence' }));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'ERROR-RETRY' }));
    });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledWith('abc');
    expect(document.body.contains(screen.getByText('ERROR-TITLE'))).toBe(true);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'ERROR-RETRY' }));
    });
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(document.body.contains(screen.getByText('ERROR-TITLE'))).toBe(true);
    expect(screen.queryByText(GENERIC)).toBeNull();
    expect(field().value).toBe('abc');
  });

  it('a second tap while a retry is in flight is ignored', async () => {
    let resolve: (value: SearchPageOutcome) => void = () => {};
    refresh.mockImplementation(
      () =>
        new Promise<SearchPageOutcome>((r) => {
          resolve = r;
        }),
    );
    show(props({ term: 'abc', state: 'error', status: 'Failed-sentence' }));

    const retry = screen.getByRole('button', { name: 'ERROR-RETRY' });
    await act(async () => {
      fireEvent.click(retry);
      fireEvent.click(retry);
    });
    expect(refresh).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolve({ term: 'abc', ok: false });
    });
  });

  it('a successful retry shows page one in the feed list and the settled sentence', async () => {
    refresh.mockResolvedValue(outcomeOk('abc', [post(1), post(2)], null, 'RECOVERED'));
    show(props({ term: 'abc', state: 'error', status: 'Failed-sentence' }));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'ERROR-RETRY' }));
    });

    expect(screen.queryByText('ERROR-TITLE')).toBeNull();
    expect(cards()).toHaveLength(2);
    expect(statusLine().textContent).toContain('RECOVERED');
  });

  it('a retry that answers after the member changed the term is discarded', async () => {
    let resolve: (value: SearchPageOutcome) => void = () => {};
    refresh.mockImplementation(
      () =>
        new Promise<SearchPageOutcome>((r) => {
          resolve = r;
        }),
    );
    const view = show(props({ term: 'abc', state: 'error', status: 'Failed-sentence' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'ERROR-RETRY' }));
    });

    view.update(props({ term: 'abcd', state: 'error', status: 'Failed-sentence' }));
    await act(async () => {
      resolve(outcomeOk('abc', [post(9)]));
    });

    expect(cards()).toHaveLength(0);
    expect(document.body.contains(screen.getByText('ERROR-TITLE'))).toBe(true);
  });
});

describe('SearchSurface - nothing about the term is logged or stored (D-943, T-12.8-10)', () => {
  it('typing, searching and a failed retry write no console line that holds the term', async () => {
    refresh.mockRejectedValue(new Error(`boom ${MARKER}`));
    show(props({ term: MARKER, state: 'error', status: 'F' }));
    type(`${MARKER}x`);
    advance(300);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'ERROR-RETRY' }));
    });

    // The afterEach hook asserts no console call carried the marker; the folder's source holds no
    // client store and no raw-HTML sink (the plan's negative grep).
    expect(router.push).not.toHaveBeenCalled();
  });
});
