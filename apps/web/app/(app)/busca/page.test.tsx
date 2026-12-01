import { FEED_SEARCH_MAX_CHARS } from '@rede-social/module-feed/contracts';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 12.8-10 (SRCH-23, SRCH-24, D-929, D-931, D-933, UI-D-924) — the `/busca` server page.
 *
 * An async server component: called directly with its collaborators mocked, the element it returns is
 * rendered to static markup with the REAL pt-BR catalog, and the props it hands to the client surface
 * are captured. The claims: a shared link `?q=goncal` renders page one with results (the loader is
 * called with the normalised term), a short or absent term renders the hint with NO call, the module
 * gate and an `absent` answer are the shipped 404, an array `q` uses its first value, a failed read is
 * the error state, a 400 is the hint, and the list is composed with no comment sheet, no Reels overlay
 * and no compose control.
 */

type Props = Record<string, unknown>;

const mocks = vi.hoisted(() => ({
  modules: [{ key: 'feed' }] as { key: string }[],
  loadSearchPage: vi.fn(),
  surfaceProps: null as Props | null,
  notFound: vi.fn(() => {
    throw new Error('NOT_FOUND');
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
    getLocale: async () => 'pt-BR',
  };
});
vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
  notFound: () => mocks.notFound(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/busca',
}));
vi.mock('@/lib/bootstrap', () => ({
  requireBootstrap: async () => ({
    permissions: [],
    tenant: { displayName: 'Rede Lab', timezone: 'America/Sao_Paulo' },
    modules: mocks.modules,
  }),
}));
vi.mock('@/lib/feed', () => ({
  loadSearchPage: (term: string) => mocks.loadSearchPage(term),
}));
vi.mock('@/lib/feed-view', () => ({
  postCardView: (post: { id: string }) => ({ id: post.id }),
  postAdminLabel: () => null,
}));
vi.mock('@/lib/author-instagram', () => ({
  withAuthorInstagrams: async (page: unknown) => ({ page, instagrams: new Map() }),
}));
vi.mock('@/lib/admin-icon-cookie', () => ({ readAdminIconChoice: async () => null }));
vi.mock('@/lib/tenant-host', () => ({ primaryHostOrigin: async () => 'https://lab.test' }));
vi.mock('@/lib/registry', () => ({
  postCardLabels: () => ({ media: { carousel: 'carrossel', attachmentError: 'erro' } }),
  postMenuLabels: () => ({}),
  postMenuSafety: () => undefined,
}));
vi.mock('@/app/(app)/inicio/feed-actions', () => ({
  deletePostAction: vi.fn(),
  likePostAction: vi.fn(),
  unlikePostAction: vi.fn(),
}));
vi.mock('./actions', () => ({
  loadMoreSearchAction: vi.fn(),
  refreshSearchAction: vi.fn(),
}));
vi.mock('./SearchSurface', () => ({
  SearchSurface: (props: Props) => {
    mocks.surfaceProps = props;
    return <div data-surface />;
  },
}));

const { default: SearchPage } = await import('./page');

async function render(q?: string | string[]) {
  mocks.surfaceProps = null;
  const tree = (await SearchPage({
    searchParams: Promise.resolve(q === undefined ? {} : { q }),
  })) as ReactElement;
  return renderToStaticMarkup(tree);
}

const props = () => mocks.surfaceProps as Props;
const post = (n: number) => ({ id: `post-${n}` });

beforeEach(() => {
  mocks.modules = [{ key: 'feed' }];
  mocks.loadSearchPage.mockReset();
  mocks.notFound.mockClear();
});

describe('/busca - a shared link renders its results (SRCH-23)', () => {
  it('?q=goncal calls the loader with the term and hands the surface the cards and the next cursor', async () => {
    mocks.loadSearchPage.mockResolvedValue({
      status: 'ok',
      page: { items: [post(1), post(2)], nextCursor: 'c2' },
    });

    await render('goncal');

    expect(mocks.loadSearchPage).toHaveBeenCalledTimes(1);
    expect(mocks.loadSearchPage).toHaveBeenCalledWith('goncal');
    expect(props().term).toBe('goncal');
    expect(props().state).toBe('ok');
    expect(props().items).toEqual([{ id: 'post-1' }, { id: 'post-2' }]);
    expect(props().nextCursor).toBe('c2');
    expect(props().maxChars).toBe(FEED_SEARCH_MAX_CHARS);
  });

  it('the status sentence of a page with a next page invents no number', async () => {
    mocks.loadSearchPage.mockResolvedValue({
      status: 'ok',
      page: { items: [post(1)], nextCursor: 'c2' },
    });

    await render('goncal');

    expect(props().status).toBe('Publicações encontradas para “goncal”. Role para ver mais.');
  });

  it('the status sentence of the last page is the plural with the count and the term', async () => {
    mocks.loadSearchPage.mockResolvedValue({
      status: 'ok',
      page: { items: [post(1)], nextCursor: null },
    });
    await render('goncal');
    expect(props().status).toBe('1 publicação encontrada para “goncal”.');

    mocks.loadSearchPage.mockResolvedValue({
      status: 'ok',
      page: { items: [post(1), post(2), post(3)], nextCursor: null },
    });
    await render('goncal');
    expect(props().status).toBe('3 publicações encontradas para “goncal”.');
  });

  it('zero posts is the ok state with no items and the none sentence', async () => {
    mocks.loadSearchPage.mockResolvedValue({ status: 'ok', page: { items: [], nextCursor: null } });

    await render('goncal');

    expect(props().state).toBe('ok');
    expect(props().items).toEqual([]);
    expect(props().status).toBe('Nada encontrado para “goncal”.');
    const labels = props().labels as Record<string, string>;
    expect(labels.emptyTitle).toBe('Nada encontrado para “goncal”');
  });

  it('an array q uses its first value and the term is trimmed and collapsed', async () => {
    mocks.loadSearchPage.mockResolvedValue({ status: 'ok', page: { items: [], nextCursor: null } });

    await render(['  maria   luiza ', 'ignored']);

    expect(mocks.loadSearchPage).toHaveBeenCalledWith('maria luiza');
    expect(props().term).toBe('maria luiza');
  });
});

describe('/busca - a short or absent term is the hint with no call (SRCH-24, D-931)', () => {
  it.each([
    ['no q', undefined],
    ['an empty q', ''],
    ['a blank q', '   '],
    ['two letters', 'ab'],
  ])('%s renders the hint and never reads the API', async (_name, q) => {
    await render(q);

    expect(mocks.loadSearchPage).not.toHaveBeenCalled();
    expect(props().state).toBe('hint');
    expect(props().items).toEqual([]);
    expect(props().nextCursor).toBeNull();
    expect(props().status).toBe('');
  });

  it('a 400 for a term the web did not catch is the hint, never an error (UIC-12)', async () => {
    mocks.loadSearchPage.mockResolvedValue({ status: 'hint' });

    await render('goncal');

    expect(props().state).toBe('hint');
    expect(props().term).toBe('goncal');
    expect(props().status).toBe('');
  });
});

describe('/busca - the gate and the other answers', () => {
  it('a tenant without the feed module gets the shipped 404 and reads nothing', async () => {
    mocks.modules = [{ key: 'communities' }];

    await expect(render('goncal')).rejects.toThrow('NOT_FOUND');

    expect(mocks.notFound).toHaveBeenCalled();
    expect(mocks.loadSearchPage).not.toHaveBeenCalled();
  });

  it('an absent answer (the module went off) is the shipped 404', async () => {
    mocks.loadSearchPage.mockResolvedValue({ status: 'absent' });

    await expect(render('goncal')).rejects.toThrow('NOT_FOUND');
  });

  it('a failed first read is the error state with its own sentence', async () => {
    mocks.loadSearchPage.mockResolvedValue({ status: 'unavailable' });

    await render('goncal');

    expect(props().state).toBe('error');
    expect(props().items).toEqual([]);
    expect(props().status).toBe('Não foi possível buscar.');
  });
});

describe('/busca - the frame and the composition (UI-D-924, D-935)', () => {
  it('draws one h1, the back link to /inicio, and no literal outside the catalog', async () => {
    mocks.loadSearchPage.mockResolvedValue({ status: 'ok', page: { items: [], nextCursor: null } });
    const html = await render('goncal');

    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain('>Buscar<');
    expect(html).toContain('href="/inicio"');
    expect(html).toContain('max-w-[680px]');
    expect(html).toContain('data-surface');
  });

  it('composes the list with no comment sheet, no Reels overlay and no compose control', async () => {
    mocks.loadSearchPage.mockResolvedValue({ status: 'ok', page: { items: [], nextCursor: null } });

    await render('goncal');

    const surface = props();
    const feed = surface.feed as Record<string, unknown>;
    expect(surface).not.toHaveProperty('comments');
    expect(surface).not.toHaveProperty('reels');
    expect(feed).not.toHaveProperty('comments');
    expect(feed).not.toHaveProperty('reels');
    expect(feed).not.toHaveProperty('createHref');
    expect(feed.captionTruncateAt).toBe(100);
    expect(feed.menu).toBeDefined();
    expect(surface.loadMore).toBeDefined();
    expect(surface.refresh).toBeDefined();
  });
});
