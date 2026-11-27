// @vitest-environment happy-dom
import type { FeedPost } from '@rede-social/module-feed/contracts';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 12.6 (GRID-21, D-897, D-899, D-900): the grid section against the REAL pt-BR catalog. The claims in
 * this file: the section is gated BEFORE any request, its data half renders the first page in order
 * under one heading, and the heading names the list. Task 2: every other answer of the API has its
 * screen and the lock never turns into an empty state.
 */

const { loadProfileGrid, loadMore, getSocialProfile } = vi.hoisted(() => ({
  loadProfileGrid: vi.fn(),
  loadMore: vi.fn(),
  getSocialProfile: vi.fn(),
}));

vi.mock('@/lib/feed', () => ({ loadProfileGrid }));
vi.mock('@/lib/social', () => ({ getSocialProfile }));
vi.mock('@/components/social/follow-actions', () => ({
  followAction: vi.fn(),
  unfollowAction: vi.fn(),
  unblockMemberAction: vi.fn(),
}));
vi.mock('@rede-social/ui', async (orig) => ({
  ...(await orig<typeof import('@rede-social/ui')>()),
  useToast: () => ({ show: vi.fn(), dismiss: vi.fn() }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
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

const CREATE = 'feed.post.create';
const social = (over: Record<string, unknown> = {}) => ({
  status: 'ok' as const,
  data: {
    membershipId: MEMBERSHIP,
    followerCount: 3,
    followingCount: 4,
    viewerFollows: false,
    self: false,
    canFollow: true,
    canMessage: true,
    blockedByViewer: false,
    ...over,
  },
});

async function draw(over: Partial<React.ComponentProps<typeof ProfileGrid>> = {}) {
  return render(await ProfileGridSection({ ...base, ...over }));
}

describe('ProfileGridSection (the other answers)', () => {
  it('open and empty, the visitor: "Nenhuma publicação ainda", the person named, no action', async () => {
    loadProfileGrid.mockResolvedValue(open(0));
    await draw();
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Publicações');
    expect(screen.getByText('Nenhuma publicação ainda')).toBeTruthy();
    expect(
      screen.getByText('Quando Helena Küster publicar, as publicações aparecem aqui.'),
    ).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByTestId('profile-post-tile')).toBeNull();
  });

  it('open and empty, the member owner who may publish: Explorar and the outline link', async () => {
    loadProfileGrid.mockResolvedValue(open(0));
    await draw({ target: 'own', permissions: ['social.participate', CREATE] });
    expect(screen.getByText('Você ainda não publicou')).toBeTruthy();
    expect(
      screen.getByText('As publicações que você fizer em Explorar aparecem aqui.'),
    ).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Ir para Explorar' });
    expect(link.getAttribute('href')).toBe('/inicio?aba=explorar');
  });

  it('open and empty, the admin owner who may publish: Início and its link', async () => {
    loadProfileGrid.mockResolvedValue(open(0));
    await draw({ target: 'own', role: 'admin_tenant', permissions: [CREATE] });
    expect(screen.getByText('As publicações que você fizer no Início aparecem aqui.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ir para o Início' }).getAttribute('href')).toBe(
      '/inicio',
    );
  });

  it('UIC-46: the owner without feed.post.create gets the short body and no action', async () => {
    loadProfileGrid.mockResolvedValue(open(0));
    await draw({ target: 'own', permissions: ['social.participate'] });
    expect(screen.getByText('Você ainda não publicou')).toBeTruthy();
    expect(screen.getByText('As suas publicações aparecem aqui.')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('D-897: a support user reading their own empty grid gets nothing at all', async () => {
    loadProfileGrid.mockResolvedValue(open(0));
    expect(await ProfileGridSection({ ...base, target: 'own', role: 'support_tenant' })).toBeNull();
  });

  it('a support user with posts reading their own grid gets the grid', async () => {
    loadProfileGrid.mockResolvedValue(open(2));
    await draw({ target: 'own', role: 'support_tenant' });
    expect(screen.getAllByTestId('profile-post-tile')).toHaveLength(2);
  });

  it('UIC-30: a 90-character name wraps in the visitor body', async () => {
    const long = 'Maria '.repeat(15).trim();
    loadProfileGrid.mockResolvedValue(open(0));
    const { container } = await draw({ name: long });
    const body = container.querySelector('p') as HTMLElement;
    expect(body.textContent).toContain(long);
    expect(body.className).toContain('max-w-[260px]');
    expect(
      container.querySelector('[data-testid="profile-grid-empty"] > div')?.className,
    ).toContain('break-words');
  });

  it('locked, a stranger who can follow: the lock block with one Seguir, and nothing else', async () => {
    loadProfileGrid.mockResolvedValue({ status: 'locked' });
    getSocialProfile.mockResolvedValue(social());
    const { container } = await draw();
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Publicações');
    expect(screen.getByText('Siga para ver as publicações')).toBeTruthy();
    expect(
      screen.getByText('As publicações de Helena Küster aparecem aqui quando você seguir.'),
    ).toBeTruthy();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    // T-12.6-51: no tile, no empty state, no count and no tile-shaped hint behind the lock.
    expect(screen.queryByTestId('profile-post-tile')).toBeNull();
    expect(screen.queryByTestId('profile-grid-empty')).toBeNull();
    expect(screen.queryByRole('list')).toBeNull();
    expect(container.textContent ?? '').not.toMatch(/\d/);
    expect(container.querySelector('[aria-busy]')).toBeNull();
  });

  it('locked, the viewer who blocked the person: the Desbloqueie body and no control', async () => {
    loadProfileGrid.mockResolvedValue({ status: 'locked' });
    getSocialProfile.mockResolvedValue(social({ blockedByViewer: true, canFollow: false }));
    await draw();
    expect(
      screen.getByText('Desbloqueie Helena Küster e siga para ver as publicações.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByTestId('profile-grid-empty')).toBeNull();
  });

  it('locked, any other viewer who cannot follow: no block at all', async () => {
    loadProfileGrid.mockResolvedValue({ status: 'locked' });
    getSocialProfile.mockResolvedValue(social({ canFollow: false }));
    expect(await ProfileGridSection(base)).toBeNull();
  });

  it('locked, an older API with no facts: the control is offered (canFollow is not false)', async () => {
    loadProfileGrid.mockResolvedValue({ status: 'locked' });
    const answer = social();
    // The older API sends no key at all.
    delete (answer.data as Record<string, unknown>).canFollow;
    getSocialProfile.mockResolvedValue(answer);
    await draw();
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('locked, a social read that is not eligible or failed: no block, never an empty state', async () => {
    loadProfileGrid.mockResolvedValue({ status: 'locked' });
    getSocialProfile.mockResolvedValue({ status: 'not-eligible' });
    expect(await ProfileGridSection(base)).toBeNull();
    getSocialProfile.mockResolvedValue({ status: 'error' });
    expect(await ProfileGridSection(base)).toBeNull();
  });

  it('a locked viewer never sees the empty state even for an author with no posts', async () => {
    // The API answers the lock before any post is known: there is no "zero posts" to show.
    loadProfileGrid.mockResolvedValue({ status: 'locked' });
    getSocialProfile.mockResolvedValue(social());
    await draw({ target: 'member' });
    expect(screen.queryByText('Nenhuma publicação ainda')).toBeNull();
  });

  it('hidden: nothing, no wrapper and no heading', async () => {
    loadProfileGrid.mockResolvedValue({ status: 'hidden' });
    expect(await ProfileGridSection(base)).toBeNull();
    expect(getSocialProfile).not.toHaveBeenCalled();
  });

  it('unavailable: the heading and the first-page line with a reload link, the tiles absent', async () => {
    loadProfileGrid.mockResolvedValue({ status: 'unavailable' });
    await draw({ retryHref: '/membros/abc' });
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Publicações');
    expect(screen.getByText('Não foi possível carregar as publicações.')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Tentar novamente' });
    expect(link.getAttribute('href')).toBe('/membros/abc');
    expect(screen.queryByTestId('profile-post-tile')).toBeNull();
    expect(screen.queryByTestId('profile-grid-empty')).toBeNull();
  });

  it('does not read the social profile unless the answer is the lock', async () => {
    loadProfileGrid.mockResolvedValue(open(1));
    await draw();
    expect(getSocialProfile).not.toHaveBeenCalled();
  });
});
