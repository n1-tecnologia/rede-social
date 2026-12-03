// @vitest-environment happy-dom
import { ToastProvider } from '@rede-social/ui';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommunityDocumentRow } from '@/lib/community-tabs';
import type { ProfileGridTileView } from '@/lib/profile-grid-view';
import type { CommunityTabPageResult } from './tab-actions';

/**
 * 2026-12-01: the five tabs under a community's highlights, drawn like an Instagram profile's row.
 * Feed (the server's list, kept mounted), Grade, Vídeos, Documentos and Posts estáticos (each loaded on
 * its first visit), the chosen tab in `?aba=`, and the keyboard of a tab list.
 */

const loadTab =
  vi.fn<(id: string, tab: string, cursor: string | null) => Promise<CommunityTabPageResult>>();
vi.mock('./tab-actions', () => ({
  loadCommunityTabPageAction: (id: string, tab: string, cursor: string | null) =>
    loadTab(id, tab, cursor),
}));

const { CommunityTabs } = await import('./CommunityTabs');

const COMMUNITY = '99999999-9999-4999-8999-999999999999';

class FakeIntersectionObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

const labels = {
  tablist: 'Conteúdo de Avisos',
  tabs: {
    feed: 'Feed',
    grade: 'Grade',
    videos: 'Vídeos',
    documentos: 'Documentos',
    estaticos: 'Posts estáticos',
  },
  loading: 'Carregando…',
  loadedMore: 'Mais publicações carregadas.',
  empty: {
    grade: { title: 'Nada publicado ainda', body: 'As publicações aparecem aqui.' },
    videos: { title: 'Nenhum vídeo ainda', body: 'Os vídeos aparecem aqui.' },
    documentos: { title: 'Nenhum documento ainda', body: 'Os arquivos aparecem aqui.' },
    estaticos: { title: 'Nenhum post estático ainda', body: 'As fotos aparecem aqui.' },
  },
  older: {
    title: 'Nada nas publicações mais recentes',
    body: 'Procure também nas mais antigas.',
    action: 'Buscar nas mais antigas',
  },
  errors: {
    first: 'Não foi possível carregar esta aba.',
    more: 'Não foi possível carregar mais.',
    retry: 'Tentar de novo',
  },
  documentBy: 'Publicado por {name}',
  documentOpen: 'Ver publicação',
  downloadError: 'Algo deu errado.',
};

const tile = (id: string, excerpt: string): ProfileGridTileView => ({
  id,
  href: `/post/${id}`,
  name: `Publicação de Ana, texto: ${excerpt}`,
  kind: 'text',
  photo: null,
  posterSrc: null,
  excerpt,
});

const docRow = (key: string, filename: string): CommunityDocumentRow => ({
  key,
  href: `/post/${key.split(':')[0]}`,
  authorName: 'Ana Souza',
  createdAt: '2026-11-05T15:00:00.000Z',
  attachment: {
    assetId: key.split(':')[1] ?? key,
    filename,
    typeLabel: 'PDF',
    sizeLabel: '200 KB',
    downloadLabel: `Baixar ${filename}`,
  },
});

const ok = (
  over: Partial<Extract<CommunityTabPageResult, { ok: true }>>,
): CommunityTabPageResult => ({
  ok: true,
  tiles: [],
  documents: [],
  nextCursor: null,
  found: 0,
  ...over,
});

function renderTabs(over: Partial<Parameters<typeof CommunityTabs>[0]> = {}) {
  return render(
    <ToastProvider>
      <CommunityTabs
        communityId={COMMUNITY}
        initialTab="feed"
        feed={<p data-testid="the-feed">o feed da comunidade</p>}
        initialGrid={{ tiles: [tile('p1', 'primeiro post')], cursor: null }}
        labels={labels}
        tileLabels={{ processing: 'Processando', failed: 'Falhou' }}
        locale="pt-BR"
        timeZone="America/Sao_Paulo"
        {...over}
      />
    </ToastProvider>,
  );
}

let replaceState: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  loadTab.mockReset();
  // A tab a test opens without arranging an answer reads an empty page, never `undefined`.
  loadTab.mockResolvedValue(ok({}));
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
  window.history.replaceState(null, '', '/comunidades/x?exclusivo=1');
  replaceState = vi.spyOn(window.history, 'replaceState');
});
afterEach(() => {
  cleanup();
  replaceState.mockRestore();
  vi.unstubAllGlobals();
});

describe('CommunityTabs', () => {
  it('draws five icon tabs in a named tab list, the feed chosen and shown', () => {
    renderTabs();
    const list = screen.getByRole('tablist', { name: 'Conteúdo de Avisos' });
    const tabs = within(list).getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      'Feed',
      'Grade',
      'Vídeos',
      'Documentos',
      'Posts estáticos',
    ]);
    // 2026-12-03: the icon alone on every screen; the name is only read aloud and shown on hover.
    for (const tab of tabs) {
      const name = tab.querySelector('span');
      expect(name?.className).toBe('sr-only');
      expect(tab.getAttribute('title')).toBe(name?.textContent);
    }
    expect(screen.getByRole('tab', { name: 'Feed' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tab', { name: 'Feed' }).tabIndex).toBe(0);
    expect(screen.getByRole('tab', { name: 'Grade' }).tabIndex).toBe(-1);
    expect(screen.getByTestId('the-feed')).toBeTruthy();
    expect(screen.getByRole('tabpanel', { name: 'Feed' }).hidden).toBe(false);
    // Nothing else is read until a tab is opened.
    expect(loadTab).not.toHaveBeenCalled();
  });

  it('the grid opens on the first page the server already read, with no request', () => {
    renderTabs();
    fireEvent.click(screen.getByRole('tab', { name: 'Grade' }));
    expect(loadTab).not.toHaveBeenCalled();
    const grid = screen.getByRole('list', { name: 'Grade' });
    expect(
      within(grid)
        .getByRole('link', { name: /primeiro post/ })
        .getAttribute('href'),
    ).toBe('/post/p1');
    // The feed stays mounted, hidden, so its loaded posts survive the trip.
    expect(screen.getByTestId('the-feed')).toBeTruthy();
    expect(
      screen.getByTestId('the-feed').closest('[role="tabpanel"]')?.hasAttribute('hidden'),
    ).toBe(true);
  });

  it('writes the chosen tab in the address, keeping the other keys, and drops it for the feed', () => {
    renderTabs();
    fireEvent.click(screen.getByRole('tab', { name: 'Grade' }));
    expect(replaceState).toHaveBeenLastCalledWith(null, '', '/comunidades/x?exclusivo=1&aba=grade');
    fireEvent.click(screen.getByRole('tab', { name: 'Feed' }));
    expect(replaceState).toHaveBeenLastCalledWith(null, '', '/comunidades/x?exclusivo=1');
  });

  it('videos load on the first visit, once, and draw as tiles', async () => {
    loadTab.mockResolvedValueOnce(ok({ tiles: [tile('v1', 'aula gravada')], found: 1 }));
    renderTabs();
    fireEvent.click(screen.getByRole('tab', { name: 'Vídeos' }));
    // The profile grid's skeleton: a busy group named by the tab's loading words.
    expect(screen.getByRole('group', { name: 'Carregando…' }).getAttribute('aria-busy')).toBe(
      'true',
    );
    await act(async () => {});
    expect(loadTab).toHaveBeenCalledWith(COMMUNITY, 'videos', null);
    expect(
      within(screen.getByRole('list', { name: 'Vídeos' })).getByRole('link', {
        name: /aula gravada/,
      }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Feed' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Vídeos' }));
    expect(loadTab).toHaveBeenCalledTimes(1);
  });

  it('a tab opened from ?aba= loads on arrival', async () => {
    loadTab.mockResolvedValueOnce(ok({}));
    renderTabs({ initialTab: 'estaticos' });
    expect(screen.getByRole('tab', { name: 'Posts estáticos' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    await act(async () => {});
    expect(loadTab).toHaveBeenCalledWith(COMMUNITY, 'estaticos', null);
    expect(screen.getByText('Nenhum post estático ainda')).toBeTruthy();
  });

  it('documents are download rows with who posted, the day and the way to the post', async () => {
    loadTab.mockResolvedValueOnce(ok({ documents: [docRow('p9:a1', 'calendario.pdf')], found: 1 }));
    renderTabs({ initialTab: 'documentos' });
    await act(async () => {});
    const list = screen.getByRole('list', { name: 'Documentos' });
    expect(within(list).getByRole('button', { name: 'Baixar calendario.pdf' })).toBeTruthy();
    expect(within(list).getByText(/Publicado por Ana Souza · 5 de nov\. de 2026/)).toBeTruthy();
    expect(within(list).getByRole('link', { name: 'Ver publicação' }).getAttribute('href')).toBe(
      '/post/p9',
    );
  });

  it('a scan that found nothing recent offers to look further back, by hand', async () => {
    loadTab
      .mockResolvedValueOnce(ok({ nextCursor: 'c6', found: 0 }))
      .mockResolvedValueOnce(ok({ documents: [docRow('p3:a3', 'regulamento.pdf')], found: 1 }));
    renderTabs({ initialTab: 'documentos' });
    await act(async () => {});
    expect(screen.getByText('Nada nas publicações mais recentes')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Buscar nas mais antigas' }));
    await act(async () => {});
    expect(loadTab).toHaveBeenLastCalledWith(COMMUNITY, 'documentos', 'c6');
    expect(screen.getByRole('button', { name: 'Baixar regulamento.pdf' })).toBeTruthy();
  });

  it('a failed first page offers a retry that asks again', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    loadTab
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce(ok({ tiles: [tile('v2', 'de novo')], found: 1 }));
    renderTabs({ initialTab: 'videos' });
    await act(async () => {});
    expect(screen.getByText('Não foi possível carregar esta aba.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    await act(async () => {});
    expect(loadTab).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('link', { name: /de novo/ })).toBeTruthy();
    quiet.mockRestore();
  });

  it('arrows, Home and End move between the tabs and choose them', () => {
    renderTabs();
    const feed = screen.getByRole('tab', { name: 'Feed' });
    feed.focus();
    fireEvent.keyDown(feed, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Grade' }));
    expect(screen.getByRole('tab', { name: 'Grade' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Grade' }), { key: 'End' });
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Posts estáticos' }));
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Posts estáticos' }), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Feed' }));
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Feed' }), { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Posts estáticos' }));
  });
});
