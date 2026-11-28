// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 09-10 (D-467, D-468, FOLLOW-04, UI-D-501, UI-D-511, T-09-36): the profile's social block, against
 * the REAL pt-BR catalog. The claims: nothing renders and NOTHING IS READ unless the viewer holds
 * `social.participate`; a staff or off-module target renders nothing; a failed SOCIAL read shows the
 * inline error with a retry link to the same URL (never a bare staff look) while a failed COUNT read
 * alone never does: it only drops the Publicações cell (12.6, WR-01); a read that worked prints the
 * counts as plain cells on another member's page and as links on `/perfil`; the DOM order is counts
 * then button (EP-44); a zero count reads "Seguidores" and one reads "Seguidor" (E06); and the
 * profile carries no post list, no "Minhas publicações", no "Mensagem" (PR-6).
 */

const { getSocialProfile, getAuthorCount, toast } = vi.hoisted(() => ({
  getSocialProfile: vi.fn(),
  getAuthorCount: vi.fn(),
  toast: { show: vi.fn(), dismiss: vi.fn() },
}));

vi.mock('@/lib/social', () => ({ getSocialProfile }));
vi.mock('@/lib/feed', () => ({ getAuthorCount }));
vi.mock('./follow-actions', () => ({
  followAction: vi.fn(),
  unfollowAction: vi.fn(),
  unblockMemberAction: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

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

vi.mock('@rede-social/ui', async (orig) => ({
  ...(await orig<typeof import('@rede-social/ui')>()),
  useToast: () => toast,
}));

const { SocialCountsSkeleton, SocialProfileBlock, SocialProfileData } = await import(
  './SocialProfileBlock'
);

const ID = '11111111-1111-4111-8111-111111111111';
const BASE = { membershipId: ID, name: 'Marcos', retryHref: `/membros/${ID}` };

function profile(
  over: Partial<{
    followerCount: number;
    followingCount: number;
    viewerFollows: boolean;
    self: boolean;
    canFollow: boolean;
    canMessage: boolean;
    blockedByViewer: boolean;
  }> = {},
) {
  return {
    status: 'ok' as const,
    data: {
      membershipId: ID,
      followerCount: 3,
      followingCount: 2,
      viewerFollows: false,
      self: false,
      ...over,
    },
  };
}

async function renderData(props: Partial<React.ComponentProps<typeof SocialProfileData>> = {}) {
  const element = (await SocialProfileData({ ...BASE, ...props })) as ReactElement | null;
  return render(<div>{element}</div>);
}

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('SocialProfileBlock - the gate', () => {
  it('B1: a viewer without social.participate gets nothing and no request is made', () => {
    expect(
      SocialProfileBlock({ ...BASE, permissions: ['feed.post.create', 'moderation.manage'] }),
    ).toBeNull();
    expect(getSocialProfile).not.toHaveBeenCalled();
  });

  it('B2: a participating viewer gets the streamed block (the read happens inside Suspense)', () => {
    const block = SocialProfileBlock({ ...BASE, permissions: ['social.participate'] });
    expect(block).not.toBeNull();
  });
});

describe('SocialProfileData - the states', () => {
  it('B3: not-eligible (a staff target, social off) renders nothing', async () => {
    getSocialProfile.mockResolvedValue({ status: 'not-eligible' });
    const { container } = await renderData();
    expect(container.textContent).toBe('');
  });

  it('B4: a failed read keeps the base profile and shows the inline error with a retry link', async () => {
    getSocialProfile.mockResolvedValue({ status: 'error' });
    await renderData();
    expect(screen.getByText('Não foi possível carregar os seguidores.')).toBeTruthy();
    const retry = screen.getByRole('link', { name: 'Tentar novamente' });
    expect(retry.getAttribute('href')).toBe(`/membros/${ID}`);
    expect(retry.className).toContain('border-border-secondary');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('B5: the caller themself on a member page renders nothing', async () => {
    getSocialProfile.mockResolvedValue(profile({ self: true }));
    const { container } = await renderData();
    expect(container.textContent).toBe('');
  });

  it('B6: the skeleton is two cells, busy, and never prints a 0', () => {
    const { container } = render(<SocialCountsSkeleton />);
    expect(container.firstElementChild?.getAttribute('aria-busy')).toBe('true');
    expect(container.firstElementChild?.children).toHaveLength(2);
    expect(container.textContent).toBe('');
  });
});

describe('SocialProfileData - another member', () => {
  it('B7: plain count cells, then the full-width Seguir button (header, counts, button order)', async () => {
    getSocialProfile.mockResolvedValue(profile());
    const { container } = await renderData();

    expect(screen.queryAllByRole('link')).toHaveLength(0);
    const text = container.textContent ?? '';
    expect(text.indexOf('3')).toBeLessThan(text.indexOf('Seguidores'));
    const button = screen.getByRole('button', { name: 'Seguir Marcos' });
    expect(button.textContent).toBe('Seguir');
    expect(button.className).toContain('w-full');
    expect(button.className).toContain('md:max-w-[400px]');
    // The counts precede the action in the DOM, so keyboard focus meets the numbers' block first.
    const counts = container.querySelector('.grid') as HTMLElement;
    expect(counts.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('B8: a person the viewer already follows opens as Seguindo', async () => {
    getSocialProfile.mockResolvedValue(profile({ viewerFollows: true }));
    await renderData();
    expect(screen.getByRole('button', { name: /^Seguindo Marcos/ }).textContent).toBe('Seguindo');
  });

  it.each([
    [0, 'Seguidores'],
    [1, 'Seguidor'],
    [2, 'Seguidores'],
  ])('B9: %s follower(s) read "%s" with a tabular numeral', async (count, label) => {
    getSocialProfile.mockResolvedValue(profile({ followerCount: count, followingCount: 7 }));
    await renderData();
    expect(screen.getByText(label)).toBeTruthy();
    const number = screen.getByText(String(count));
    expect(number.className).toContain('tabular-nums');
  });

  it('B10: 10 000 and up use compact notation, below it the full number', async () => {
    getSocialProfile.mockResolvedValue(profile({ followerCount: 12_345, followingCount: 9_999 }));
    await renderData();
    expect(screen.getByText(/12\s?mil/)).toBeTruthy();
    expect(screen.getByText(/9\.999/)).toBeTruthy();
  });

  it('B11 (PR-6): the profile block holds no post list, no personal feed entry, no Mensagem', async () => {
    getSocialProfile.mockResolvedValue(profile());
    const { container } = await renderData();
    const text = container.textContent ?? '';
    for (const forbidden of ['Minhas publicações', 'Publicações', 'Mensagem']) {
      expect(text).not.toContain(forbidden);
    }
    expect(container.querySelector('[role="article"]')).toBeNull();
  });
});

describe('SocialProfileData - the own profile (D-468)', () => {
  it('B12: the two cells are links to the PRIVATE lists, spoken in full, with no follow button', async () => {
    getSocialProfile.mockResolvedValue(
      profile({ self: true, followerCount: 1, followingCount: 4 }),
    );
    await renderData({ mode: 'own', retryHref: '/perfil' });

    const links = screen.getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/perfil/seguidores',
      '/perfil/seguindo',
    ]);
    expect(links[0]?.getAttribute('aria-label')).toBe('1 seguidor, ver lista');
    expect(links[1]?.getAttribute('aria-label')).toBe('4 seguindo, ver lista');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('B13: zero followers is spoken as "0 seguidores"', async () => {
    getSocialProfile.mockResolvedValue(profile({ self: true, followerCount: 0 }));
    await renderData({ mode: 'own', retryHref: '/perfil' });
    expect(screen.getAllByRole('link')[0]?.getAttribute('aria-label')).toBe(
      '0 seguidores, ver lista',
    );
  });

  it('B14: a read that does not say self on /perfil renders nothing', async () => {
    getSocialProfile.mockResolvedValue(profile({ self: false }));
    const { container } = await renderData({ mode: 'own', retryHref: '/perfil' });
    expect(container.textContent).toBe('');
  });
});

describe('SocialProfileData - the entry point of 11-23 (UI-D-867)', () => {
  it('P1: the facts and the chat.direct boolean reach the zone: Seguir and Enviar mensagem', async () => {
    getSocialProfile.mockResolvedValue(
      profile({ canFollow: true, canMessage: true, blockedByViewer: false }),
    );
    await renderData({ canChat: true });
    expect(screen.getByRole('button', { name: 'Seguir Marcos' })).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Enviar mensagem para Marcos' }).getAttribute('href'),
    ).toBe(`/conversas/com/${ID}`);
  });

  it('P2: without canChat the shipped zone (Seguir only) renders even with canMessage true', async () => {
    getSocialProfile.mockResolvedValue(profile({ canFollow: true, canMessage: true }));
    await renderData();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByRole('button', { name: 'Seguir Marcos' })).toBeTruthy();
  });

  it('P3: the answer of an API older than the web (no facts) never fails the block', async () => {
    getSocialProfile.mockResolvedValue(profile());
    await renderData({ canChat: true });
    expect(screen.getByRole('button', { name: 'Seguir Marcos' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Enviar mensagem para Marcos' })).toBeTruthy();
  });

  it('P4: the gate derives chat.direct from the composed permissions', () => {
    const without = SocialProfileBlock({ ...BASE, permissions: ['social.participate'] });
    const withChat = SocialProfileBlock({
      ...BASE,
      permissions: ['social.participate', 'chat.direct'],
    });
    const canChatOf = (node: unknown) => {
      const suspense = node as { props: { children: { props: { canChat?: boolean } } } };
      return suspense.props.children.props.canChat;
    };
    expect(canChatOf(without)).toBe(false);
    expect(canChatOf(withChat)).toBe(true);
  });

  it('P5 (loading): the pending read draws two skeleton blocks under the counts, never a button', () => {
    const { container } = render(<SocialCountsSkeleton canChat />);
    const zone = container.querySelector('[data-testid="social-zone-skeleton"]') as HTMLElement;
    expect(zone).toBeTruthy();
    expect(zone.children).toHaveLength(2);
    expect(container.querySelector('button, a')).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('P6 (error): a failed read keeps the inline line and draws no button at all', async () => {
    getSocialProfile.mockResolvedValue({ status: 'error' });
    await renderData({ canChat: true });
    expect(screen.getByText('Não foi possível carregar os seguidores.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link', { name: /Enviar mensagem/ })).toBeNull();
  });

  it('P7 (unchanged): another member of a viewer without chat.direct and the own profile stay as shipped', async () => {
    getSocialProfile.mockResolvedValue(profile({ self: true }));
    const own = await renderData({ mode: 'own', canChat: true, retryHref: '/perfil' });
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link', { name: /Enviar mensagem/ })).toBeNull();
    own.unmount();
  });

  it('P8: blockedByViewer reaches the zone as one Desbloquear; the blocked member gets an empty zone', async () => {
    getSocialProfile.mockResolvedValue(
      profile({ canFollow: false, canMessage: false, blockedByViewer: true }),
    );
    const first = await renderData({ canChat: true });
    expect(screen.getByRole('button', { name: 'Desbloquear Marcos' })).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    first.unmount();

    getSocialProfile.mockResolvedValue(
      profile({ canFollow: false, canMessage: false, blockedByViewer: false }),
    );
    const { container } = await renderData({ canChat: true });
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('Seguidores')).toBeTruthy();
    expect(container.querySelector('.pt-4')).toBeNull();
  });
});

describe('SocialProfileData - the posts cell (12.6, D-910)', () => {
  const rowCells = (container: HTMLElement) => {
    const row = container.firstElementChild?.firstElementChild?.firstElementChild as HTMLElement;
    return Array.from(row.children).map((cell) => [
      cell.children[0]?.textContent,
      cell.children[1]?.textContent,
    ]);
  };

  it('Q1 (tracer): a count of 12 reaches the first cell, the follower cells are as shipped', async () => {
    getSocialProfile.mockResolvedValue(profile({ followerCount: 3, followingCount: 2 }));
    getAuthorCount.mockResolvedValue({ status: 'ok', count: 12 });
    const { container } = await renderData({ postsCount: true });
    expect(getAuthorCount).toHaveBeenCalledWith(ID);
    expect(rowCells(container)).toEqual([
      ['12', 'Publicações'],
      ['3', 'Seguidores'],
      ['2', 'Seguindo'],
    ]);
  });

  it('Q2: the count is not read at all unless the host expects the cell', async () => {
    getSocialProfile.mockResolvedValue(profile());
    const { container } = await renderData();
    expect(getAuthorCount).not.toHaveBeenCalled();
    expect(rowCells(container)).toHaveLength(2);
  });

  it("Q3 (GRID-27): an absent count (an older API) leaves today's two cells with no error", async () => {
    getSocialProfile.mockResolvedValue(profile());
    getAuthorCount.mockResolvedValue({ status: 'absent' });
    const { container } = await renderData({ postsCount: true });
    expect(rowCells(container)).toEqual([
      ['3', 'Seguidores'],
      ['2', 'Seguindo'],
    ]);
    expect(container.textContent).not.toContain('Não foi possível');
  });

  it('Q4 (WR-01): a failed count read drops the Publicações cell and the social block stays', async () => {
    getSocialProfile.mockResolvedValue(profile({ canFollow: true, canMessage: true }));
    getAuthorCount.mockResolvedValue({ status: 'error' });
    const { container } = await renderData({ postsCount: true, canChat: true });
    expect(getAuthorCount).toHaveBeenCalledWith(ID);
    expect(rowCells(container)).toEqual([
      ['3', 'Seguidores'],
      ['2', 'Seguindo'],
    ]);
    expect(screen.getByRole('button', { name: 'Seguir Marcos' })).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Enviar mensagem para Marcos' }).getAttribute('href'),
    ).toBe(`/conversas/com/${ID}`);
    expect(container.textContent).not.toContain('Publicações');
    // A failed read never draws a digit or the lock (D-902): no group cell at all.
    expect(screen.queryByRole('group')).toBeNull();
    expect(container.textContent).not.toContain('Não foi possível');
    expect(screen.queryByRole('link', { name: 'Tentar novamente' })).toBeNull();
  });

  it('Q4b (WR-01): a failed count read on a blocked target still leaves Desbloquear and the follower cells', async () => {
    getSocialProfile.mockResolvedValue(
      profile({ canFollow: false, canMessage: false, blockedByViewer: true }),
    );
    getAuthorCount.mockResolvedValue({ status: 'error' });
    const { container } = await renderData({ postsCount: true, canChat: true });
    expect(screen.getByRole('button', { name: 'Desbloquear Marcos' })).toBeTruthy();
    expect(rowCells(container)).toEqual([
      ['3', 'Seguidores'],
      ['2', 'Seguindo'],
    ]);
    expect(container.textContent).not.toContain('Não foi possível');
    expect(container.textContent).not.toContain('Publicações');
  });

  it('Q4c (WR-01): a failed count read on the own profile leaves the two list links', async () => {
    getSocialProfile.mockResolvedValue(profile({ self: true }));
    getAuthorCount.mockResolvedValue({ status: 'error' });
    const { container } = await renderData({
      mode: 'own',
      retryHref: '/perfil',
      postsCount: true,
    });
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/perfil/seguidores',
      '/perfil/seguindo',
    ]);
    expect(container.textContent).not.toContain('Publicações');
    expect(container.textContent).not.toContain('Não foi possível');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each([
    ['ok', { status: 'ok', count: 12 }],
    ['error', { status: 'error' }],
    ['locked', { status: 'locked' }],
    ['absent', { status: 'absent' }],
  ])(
    'Q8 (WR-01): a failed SOCIAL read keeps the error row and retry link whatever the count answered (%s)',
    async (_label, countAnswer) => {
      getSocialProfile.mockResolvedValue({ status: 'error' });
      getAuthorCount.mockResolvedValue(countAnswer);
      const { container } = await renderData({ postsCount: true, canChat: true });
      expect(screen.getByText('Não foi possível carregar os seguidores.')).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Tentar novamente' }).getAttribute('href')).toBe(
        `/membros/${ID}`,
      );
      expect(screen.queryByRole('button')).toBeNull();
      expect(screen.queryByRole('link', { name: /Enviar mensagem/ })).toBeNull();
      expect(container.textContent).not.toContain('Publicações');
      expect(container.textContent).not.toContain('Seguidores');
      expect(screen.queryByRole('group')).toBeNull();
    },
  );

  it('Q5 (EP-058): the two reads start together, neither waits for the other', async () => {
    const order: string[] = [];
    getSocialProfile.mockImplementation(async () => {
      order.push('social:start');
      await Promise.resolve();
      return profile();
    });
    getAuthorCount.mockImplementation(async () => {
      order.push('count:start');
      return { status: 'ok', count: 1 };
    });
    await renderData({ postsCount: true });
    expect(order.slice(0, 2).sort()).toEqual(['count:start', 'social:start']);
  });

  it('Q6 (UIC-08): the skeleton draws three cells while the posts cell is expected, never a 0', () => {
    const { container } = render(<SocialCountsSkeleton postsCell />);
    const row = container.firstElementChild as HTMLElement;
    expect(row.getAttribute('aria-busy')).toBe('true');
    expect(row.className).toContain('grid-cols-3');
    expect(row.children).toHaveLength(3);
    expect(container.textContent).toBe('');
  });

  it('Q7: the host that expects the cell gets the three-cell skeleton in its Suspense fallback', () => {
    const element = SocialProfileBlock({
      ...BASE,
      permissions: ['social.participate'],
      postsCount: true,
    }) as ReactElement<{ fallback: ReactElement<{ postsCell: boolean }> }>;
    expect(element.props.fallback.props.postsCell).toBe(true);
  });
});

describe('SocialProfileData - the locked cell (12.6, D-902)', () => {
  it('R1: a locked count answer reaches the cell as the lock, from the API and not from viewerFollows', async () => {
    getSocialProfile.mockResolvedValue(profile({ viewerFollows: true }));
    getAuthorCount.mockResolvedValue({ status: 'locked' });
    const { container } = await renderData({ postsCount: true });
    const cell = screen.getByRole('group', { name: 'Publicações, bloqueado. Siga para ver.' });
    expect(/\d/.test(cell.textContent ?? '')).toBe(false);
    expect(container.textContent).toContain('Seguidores');
  });

  it('R2: an open count answer is never locked even when the viewer follows nobody', async () => {
    getSocialProfile.mockResolvedValue(profile({ viewerFollows: false }));
    getAuthorCount.mockResolvedValue({ status: 'ok', count: 4 });
    await renderData({ postsCount: true });
    expect(screen.queryByRole('group')).toBeNull();
    expect(screen.getByText('4')).toBeTruthy();
  });
});
