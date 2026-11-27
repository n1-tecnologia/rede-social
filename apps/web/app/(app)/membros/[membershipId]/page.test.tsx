// @vitest-environment node

import { join } from 'node:path';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { renderToReadableStream } from 'react-dom/server.browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadMessages } from '@/i18n/messages';

/**
 * 12-14 Task 3 (D-593, D-45, UI-D-592, UI-D-593; PFORM-18, PFORM-19): another member's page with the
 * form's answers block. Rendered through the real streaming renderer so each `Suspense` really resolves.
 * The API boundary is stubbed (`apiFetch` for the answers, the profile loaders for the base profile), so
 * the strict contract, the real blocks and the real catalog run. The point: the base profile renders
 * whatever the answers read does.
 */

const mocks = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  requireBootstrap: vi.fn(),
  loadOwnProfile: vi.fn(),
  loadMemberProfile: vi.fn(),
  loadProfileGrid: vi.fn(),
  getSocialProfile: vi.fn(),
}));
const messages = loadMessages(join(process.cwd(), 'messages', 'pt-BR'));

vi.mock('@/lib/api', () => ({ apiFetch: (...args: unknown[]) => mocks.apiFetch(...args) }));
vi.mock('@/lib/bootstrap', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/bootstrap')>()),
  requireBootstrap: () => mocks.requireBootstrap(),
}));
vi.mock('@/lib/profile', () => ({
  loadOwnProfile: () => mocks.loadOwnProfile(),
  loadMemberProfile: (id: string) => mocks.loadMemberProfile(id),
}));
vi.mock('@/lib/tenant-host', () => ({
  getHostTenant: async () => ({ mode: 'tenant', host: 'comunidade.exemplo.com.br' }),
}));
vi.mock('@/lib/admin-members', () => ({ loadAdminMemberForProfile: async () => null }));
// The real block gates itself on `social.participate` and makes no request without it; this stub keeps
// that gate (so a moderator gets NO counts block) and marks whether the host asked for the posts cell.
vi.mock('@/components/social/SocialProfileBlock', () => ({
  SocialProfileBlock: ({
    permissions,
    postsCount,
  }: {
    permissions: string[];
    postsCount?: boolean;
  }) =>
    permissions.includes('social.participate') ? (
      <i data-counts-marker="" data-posts-count={String(postsCount === true)} />
    ) : null,
}));
// 12.6: the grid is the REAL section; only its two data boundaries are stubbed (spied, so a refused
// viewer is proved by a loader that was never called).
vi.mock('@/lib/feed', () => ({
  loadProfileGrid: (...args: unknown[]) => mocks.loadProfileGrid(...args),
}));
vi.mock('@/lib/social', () => ({
  getSocialProfile: (...args: unknown[]) => mocks.getSocialProfile(...args),
}));
vi.mock('@/components/social/follow-actions', () => ({
  followAction: vi.fn(),
  unfollowAction: vi.fn(),
  unblockMemberAction: vi.fn(),
}));
vi.mock('@/app/(app)/perfil/profile-grid-actions', () => ({ loadMoreProfileGridAction: vi.fn() }));
vi.mock('@rede-social/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@rede-social/ui')>()),
  useToast: () => ({ show: vi.fn(), dismiss: vi.fn() }),
}));
vi.mock('@/components/admin/ProfileAdminTrigger', () => ({ ProfileAdminTrigger: () => null }));
vi.mock('@/components/media/MediaImage', () => ({ MediaImage: () => null }));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT ${path}`);
  },
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  return {
    getTranslations: async (namespace?: string) =>
      createTranslator({ locale: 'pt-BR', messages, namespace: namespace as never }),
  };
});
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const { default: MemberProfilePage } = await import('./page');

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const bootstrapFor = (
  role: string,
  extra: { modules?: { key: string }[]; permissions?: string[] } = {},
) => ({
  membership: { role },
  modules: extra.modules ?? [],
  permissions: extra.permissions ?? [],
  tenant: { displayName: 'Ana Mentoria' },
});

const ID = '00000000-0000-4000-8000-0000000000aa';

async function html(): Promise<string> {
  const ui = await MemberProfilePage({ params: Promise.resolve({ membershipId: ID }) });
  const stream = await renderToReadableStream(
    <NextIntlClientProvider locale="pt-BR" messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );
  await stream.allReady;
  return new Response(stream).text();
}

const publicPayload = {
  kind: 'member',
  answers: [
    {
      questionId: '00000000-0000-4000-8000-000000000001',
      title: 'Qual é o seu cargo?',
      type: 'short_text',
      options: [],
      value: 'Gerente de produto',
    },
  ],
};

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.requireBootstrap.mockResolvedValue(bootstrapFor('member'));
  mocks.loadOwnProfile.mockResolvedValue({ membershipId: 'outro' });
  mocks.loadMemberProfile.mockResolvedValue({
    status: 'ok',
    member: { displayName: 'Carla Menezes', avatarAssetId: null, bio: 'Gerente de produto.' },
  });
  mocks.loadProfileGrid.mockResolvedValue({ status: 'hidden' });
  mocks.getSocialProfile.mockResolvedValue({ status: 'not-eligible' });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('/membros/[membershipId] with the form answers block', () => {
  it('renders the base profile and, after it, the public block for a member viewer', async () => {
    mocks.apiFetch.mockResolvedValue(json(200, publicPayload));
    const out = await html();
    expect(out).toContain('Carla Menezes');
    expect(out).toContain('Gerente de produto.');
    expect(out).toContain('Sobre Carla Menezes');
    expect(out).toContain('Qual é o seu cargo?');
    expect(out.indexOf('Carla Menezes')).toBeLessThan(out.indexOf('Sobre Carla Menezes'));
    expect(mocks.apiFetch).toHaveBeenCalledWith(`/v1/members/${ID}/profile-answers`);
  });

  it('renders the staff block for admin and support', async () => {
    mocks.requireBootstrap.mockResolvedValue(bootstrapFor('admin_tenant'));
    mocks.apiFetch.mockResolvedValue(
      json(200, {
        kind: 'staff',
        answers: [
          {
            ...publicPayload.answers[0],
            value: null,
            showOnProfile: true,
            position: 1,
            archivedAt: null,
            answered: false,
            required: false,
            branchId: null,
          },
        ],
        branches: [],
      }),
    );
    const out = await html();
    expect(out).toContain('Carla Menezes');
    expect(out).toContain('Esta pessoa ainda não respondeu o formulário.');
  });

  it('leaves the base profile as it was when the API answers its bare 404 (no block, no heading)', async () => {
    mocks.apiFetch.mockResolvedValue(json(404, { error: { code: 'NOT_FOUND' } }));
    const out = await html();
    expect(out).toContain('Carla Menezes');
    expect(out).not.toContain('Sobre ');
    expect(out).not.toContain('Respostas do formulário');
    expect(out).not.toContain('Não foi possível carregar as respostas agora.');
  });

  it('keeps the base profile and shows only the small error row when the answers read fails', async () => {
    mocks.apiFetch.mockResolvedValue(json(500, { error: { code: 'INTERNAL' } }));
    const out = await html();
    expect(out).toContain('Carla Menezes');
    expect(out).toContain('Gerente de produto.');
    expect(out).toContain('Não foi possível carregar as respostas agora.');
    expect(out).toContain('Tentar novamente');
    expect(out).toContain(`href="/membros/${ID}"`);
    expect(out).not.toContain('Sobre Carla');
    expect(out).not.toContain('Algo deu errado');
  });

  it('keeps the base profile when the answers request itself throws', async () => {
    mocks.apiFetch.mockRejectedValue(new Error('network'));
    const out = await html();
    expect(out).toContain('Carla Menezes');
    expect(out).toContain('Não foi possível carregar as respostas agora.');
  });

  it('keeps the existing flow: own membership redirects to /perfil, a miss is the one notFound', async () => {
    mocks.loadOwnProfile.mockResolvedValue({ membershipId: ID });
    await expect(html()).rejects.toThrow('REDIRECT /perfil');
    expect(mocks.apiFetch).not.toHaveBeenCalled();

    mocks.loadOwnProfile.mockResolvedValue({ membershipId: 'outro' });
    mocks.loadMemberProfile.mockResolvedValue({ status: 'not-found' });
    await expect(html()).rejects.toThrow('NOT_FOUND');
    expect(mocks.apiFetch).not.toHaveBeenCalled();
  });
});

/* ── 12.6 (GRID-21, GRID-22; D-897, D-898, D-899, D-900): the grid under the counts ─────────────────── */

const MODULES = [{ key: 'feed' }, { key: 'social' }];
const VIEWER = bootstrapFor('member', { modules: MODULES, permissions: ['social.participate'] });
const GRID = 'data-testid="profile-grid-section"';

function post(n: number) {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    createdAt: '2026-11-27T12:00:00.000Z',
    editedAt: null,
    caption: `Legenda ${n}`,
    author: { membershipId: ID, displayName: 'Carla Menezes', avatarAssetId: null },
    likeCount: 0,
    commentCount: 0,
    viewerLiked: false,
    communityId: null,
    community: null,
    canManage: false,
    mediaKind: 'none',
    media: [],
    linkPreview: null,
  };
}

const openWith = (count: number) => ({
  status: 'open',
  page: { items: Array.from({ length: count }, (_, i) => post(i + 1)), nextCursor: null },
});

const socialFacts = (over: Record<string, unknown> = {}) => ({
  status: 'ok',
  data: {
    membershipId: ID,
    self: false,
    followerCount: 3,
    followingCount: 4,
    viewerFollows: false,
    canFollow: true,
    canMessage: false,
    blockedByViewer: false,
    ...over,
  },
});

/** The text of a chunk of html: tags dropped, so ids and classes carrying digits are not "digits". */
const textOf = (markup: string) => markup.replace(/<[^>]*>/g, ' ');

describe('/membros/[membershipId]: the publications grid (12.6)', () => {
  beforeEach(() => {
    mocks.apiFetch.mockResolvedValue(json(200, publicPayload));
  });

  it('a follower sees the heading and the tiles under the counts and above "Sobre {name}", asked with the posts cell', async () => {
    mocks.requireBootstrap.mockResolvedValue(VIEWER);
    mocks.loadProfileGrid.mockResolvedValue(openWith(3));
    mocks.getSocialProfile.mockResolvedValue(socialFacts({ viewerFollows: true }));
    const out = await html();

    expect(mocks.loadProfileGrid).toHaveBeenCalledWith(ID);
    expect(out).toContain('data-posts-count="true"');
    const header = out.indexOf('Carla Menezes');
    const counts = out.indexOf('data-counts-marker');
    const grid = out.indexOf(GRID);
    const about = out.indexOf('Sobre Carla Menezes');
    expect(header).toBeLessThan(counts);
    expect(counts).toBeLessThan(grid);
    expect(grid).toBeLessThan(about);
    expect(out.split('data-testid="profile-post-tile"')).toHaveLength(4);
    expect(out).toContain('class="mt-1 empty:hidden"');
    expect(out.split(GRID)).toHaveLength(2);
  });

  it('a stranger gets the lock block and no tile, no digit and no empty state (T-12.6-57)', async () => {
    mocks.requireBootstrap.mockResolvedValue(VIEWER);
    mocks.loadProfileGrid.mockResolvedValue({ status: 'locked' });
    mocks.getSocialProfile.mockResolvedValue(socialFacts());
    const out = await html();

    expect(out).toContain('Siga para ver as publicações');
    expect(out).not.toContain('profile-post-tile');
    expect(out).not.toContain('Nenhuma publicação ainda');
    expect(out).not.toContain('Você ainda não publicou');
    const section = out.slice(out.indexOf(GRID), out.indexOf('Sobre Carla Menezes'));
    expect(textOf(section)).not.toMatch(/\d/);
    // The base profile and the answers are untouched around the lock.
    expect(out).toContain('Gerente de produto.');
    expect(out).toContain('Sobre Carla Menezes');
  });

  it('after a follow the refreshed answer is the grid: the open answer replaces the lock', async () => {
    mocks.requireBootstrap.mockResolvedValue(VIEWER);
    mocks.loadProfileGrid.mockResolvedValue({ status: 'locked' });
    mocks.getSocialProfile.mockResolvedValue(socialFacts());
    expect(await html()).toContain('Siga para ver as publicações');

    mocks.loadProfileGrid.mockResolvedValue(openWith(2));
    mocks.getSocialProfile.mockResolvedValue(socialFacts({ viewerFollows: true }));
    const out = await html();
    expect(out).not.toContain('Siga para ver as publicações');
    expect(out.split('data-testid="profile-post-tile"')).toHaveLength(3);
  });

  it('a moderator gets the open grid with no lock mark and no counts block', async () => {
    mocks.requireBootstrap.mockResolvedValue(
      bootstrapFor('admin_tenant', { modules: MODULES, permissions: ['moderation.manage'] }),
    );
    mocks.loadProfileGrid.mockResolvedValue(openWith(2));
    const out = await html();

    expect(mocks.loadProfileGrid).toHaveBeenCalledWith(ID);
    expect(out).not.toContain('data-counts-marker');
    expect(out.split('data-testid="profile-post-tile"')).toHaveLength(3);
    expect(out).not.toContain('Siga para ver as publicações');
  });

  it('a support viewer asks nothing: no loader call, no grid markup (D-900)', async () => {
    mocks.requireBootstrap.mockResolvedValue(
      bootstrapFor('support_tenant', { modules: MODULES, permissions: [] }),
    );
    const out = await html();

    expect(mocks.loadProfileGrid).not.toHaveBeenCalled();
    expect(mocks.getSocialProfile).not.toHaveBeenCalled();
    expect(out).toContain('Carla Menezes');
    expect(out).not.toContain(GRID);
    expect(out).not.toContain('mt-1 empty:hidden');
    expect(out).not.toContain('Carregando publicações');
  });

  it("a member with social OFF sees today's profile: no loader call, no wrapper, no skeleton, no posts cell", async () => {
    mocks.requireBootstrap.mockResolvedValue(
      bootstrapFor('member', { modules: [{ key: 'feed' }], permissions: [] }),
    );
    const out = await html();

    expect(mocks.loadProfileGrid).not.toHaveBeenCalled();
    expect(out).toContain('Carla Menezes');
    expect(out).not.toContain(GRID);
    expect(out).not.toContain('mt-1 empty:hidden');
    expect(out).not.toContain('Carregando publicações');
    expect(out).not.toContain('Nenhuma publicação ainda');
  });

  it('a staff target (the existing notFound branch) calls no grid loader', async () => {
    mocks.requireBootstrap.mockResolvedValue(VIEWER);
    mocks.loadMemberProfile.mockResolvedValue({ status: 'not-found' });
    await expect(html()).rejects.toThrow('NOT_FOUND');
    expect(mocks.loadProfileGrid).not.toHaveBeenCalled();
    expect(mocks.getSocialProfile).not.toHaveBeenCalled();
  });

  it('a failing grid read keeps the header, the counts and the answers block, with the inline error line', async () => {
    mocks.requireBootstrap.mockResolvedValue(VIEWER);
    mocks.loadProfileGrid.mockResolvedValue({ status: 'unavailable' });
    const out = await html();

    expect(out).toContain('Carla Menezes');
    expect(out).toContain('data-counts-marker');
    expect(out).toContain('Não foi possível carregar as publicações.');
    expect(out).toContain(`href="/membros/${ID}"`);
    expect(out).toContain('Sobre Carla Menezes');
    expect(out).not.toContain('Algo deu errado');
  });

  it('a hidden answer (a staff target the API hides) draws no section at all', async () => {
    mocks.requireBootstrap.mockResolvedValue(VIEWER);
    mocks.loadProfileGrid.mockResolvedValue({ status: 'hidden' });
    const out = await html();
    expect(mocks.loadProfileGrid).toHaveBeenCalledWith(ID);
    expect(out).not.toContain(GRID);
    expect(out).toContain('Sobre Carla Menezes');
  });
});
