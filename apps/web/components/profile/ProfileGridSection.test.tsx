// @vitest-environment happy-dom
import type { FeedPost } from '@rede-social/module-feed/contracts';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 12.6 (GRID-21, D-897, D-899, D-900): the grid section against the REAL pt-BR catalog. The claims in
 * this file: the section is gated BEFORE any request, its data half renders the first page in order
 * under one heading, and the heading names the list.
 */

const { loadProfileGrid, loadMore } = vi.hoisted(() => ({
  loadProfileGrid: vi.fn(),
  loadMore: vi.fn(),
}));

vi.mock('@/lib/feed', () => ({ loadProfileGrid }));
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

vi.mock('next-intl/server', async () => {
  const actual = await vi.importActual<typeof import('next-intl')>('next-intl');
  const { join } = await import('node:path');
  const { loadMessages } = await import('@/i18n/messages');
  const messages = loadMessages(join(process.cwd(), 'messages', 'pt-BR'));
  return {
    getTranslations: async (namespace?: string) =>
      actual.createTranslator({ locale: 'pt-BR', messages, namespace: namespace as never }),
  };
});

const { ProfileGrid, ProfileGridSection } = await import('./ProfileGridSection');

const MEMBERSHIP = '22222222-2222-4222-8222-222222222222';
const ON = [{ key: 'feed' }, { key: 'social' }];

function uuid(n: number) {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

function post(n: number): FeedPost {
  return {
    id: uuid(n),
    createdAt: '2026-11-27T12:00:00.000Z',
    editedAt: null,
    caption: `Legenda ${n}`,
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

const base = {
  target: 'member' as const,
  membershipId: MEMBERSHIP,
  name: 'Helena Küster',
  role: 'member' as const,
  permissions: ['social.participate'],
  modules: ON,
  retryHref: '/membros/x',
};

const open = (count: number, nextCursor: string | null = null) => ({
  status: 'open' as const,
  page: { items: Array.from({ length: count }, (_, i) => post(i + 1)), nextCursor },
});

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('ProfileGrid (the gate)', () => {
  it('asks nothing and renders nothing when the module is off: no loader is ever called (T-12.6-52)', () => {
    const element = ProfileGrid({ ...base, modules: [{ key: 'feed' }] });
    expect(element).toBeNull();
    expect(loadProfileGrid).not.toHaveBeenCalled();
  });

  it('asks nothing when the viewer holds no permission that opens the grid', () => {
    expect(ProfileGrid({ ...base, permissions: [] })).toBeNull();
    expect(loadProfileGrid).not.toHaveBeenCalled();
  });

  it('renders a Suspense around the data half when the gate opens', () => {
    expect(ProfileGrid(base)).not.toBeNull();
  });
});

describe('ProfileGridSection (the open answer)', () => {
  it('draws the section, one heading and 24 tiles in order', async () => {
    loadProfileGrid.mockResolvedValue(open(24, 'c1'));
    render(await ProfileGridSection(base));

    const section = screen.getByTestId('profile-grid-section');
    expect(section.tagName).toBe('SECTION');
    const headings = screen.getAllByRole('heading', { level: 2 });
    expect(headings).toHaveLength(1);
    expect(headings[0]?.textContent).toBe('Publicações');
    expect(section.getAttribute('aria-labelledby')).toBe(headings[0]?.id);
    expect(screen.getByRole('list').getAttribute('aria-labelledby')).toBe(headings[0]?.id);

    const tiles = screen.getAllByTestId('profile-post-tile');
    expect(tiles).toHaveLength(24);
    expect(tiles.map((tile) => tile.getAttribute('href'))).toEqual(
      Array.from({ length: 24 }, (_, i) => `/post/${uuid(i + 1)}`),
    );
    expect(loadProfileGrid).toHaveBeenCalledWith(MEMBERSHIP);
  });
});
