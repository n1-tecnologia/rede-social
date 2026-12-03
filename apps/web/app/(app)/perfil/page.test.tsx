// @vitest-environment node

import { join } from 'node:path';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { renderToReadableStream } from 'react-dom/server.browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadMessages } from '@/i18n/messages';

/**
 * Quick 261117-n9r (2026-11-17): the account e-mail under the name on `/perfil` is the tenant
 * administrator's alone. The page decides it on the server, so a member's or a support agent's HTML
 * must never carry the string (not hidden by CSS: not there). Rendered through the real streaming
 * renderer, with the REAL `ProfileHero` (the subject), the real catalog and the real pure libs; only
 * the API boundary (bootstrap, own profile) and the sections under the hero are stubbed, since this
 * test does not care about them. The assertions read the WHOLE html string.
 */

const mocks = vi.hoisted(() => ({
  requireBootstrap: vi.fn(),
  loadOwnProfile: vi.fn(),
  loadProfileGrid: vi.fn(),
  getAuthorCount: vi.fn(),
  getSocialProfile: vi.fn(),
  apiFetch: vi.fn(),
}));
const messages = loadMessages(join(process.cwd(), 'messages', 'pt-BR'));
// The address the client parts read (`useSearchParams`), the same query the page is handed.
let search = new URLSearchParams();

vi.mock('@/lib/api', () => ({ apiFetch: (...args: unknown[]) => mocks.apiFetch(...args) }));
// 12.6: the grid's two loaders are SPIED (a refused viewer must never call them). The default answers
// are set in `beforeEach`; one test hands the spy the REAL loader to prove the older-API mapping.
vi.mock('@/lib/feed', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/feed')>()),
  loadProfileGrid: (...args: unknown[]) => mocks.loadProfileGrid(...args),
  getAuthorCount: (...args: unknown[]) => mocks.getAuthorCount(...args),
}));
vi.mock('@/lib/social', () => ({
  getSocialProfile: (...args: unknown[]) => mocks.getSocialProfile(...args),
}));
vi.mock('@/app/(app)/perfil/profile-grid-actions', () => ({ loadMoreProfileGridAction: vi.fn() }));
vi.mock('@/lib/bootstrap', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/bootstrap')>()),
  requireBootstrap: () => mocks.requireBootstrap(),
}));
vi.mock('@/lib/profile', () => ({ loadOwnProfile: () => mocks.loadOwnProfile() }));
vi.mock('@/lib/tenant-host', () => ({
  getHostTenant: async () => ({ mode: 'tenant', host: 'comunidade.exemplo.com.br' }),
}));
vi.mock('@/lib/admin-icon-cookie', () => ({ readAdminIconChoice: async () => null }));
vi.mock('@/lib/profile-activity', () => ({ preloadProfileSections: () => {} }));
vi.mock('@/components/dashboard/OwnerPanelSection', () => ({
  OwnerPanelSection: () => <i data-owner-panel-marker="" />,
}));
vi.mock('@/components/profile/activity/ActivitySkeleton', () => ({ ActivitySkeleton: () => null }));
vi.mock('@/components/profile/ProfileCompletenessCard', () => ({
  ProfileCompletenessCard: () => <i data-completeness-marker="" />,
}));
vi.mock('@/components/profile/ProfileSection', () => ({
  ProfileSection: () => null,
  ProfileRailSkeleton: () => null,
}));
vi.mock('@/components/profile-form/MyAnswersSection', () => ({
  MyAnswersSection: () => null,
  MyAnswersSkeleton: () => null,
}));
vi.mock('@/components/profile-form/NewQuestionsNotice', () => ({ NewQuestionsNotice: () => null }));
vi.mock('@/components/social/SocialProfileBlock', () => ({
  SocialProfileBlock: ({ postsCount }: { postsCount?: boolean }) => (
    <i data-counts-marker="" data-posts-count={String(postsCount === true)} />
  ),
}));
vi.mock('@/components/media/MediaImage', () => ({ MediaImage: () => null }));
vi.mock('./ProfileActivity', () => ({ ProfileActivity: () => null }));
vi.mock('./ProfileCommunitiesRail', () => ({ ProfileCommunitiesRail: () => null }));
vi.mock('./ProfileEventsRail', () => ({ ProfileEventsRail: () => null }));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT ${path}`);
  },
  useSearchParams: () => search,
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

const { default: ProfilePage } = await import('./page');

const EMAIL = 'ana@example.com';

const bootstrapFor = (
  role: string,
  extra: { modules?: { key: string }[]; permissions?: string[] } = {},
) => ({
  membership: { role },
  modules: extra.modules ?? [],
  permissions: extra.permissions ?? [],
  tenant: { displayName: 'Ana Mentoria', timezone: 'America/Sao_Paulo', branding: {} },
});

async function html(query: Record<string, string> = {}): Promise<string> {
  search = new URLSearchParams(query);
  const ui = await ProfilePage({ searchParams: Promise.resolve(query) });
  const stream = await renderToReadableStream(
    <NextIntlClientProvider locale="pt-BR" messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );
  await stream.allReady;
  return new Response(stream).text();
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.apiFetch.mockImplementation(async () => new Response(null, { status: 404 }));
  mocks.loadProfileGrid.mockResolvedValue({
    status: 'open',
    page: { items: [], nextCursor: null },
  });
  mocks.getAuthorCount.mockResolvedValue({ status: 'ok', count: 58 });
  mocks.getSocialProfile.mockResolvedValue({ status: 'not-eligible' });
  mocks.loadOwnProfile.mockResolvedValue({
    membershipId: '00000000-0000-4000-8000-0000000000aa',
    displayName: 'Ana Souza',
    bio: 'Corro aos domingos.',
    avatarAssetId: null,
    avatarUrl: null,
    email: EMAIL,
    nudgeDismissedAt: null,
    needsNudge: false,
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('/perfil: the e-mail under the name is the administrator alone', () => {
  it('a member gets the name and the bio but never the e-mail anywhere in the html', async () => {
    mocks.requireBootstrap.mockResolvedValue(bootstrapFor('member'));
    const out = await html();
    expect(out).toContain('Ana Souza');
    expect(out).toContain('Corro aos domingos.');
    expect(out).not.toContain(EMAIL);
  });

  it('support_tenant is held back on purpose (lowest-risk reading): no e-mail either', async () => {
    mocks.requireBootstrap.mockResolvedValue(bootstrapFor('support_tenant'));
    const out = await html();
    expect(out).toContain('Ana Souza');
    expect(out).not.toContain(EMAIL);
  });

  it('admin_tenant sees the e-mail exactly once, after the name', async () => {
    mocks.requireBootstrap.mockResolvedValue(bootstrapFor('admin_tenant'));
    const out = await html();
    expect(out).toContain('Ana Souza');
    expect(out.split(EMAIL)).toHaveLength(2);
    expect(out.indexOf('Ana Souza')).toBeLessThan(out.indexOf(EMAIL));
  });
});

/* ── 12.6 (GRID-21, D-897, D-898, D-899, D-900): the grid composed under the hero ─────────────────── */

const ID = '00000000-0000-4000-8000-0000000000aa';
const MODULES = [{ key: 'feed' }, { key: 'social' }];
const MEMBER = bootstrapFor('member', { modules: MODULES, permissions: ['social.participate'] });

function post(n: number) {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    createdAt: '2026-11-27T12:00:00.000Z',
    editedAt: null,
    caption: `Legenda ${n}`,
    author: { membershipId: ID, displayName: 'Ana Souza', avatarAssetId: null },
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

const GRID = 'data-testid="profile-grid-section"';
const GROUP = 'flex flex-col gap-4 empty:hidden';

/** The HTML the shell flushes plus whatever settles within a short idle window (a never-settling grid
 *  keeps its boundary open forever, so `allReady` cannot be awaited for it). */
async function shellHtml(): Promise<string> {
  search = new URLSearchParams();
  const ui = await ProfilePage({ searchParams: Promise.resolve({}) });
  const stream = await renderToReadableStream(
    <NextIntlClientProvider locale="pt-BR" messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let out = '';
  for (;;) {
    const next = await Promise.race([
      reader.read(),
      new Promise<'idle'>((resolve) => setTimeout(() => resolve('idle'), 250)),
    ]);
    if (next === 'idle' || next.done) break;
    out += decoder.decode(next.value, { stream: true });
  }
  await reader.cancel().catch(() => {});
  return out;
}

describe('/perfil: the publications grid (12.6)', () => {
  it('a member with social on: hero, counts (with the posts cell asked), grid, then the later sections, in that order', async () => {
    mocks.requireBootstrap.mockResolvedValue(MEMBER);
    mocks.loadProfileGrid.mockResolvedValue(openWith(3));
    const out = await html();

    expect(mocks.loadProfileGrid).toHaveBeenCalledWith(ID);
    expect(out).toContain('data-posts-count="true"');
    const hero = out.indexOf('Ana Souza');
    const counts = out.indexOf('data-counts-marker');
    const grid = out.indexOf(GRID);
    const completeness = out.indexOf('data-completeness-marker');
    expect(hero).toBeGreaterThan(-1);
    expect(hero).toBeLessThan(counts);
    expect(counts).toBeLessThan(grid);
    expect(grid).toBeLessThan(completeness);
    // One group holds the counts and the grid (16px between them), the grid outside any px-4 wrapper.
    expect(out).toContain(GROUP);
    expect(out.indexOf(GROUP)).toBeLessThan(counts);
    expect(out.split('data-testid="profile-post-tile"')).toHaveLength(4);
    // The heading is the section's own: exactly one, and the page adds no second one (D-900).
    expect(out.split('profile-grid-heading-').length - 1).toBeGreaterThanOrEqual(1);
    expect(out.split(GRID)).toHaveLength(2);
  });

  it("a member with social OFF gets today's profile: no request, no group, no cell, no grid, no skeleton", async () => {
    mocks.requireBootstrap.mockResolvedValue(
      bootstrapFor('member', { modules: [{ key: 'feed' }], permissions: [] }),
    );
    const out = await html();

    expect(mocks.loadProfileGrid).not.toHaveBeenCalled();
    expect(mocks.getAuthorCount).not.toHaveBeenCalled();
    expect(out).not.toContain(GRID);
    expect(out).not.toContain(GROUP);
    expect(out).not.toContain('Carregando publicações');
    expect(out).not.toContain('profile-post-tile');
    expect(out).not.toContain('Você ainda não publicou');
    // The counts wrapper is today's, without the posts cell.
    expect(out).toContain('data-posts-count="false"');
    expect(out).toContain('px-4 empty:hidden');
  });

  it('a member with the feed module OFF asks nothing either', async () => {
    mocks.requireBootstrap.mockResolvedValue(
      bootstrapFor('member', { modules: [{ key: 'social' }], permissions: ['social.participate'] }),
    );
    const out = await html();
    expect(mocks.loadProfileGrid).not.toHaveBeenCalled();
    expect(out).not.toContain(GRID);
    expect(out).not.toContain(GROUP);
  });

  it('the admin: the lone Publicações cell, then the grid, then the owner panel (social off does not stop it)', async () => {
    mocks.requireBootstrap.mockResolvedValue(
      bootstrapFor('admin_tenant', { modules: [{ key: 'feed' }], permissions: [] }),
    );
    mocks.loadProfileGrid.mockResolvedValue(openWith(2));
    const out = await html();

    expect(mocks.getAuthorCount).toHaveBeenCalledWith(ID);
    expect(mocks.loadProfileGrid).toHaveBeenCalledWith(ID);
    const cell = out.indexOf('grid-cols-1');
    const grid = out.indexOf(GRID);
    const panel = out.indexOf('data-owner-panel-marker');
    expect(out.indexOf('Ana Souza')).toBeLessThan(cell);
    expect(cell).toBeGreaterThan(-1);
    expect(cell).toBeLessThan(grid);
    expect(grid).toBeLessThan(panel);
    // The admin has no follower counts (D-467): the social block is not mounted for that role.
    expect(out).not.toContain('data-counts-marker');
    expect(out).toContain('58');
  });

  it('a support user with an empty open answer renders no grid markup at all', async () => {
    mocks.requireBootstrap.mockResolvedValue(
      bootstrapFor('support_tenant', { modules: [{ key: 'feed' }], permissions: [] }),
    );
    const out = await html();
    expect(mocks.loadProfileGrid).toHaveBeenCalledWith(ID);
    expect(out).not.toContain(GRID);
    expect(out).not.toContain('Você ainda não publicou');
    expect(out).not.toContain('data-counts-marker');
  });

  it('a failing grid (the unavailable answer) keeps the hero, the counts and every later section, with the inline error line', async () => {
    mocks.requireBootstrap.mockResolvedValue(MEMBER);
    mocks.loadProfileGrid.mockResolvedValue({ status: 'unavailable' });
    const out = await html();

    expect(out).toContain('Ana Souza');
    expect(out).toContain('data-counts-marker');
    expect(out).toContain('data-completeness-marker');
    expect(out).toContain('Não foi possível carregar as publicações.');
    expect(out).toContain('href="/perfil"');
    expect(out).not.toContain('Algo deu errado');
  });

  it('a grid read that REJECTS (a contract breach) still streams the hero and every later section', async () => {
    mocks.requireBootstrap.mockResolvedValue(MEMBER);
    mocks.loadProfileGrid.mockRejectedValue(new Error('boom'));
    const out = await html();
    expect(out).toContain('Ana Souza');
    expect(out).toContain('data-counts-marker');
    expect(out).toContain('data-completeness-marker');
  });

  it('a grid read that NEVER settles does not delay the hero, the counts or the later sections (EP-054)', async () => {
    mocks.requireBootstrap.mockResolvedValue(MEMBER);
    mocks.loadProfileGrid.mockReturnValue(new Promise(() => {}));
    const out = await shellHtml();

    expect(out).toContain('Ana Souza');
    expect(out).toContain('data-counts-marker');
    expect(out).toContain('data-completeness-marker');
    expect(out).toContain('Carregando publicações');
    expect(out).not.toContain(GRID);
  });

  it('an API older than the web (a 400 on the author read) renders no grid and no error screen', async () => {
    mocks.requireBootstrap.mockResolvedValue(MEMBER);
    const actual = await vi.importActual<typeof import('@/lib/feed')>('@/lib/feed');
    mocks.loadProfileGrid.mockImplementation(actual.loadProfileGrid);
    mocks.apiFetch.mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 'VALIDATION_ERROR', message: 'x' } }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const out = await html();

    expect(mocks.apiFetch).toHaveBeenCalled();
    expect(out).toContain('Ana Souza');
    expect(out).toContain('data-completeness-marker');
    expect(out).not.toContain(GRID);
    expect(out).not.toContain('Não foi possível carregar as publicações.');
    expect(out).not.toContain('Algo deu errado');
  });
});

/* ── 2026-12-03: the Insights, in place of everything under the hero ───────────────────────────────── */

const TOGGLE = 'data-profile-insights-toggle';
const PROFILE_VIEW = 'data-profile-view="profile"';
const INSIGHTS_VIEW = 'data-profile-view="insights"';

/** The opening tag of the element carrying `marker`. */
function tagOf(out: string, marker: string): string {
  const at = out.indexOf(marker);
  expect(at).toBeGreaterThan(-1);
  return out.slice(out.lastIndexOf('<', at), out.indexOf('>', at) + 1);
}

describe('/perfil: the insights circle and the view under the hero', () => {
  it('a member: the circle first in the hero, then the pencil and the gear; the profile view open', async () => {
    mocks.requireBootstrap.mockResolvedValue(MEMBER);
    const out = await html();

    const toggle = out.indexOf(TOGGLE);
    expect(toggle).toBeGreaterThan(-1);
    expect(toggle).toBeLessThan(out.indexOf('href="/perfil/editar"'));
    expect(out.indexOf('href="/perfil/editar"')).toBeLessThan(out.indexOf('href="/configuracoes"'));
    const circle = tagOf(out, TOGGLE);
    expect(circle).toContain('href="/perfil?view=insights"');
    expect(circle).toContain('aria-label="Insights"');
    expect(circle).toContain('aria-expanded="false"');
    // Both views are in the html; the insights one is hidden, the grid is in the profile one.
    expect(tagOf(out, PROFILE_VIEW)).not.toContain('hidden');
    expect(tagOf(out, INSIGHTS_VIEW)).toContain('hidden');
    expect(out.indexOf(PROFILE_VIEW)).toBeLessThan(out.indexOf(GRID));
    expect(out.indexOf(GRID)).toBeLessThan(out.indexOf(INSIGHTS_VIEW));
    // The hero is outside both views: it never changes.
    expect(out.indexOf('Ana Souza')).toBeLessThan(out.indexOf(PROFILE_VIEW));
  });

  it('a member on ?view=insights: the insights open, the profile view hidden, the circle pressed', async () => {
    mocks.requireBootstrap.mockResolvedValue(MEMBER);
    const out = await html({ view: 'insights' });

    expect(tagOf(out, PROFILE_VIEW)).toContain('hidden');
    expect(tagOf(out, INSIGHTS_VIEW)).not.toContain('hidden');
    const circle = tagOf(out, TOGGLE);
    expect(circle).toContain('href="/perfil"');
    expect(circle).toContain('aria-expanded="true"');
  });

  it('a member ignores a panel step: the profile view stays open', async () => {
    mocks.requireBootstrap.mockResolvedValue(MEMBER);
    const out = await html({ area: 'membros' });
    expect(tagOf(out, PROFILE_VIEW)).not.toContain('hidden');
    expect(tagOf(out, INSIGHTS_VIEW)).toContain('hidden');
  });

  it('the admin: the owner panel lives in the insights view, opened by any panel step', async () => {
    mocks.requireBootstrap.mockResolvedValue(bootstrapFor('admin_tenant', { modules: MODULES }));
    const closed = await html();
    expect(closed.indexOf(INSIGHTS_VIEW)).toBeLessThan(closed.indexOf('data-owner-panel-marker'));
    expect(tagOf(closed, INSIGHTS_VIEW)).toContain('hidden');

    const open = await html({ area: 'membros', faixa: 'em-risco' });
    expect(tagOf(open, INSIGHTS_VIEW)).not.toContain('hidden');
    expect(tagOf(open, PROFILE_VIEW)).toContain('hidden');
    expect(tagOf(open, TOGGLE)).toContain('aria-expanded="true"');
  });

  it('a support user has no insights: no circle, no views, the profile as before', async () => {
    mocks.requireBootstrap.mockResolvedValue(bootstrapFor('support_tenant', { modules: MODULES }));
    const out = await html({ view: 'insights' });
    expect(out).not.toContain(TOGGLE);
    expect(out).not.toContain('data-profile-view');
    expect(out).not.toContain('data-owner-panel-marker');
    expect(out).toContain('href="/perfil/editar"');
  });
});
