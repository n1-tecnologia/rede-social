import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '@/lib/bootstrap';
import { getFeed } from '@/lib/feed';
import { loadMoreSearchAction, refreshSearchAction } from './actions';

/**
 * 12.8-10 (SRCH-25, SRCH-26, D-943, T-12.8-06, T-12.8-10, T-12.8-12) — the search page's paging actions.
 *
 * The claims: a client term is re-checked on the server (a term that is not searchable never reads and
 * answers the failed outcome), every answer carries the term it was asked for (two quick calls for
 * different terms each return their own), the cursor is forwarded untouched, the re-read of page one
 * carries the settled status sentence and an appended page does not, a session refusal is a navigation,
 * and no logged argument ever holds the term.
 *
 * Stubbed: `getFeed` (the one fetch implementation), the request-scoped readers and `redirect`. Real:
 * the shared term helpers, the feed query schema, `ApiClientError` and the refusal map.
 */

vi.mock('@/lib/feed', () => ({ getFeed: vi.fn() }));
vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }));
vi.mock('@/lib/bootstrap', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/bootstrap')>()),
  getBootstrap: vi.fn(async () => ({ tenant: { timezone: 'America/Sao_Paulo' } })),
}));
vi.mock('@/lib/tenant-host', () => ({ primaryHostOrigin: vi.fn(async () => 'https://x.example') }));
vi.mock('@/lib/admin-icon-cookie', () => ({ readAdminIconChoice: vi.fn(async () => null) }));
vi.mock('@/lib/author-instagram', () => ({
  withAuthorInstagrams: async (page: unknown) => ({ page, instagrams: new Map() }),
}));
vi.mock('@/lib/feed-view', () => ({
  postCardView: (post: { id: string }) => ({ id: post.id }),
  postAdminLabel: () => null,
}));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((path: string) => {
    throw new Error(`redirect:${path}`);
  }),
}));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const { join } = await import('node:path');
  const { loadMessages } = await import('@/i18n/messages');
  const messages = loadMessages(join(process.cwd(), 'messages', 'pt-BR'));
  return {
    getTranslations: async (namespace?: string) =>
      createTranslator({ locale: 'pt-BR', messages, namespace: namespace as never }),
  };
});

const MARKER = 'Gonçalzxqmarker';
const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
const feed = vi.mocked(getFeed);
const page = (ids: string[], nextCursor: string | null) =>
  ({ items: ids.map((id) => ({ id })), nextCursor }) as never;

beforeEach(() => {
  feed.mockReset();
  logged.mockClear();
});

describe('the term is re-checked on the server (T-12.8-06)', () => {
  it.each([
    ['empty', ''],
    ['blank', '   '],
    ['two letters', 'ab'],
    ['a marker-free short term', 'é'],
  ])('%s never reads and answers the failed outcome with its own term', async (_name, term) => {
    await expect(refreshSearchAction(term)).resolves.toEqual({ term, ok: false });
    await expect(loadMoreSearchAction(term, 'cursor')).resolves.toEqual({ term, ok: false });
    expect(feed).not.toHaveBeenCalled();
  });

  it('a value that is not a string is refused without reading', async () => {
    const forged = 42 as unknown as string;
    await expect(refreshSearchAction(forged)).resolves.toEqual({ term: forged, ok: false });
    expect(feed).not.toHaveBeenCalled();
  });

  it('an over-long cursor is refused by the same schema the API uses', async () => {
    const result = await loadMoreSearchAction('abc', 'x'.repeat(5000));
    expect(result).toEqual({ term: 'abc', ok: false });
    expect(feed).not.toHaveBeenCalled();
  });
});

describe('what a searchable term returns (SRCH-25)', () => {
  it('forwards the cursor untouched and answers the items with the term it was asked for', async () => {
    feed.mockResolvedValue(page(['p1', 'p2'], 'next-opaque'));

    const result = await loadMoreSearchAction('goncal', 'opaque-cursor==');

    expect(feed).toHaveBeenCalledWith(
      expect.objectContaining({ q: 'goncal', cursor: 'opaque-cursor==' }),
    );
    expect(result).toEqual({
      term: 'goncal',
      ok: true,
      items: [{ id: 'p1' }, { id: 'p2' }],
      nextCursor: 'next-opaque',
    });
    expect(result).not.toHaveProperty('status');
  });

  it('the re-read of page one carries no cursor and the settled sentence', async () => {
    feed.mockResolvedValue(page(['p1'], null));

    const result = await refreshSearchAction('goncal');

    expect(feed.mock.calls[0]?.[0]).toMatchObject({ q: 'goncal' });
    expect(feed.mock.calls[0]?.[0]?.cursor).toBeUndefined();
    expect(result).toMatchObject({
      term: 'goncal',
      ok: true,
      status: '1 publicação encontrada para “goncal”.',
    });
  });

  it('the sentence of a page with a next page invents no number, and zero posts is "none"', async () => {
    feed.mockResolvedValueOnce(page(['p1'], 'more'));
    await expect(refreshSearchAction('goncal')).resolves.toMatchObject({
      status: 'Publicações encontradas para “goncal”. Role para ver mais.',
    });

    feed.mockResolvedValueOnce(page([], null));
    await expect(refreshSearchAction('goncal')).resolves.toMatchObject({
      status: 'Nada encontrado para “goncal”.',
    });
  });

  it('the term is normalised the way the page does it, but answered as it was asked', async () => {
    feed.mockResolvedValue(page(['p1'], null));

    const result = await refreshSearchAction('  maria   luiza ');

    expect(feed.mock.calls[0]?.[0]).toMatchObject({ q: 'maria luiza' });
    expect(result.term).toBe('  maria   luiza ');
  });

  it('two quick calls for different terms each return their own term', async () => {
    feed.mockImplementation(async (query) => page([`for-${query?.q}`], null));

    const [first, second] = await Promise.all([
      refreshSearchAction('goncal'),
      refreshSearchAction('goncalves'),
    ]);

    expect(first).toMatchObject({ term: 'goncal', items: [{ id: 'for-goncal' }] });
    expect(second).toMatchObject({ term: 'goncalves', items: [{ id: 'for-goncalves' }] });
  });
});

describe('a failure answers the failed outcome and logs no term (D-943, T-12.8-10)', () => {
  it('an API error logs the status and the code only', async () => {
    feed.mockRejectedValue(new ApiClientError(500, 'INTERNAL', { q: MARKER }));

    await expect(refreshSearchAction(MARKER)).resolves.toEqual({ term: MARKER, ok: false });

    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0]).toEqual([
      'feed.search.page_failed',
      { status: 500, code: 'INTERNAL' },
    ]);
    expect(JSON.stringify(logged.mock.calls)).not.toContain('zxqmarker');
  });

  it('an unexpected error logs its kind only, never its message', async () => {
    feed.mockRejectedValue(new TypeError(`fetch failed for /v1/feed?q=${MARKER}`));

    await expect(loadMoreSearchAction(MARKER, 'c1')).resolves.toEqual({ term: MARKER, ok: false });

    expect(logged.mock.calls).toEqual([['feed.search.page_failed', { kind: 'unexpected' }]]);
    expect(JSON.stringify(logged.mock.calls)).not.toContain('zxqmarker');
    expect(JSON.stringify(logged.mock.calls)).not.toContain('/v1/feed');
  });

  it('a refused term for the API (400) is the failed outcome, not a throw', async () => {
    feed.mockRejectedValue(new ApiClientError(400, 'VALIDATION'));

    await expect(refreshSearchAction('goncal')).resolves.toEqual({ term: 'goncal', ok: false });
  });

  it('a session refusal is a navigation, performed outside the try', async () => {
    feed.mockRejectedValue(new ApiClientError(401, 'UNAUTHENTICATED'));

    await expect(refreshSearchAction('goncal')).rejects.toThrow(/^redirect:/);
    expect(logged).not.toHaveBeenCalled();
  });
});
