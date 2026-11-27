// @vitest-environment happy-dom
import type { FeedPost } from '@rede-social/module-feed/contracts';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 12.6 (GRID-24, D-909, EP-059, EP-060, UIC-05): the paged client of the publications grid, against the
 * REAL pt-BR catalog. The claims: the first page draws in order and announces nothing; the sentinel
 * asks for the next page ONCE however many times it fires; an appended page is announced with the
 * number of tiles actually added; a repeated cursor never draws a tile twice; nothing is set after the
 * component is gone.
 */

const { loadMore } = vi.hoisted(() => ({ loadMore: vi.fn() }));

vi.mock('@/app/(app)/perfil/profile-grid-actions', () => ({
  loadMoreProfileGridAction: loadMore,
}));

vi.mock('next-intl', async (orig) => {
  const actual = await orig<typeof import('next-intl')>();
  const { join } = await import('node:path');
  const { loadMessages } = await import('@/i18n/messages');
  const messages = loadMessages(join(process.cwd(), 'messages', 'pt-BR'));
  return {
    ...actual,
    useTranslations: (namespace?: string) =>
      actual.createTranslator({ locale: 'pt-BR', messages, namespace: namespace as never }),
  };
});

type Observer = { callback: IntersectionObserverCallback; disconnected: boolean };
const observers: Observer[] = [];

class FakeIntersectionObserver {
  readonly record: Observer;
  constructor(callback: IntersectionObserverCallback) {
    this.record = { callback, disconnected: false };
    observers.push(this.record);
  }
  observe() {}
  unobserve() {}
  disconnect() {
    this.record.disconnected = true;
  }
  takeRecords() {
    return [];
  }
}

/** The sentinel comes into view: every live observer fires once (two hits = two calls). */
function hitSentinel() {
  for (const observer of observers) {
    if (observer.disconnected) continue;
    observer.callback(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      observer as unknown as IntersectionObserver,
    );
  }
}

const { ProfileGridClient } = await import('./ProfileGridClient');

const MEMBERSHIP = '22222222-2222-4222-8222-222222222222';
const HEADING = 'profile-grid-heading-x';

function uuid(n: number) {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

function post(n: number, caption = `Legenda ${n}`): FeedPost {
  return {
    id: uuid(n),
    createdAt: '2026-11-27T12:00:00.000Z',
    editedAt: null,
    caption,
    author: { membershipId: MEMBERSHIP, displayName: 'Helena Küster', avatarAssetId: null },
    likeCount: 0,
    commentCount: 0,
    viewerLiked: false,
    communityId: null,
    community: null,
    canManage: false,
    mediaKind: 'none',
    media: [],
    linkPreview: null,
  } as FeedPost;
}

const page = (from: number, count: number) =>
  Array.from({ length: count }, (_, index) => post(from + index));

const renderGrid = (over: Partial<React.ComponentProps<typeof ProfileGridClient>> = {}) =>
  render(
    <ProfileGridClient
      membershipId={MEMBERSHIP}
      initialItems={page(1, 24)}
      initialCursor="c1"
      headingId={HEADING}
      {...over}
    />,
  );

const tiles = () => screen.getAllByTestId('profile-post-tile');
const status = () => screen.getByTestId('profile-grid-status');

beforeEach(() => {
  vi.clearAllMocks();
  observers.length = 0;
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ProfileGridClient', () => {
  it('first page: 24 tiles in order, the list named by the heading id, no announcement', () => {
    renderGrid();
    expect(tiles()).toHaveLength(24);
    expect(tiles()[0]?.getAttribute('href')).toBe(`/post/${uuid(1)}`);
    expect(tiles()[23]?.getAttribute('href')).toBe(`/post/${uuid(24)}`);
    expect(screen.getByRole('list').getAttribute('aria-labelledby')).toBe(HEADING);
    expect(status().textContent).toBe('');
    expect(status().getAttribute('role')).toBe('status');
    expect(status().getAttribute('aria-live')).toBe('polite');
    expect(loadMore).not.toHaveBeenCalled();
  });

  it('the sentinel appends the next page once, announces it and keeps the order', async () => {
    loadMore.mockResolvedValue({ ok: true, items: page(25, 24), nextCursor: 'c2' });
    renderGrid();

    await act(async () => {
      hitSentinel();
    });

    expect(loadMore).toHaveBeenCalledTimes(1);
    expect(loadMore).toHaveBeenCalledWith(MEMBERSHIP, 'c1');
    expect(tiles()).toHaveLength(48);
    expect(tiles()[24]?.getAttribute('href')).toBe(`/post/${uuid(25)}`);
    expect(status().textContent).toBe('Mais 24 publicações carregadas.');
  });

  it('EP-060: two near-simultaneous sentinel hits fire ONE action call', async () => {
    let resolve: (value: unknown) => void = () => {};
    loadMore.mockReturnValue(new Promise((done) => (resolve = done)));
    renderGrid();

    await act(async () => {
      hitSentinel();
      hitSentinel();
    });
    expect(loadMore).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolve({ ok: true, items: page(25, 24), nextCursor: null });
    });
    expect(tiles()).toHaveLength(48);
  });

  it('EP-059: the same page again appends nothing twice and announces nothing', async () => {
    loadMore.mockResolvedValue({ ok: true, items: page(25, 24), nextCursor: 'c2' });
    renderGrid();

    await act(async () => {
      hitSentinel();
    });
    expect(tiles()).toHaveLength(48);
    const before = tiles().map((tile) => tile.getAttribute('href'));

    // The cursor moved on, but the API answers the same posts again (a retry after a success).
    await act(async () => {
      hitSentinel();
    });
    expect(loadMore).toHaveBeenCalledTimes(2);
    expect(tiles().map((tile) => tile.getAttribute('href'))).toEqual(before);
    expect(new Set(before).size).toBe(before.length);
  });

  it('a page that is partly seen appends only the new tiles and counts them', async () => {
    loadMore.mockResolvedValue({
      ok: true,
      items: [post(24), post(25), post(26)],
      nextCursor: null,
    });
    renderGrid();
    await act(async () => {
      hitSentinel();
    });
    expect(tiles()).toHaveLength(26);
    expect(status().textContent).toBe('Mais 2 publicações carregadas.');
  });

  it('one new tile is announced in the singular', async () => {
    loadMore.mockResolvedValue({ ok: true, items: [post(25)], nextCursor: null });
    renderGrid();
    await act(async () => {
      hitSentinel();
    });
    expect(status().textContent).toBe('Mais 1 publicação carregada.');
  });

  it('the end of the list draws nothing: no cursor, no sentinel, no skeleton', () => {
    const { container } = renderGrid({ initialCursor: null });
    expect(tiles()).toHaveLength(24);
    expect(observers).toHaveLength(0);
    expect(container.querySelector('[aria-hidden].grid')).toBeNull();
  });

  it('the in-flight row is one row of three decorative squares, never the feed-card skeleton', async () => {
    let resolve: (value: unknown) => void = () => {};
    loadMore.mockReturnValue(new Promise((done) => (resolve = done)));
    const { container } = renderGrid();

    await act(async () => {
      hitSentinel();
    });
    const row = container.querySelector('[aria-hidden="true"].grid.grid-cols-3');
    expect(row?.children).toHaveLength(3);
    expect(container.querySelector('[data-infinite-scroll-skeleton]')).toBeNull();

    await act(async () => {
      resolve({ ok: true, items: [], nextCursor: null });
    });
  });

  it('a page that resolves after unmount sets no state', async () => {
    let resolve: (value: unknown) => void = () => {};
    loadMore.mockReturnValue(new Promise((done) => (resolve = done)));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { unmount } = renderGrid();

    await act(async () => {
      hitSentinel();
    });
    unmount();
    await act(async () => {
      resolve({ ok: true, items: page(25, 24), nextCursor: 'c2' });
    });
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('UIC-10: a rejected call keeps every tile, draws the line under the last row and does not retry by itself', async () => {
    loadMore.mockRejectedValue(new Error('offline'));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderGrid();
    await act(async () => {
      hitSentinel();
    });
    expect(tiles()).toHaveLength(24);
    expect(loadMore).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Não foi possível carregar mais publicações.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeTruthy();
    expect(status().textContent).toBe('');
    errors.mockRestore();
  });

  it('a refused page (ok false) is the same failure line; the sentinel is disabled while it shows', async () => {
    loadMore.mockResolvedValue({ ok: false, code: 'generic' });
    renderGrid();
    await act(async () => {
      hitSentinel();
    });
    expect(tiles()).toHaveLength(24);
    expect(screen.getByTestId('profile-grid-error')).toBeTruthy();
    // The failed page disabled the sentinel: the observer was disconnected and none is live.
    expect(observers.filter((observer) => !observer.disconnected)).toHaveLength(0);
    await act(async () => {
      hitSentinel();
    });
    expect(loadMore).toHaveBeenCalledTimes(1);
  });

  it('the retry re-arms the sentinel and makes no call itself; the re-asked page is the SAME cursor', async () => {
    loadMore.mockResolvedValueOnce({ ok: false, code: 'generic' });
    renderGrid();
    await act(async () => {
      hitSentinel();
    });
    expect(loadMore).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    await act(async () => {});
    expect(loadMore).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('profile-grid-error')).toBeNull();
    expect(tiles()).toHaveLength(24);

    loadMore.mockResolvedValueOnce({ ok: true, items: page(25, 24), nextCursor: null });
    await act(async () => {
      hitSentinel();
    });
    expect(loadMore).toHaveBeenCalledTimes(2);
    expect(loadMore).toHaveBeenLastCalledWith(MEMBERSHIP, 'c1');
    expect(tiles()).toHaveLength(48);
  });

  it('UIC-19: at 200 tiles (eight appended pages) the DOM grows, early tiles keep their node, the order holds and focus stays', async () => {
    const PAGE = 22;
    const pages = new Map<string, { items: FeedPost[]; nextCursor: string | null }>();
    for (let n = 1; n <= 8; n += 1) {
      pages.set(`c${n}`, {
        items: page(24 + (n - 1) * PAGE + 1, PAGE),
        nextCursor: n === 8 ? null : `c${n + 1}`,
      });
    }
    loadMore.mockImplementation(async (_id: string, cursor: string) => ({
      ok: true,
      ...pages.get(cursor),
    }));
    renderGrid();

    const first = tiles()[0] as HTMLElement;
    const middle = tiles()[10] as HTMLElement;
    middle.focus();
    expect(document.activeElement).toBe(middle);

    for (let n = 1; n <= 8; n += 1) {
      await act(async () => {
        hitSentinel();
      });
      // Earlier tiles are the SAME nodes after every append: nothing remounts.
      expect(first.isConnected).toBe(true);
      expect(tiles()[0]).toBe(first);
      expect(tiles()[10]).toBe(middle);
      // An appended page never moves focus.
      expect(document.activeElement).toBe(middle);
    }

    expect(loadMore).toHaveBeenCalledTimes(8);
    expect(tiles()).toHaveLength(200);
    // The tab order is the array order: ids 1..200, once each.
    expect(tiles().map((tile) => tile.getAttribute('href'))).toEqual(
      Array.from({ length: 200 }, (_, index) => `/post/${uuid(index + 1)}`),
    );
    // No virtual list: every tile is in the DOM, and the end of the list drew no sentinel.
    expect(screen.getAllByRole('listitem')).toHaveLength(200);
    expect(observers.filter((observer) => !observer.disconnected)).toHaveLength(0);
  });

  it('UIC-26: across the page boundary of 24 and 25, with two posts sharing a created_at, none repeats and none is skipped', async () => {
    const sameInstant = '2026-11-27T10:00:00.000Z';
    const first = page(1, 24).map((post, index) =>
      index === 23 ? { ...post, createdAt: sameInstant } : post,
    );
    const second = page(25, 25).map((post, index) =>
      index === 0 ? { ...post, createdAt: sameInstant } : post,
    );
    loadMore.mockResolvedValue({ ok: true, items: second, nextCursor: 'c2' });
    renderGrid({ initialItems: first });

    await act(async () => {
      hitSentinel();
    });
    const expected = Array.from({ length: 49 }, (_, index) => `/post/${uuid(index + 1)}`);
    expect(tiles().map((tile) => tile.getAttribute('href'))).toEqual(expected);

    // The same 25 again (a repeated page): nothing is appended and nothing is announced anew.
    const announced = status().textContent;
    await act(async () => {
      hitSentinel();
    });
    expect(tiles().map((tile) => tile.getAttribute('href'))).toEqual(expected);
    expect(status().textContent).toBe(announced);
  });
});
