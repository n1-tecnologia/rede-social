// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 12.6 (D-902, UI-D-906, EP-055): the lock block of a profile whose posts are behind the follow, against
 * the REAL pt-BR catalog through next-intl's own translator. Stubbed: the follow actions, the toast and
 * the router. The claims: the card shows the Lock icon, the name-free title, the body naming the author
 * and ONE control (or none for the blocker); a confirmed follow marks the focus and refreshes the route
 * in a transition, replacing the card with the nine-square skeleton meanwhile; a failed follow keeps the
 * card; a refresh that fails returns the card showing "Seguindo"; nothing about a post can be rendered
 * (the block is handed a name, two strings and a boolean).
 */

const { toast, follow, unfollow, refresh } = vi.hoisted(() => ({
  toast: { show: vi.fn(), dismiss: vi.fn() },
  follow: vi.fn(),
  unfollow: vi.fn(),
  refresh: vi.fn(),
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

vi.mock('@rede-social/ui', async (orig) => ({
  ...(await orig<typeof import('@rede-social/ui')>()),
  useToast: () => toast,
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));

vi.mock('./follow-actions', () => ({ followAction: follow, unfollowAction: unfollow }));

/**
 * A router refresh that has not landed: a transition whose callback returns a pending promise stays
 * `pending` until it settles (the real one stays pending until the server's answer commits). An async
 * callback (the follow toggle) settles as usual.
 */
vi.mock('react', async (orig) => {
  const actual = await orig<typeof import('react')>();
  return {
    ...actual,
    useTransition: () => {
      const [pending, setPending] = actual.useState(false);
      const start = (callback: () => unknown) => {
        setPending(true);
        const result = callback();
        if (result && typeof (result as Promise<unknown>).then === 'function') {
          (result as Promise<unknown>).finally(() => setPending(false));
        } else {
          setPending(false);
        }
      };
      return [pending, start] as const;
    },
  };
});

const { ProfileGridLock } = await import('./ProfileGridLock');
const { consumeFocusAfterFollow } = await import('./post-focus');

const ID = '11111111-1111-4111-8111-111111111111';
const NAME = 'Helena Küster';

type Props = React.ComponentProps<typeof ProfileGridLock>;

const lock = (over: Partial<Props> = {}) => (
  <ProfileGridLock
    membershipId={ID}
    name={NAME}
    title="Siga para ver as publicações"
    body={`As publicações de ${NAME} aparecem aqui quando você seguir.`}
    showControl
    loadingLabel="Carregando publicações"
    {...over}
  />
);

beforeEach(() => {
  vi.clearAllMocks();
  // The focus mark is module state: drop whatever an earlier case left.
  consumeFocusAfterFollow(ID);
});
afterEach(cleanup);

describe('ProfileGridLock', () => {
  it('G1 (UIC-44): the card shows the Lock icon, the name-free title, the body naming the author and one Seguir', () => {
    const { container } = render(lock());
    expect(
      screen.getByRole('heading', { level: 3, name: 'Siga para ver as publicações' }),
    ).toBeTruthy();
    expect(
      screen.getByText(`As publicações de ${NAME} aparecem aqui quando você seguir.`),
    ).toBeTruthy();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button', { name: `Seguir ${NAME}` }).textContent).toBe('Seguir');
    const icon = container.querySelector('svg');
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect(icon?.getAttribute('width')).toBe('28');
    expect(container.querySelector('.bg-bg-tertiary.rounded-full')).not.toBeNull();
    expect(container.querySelector('[aria-busy]')).toBeNull();
    // No avatar is repeated and no fact about a post is drawn.
    expect(container.querySelector('img, [role="img"], [role="article"], a')).toBeNull();
  });

  it('G2 (UIC-29): the title never carries the name; a 90-character name wraps in the body', () => {
    const long = 'Maria '.repeat(15).trim();
    const { container } = render(
      lock({ name: long, body: `As publicações de ${long} aparecem aqui quando você seguir.` }),
    );
    const title = screen.getByRole('heading', { level: 3 });
    expect(title.textContent).not.toContain('Maria');
    const body = container.querySelector('p') as HTMLElement;
    expect(body.textContent).toContain(long);
    expect(body.className).toContain('max-w-[260px]');
    expect(container.firstElementChild?.firstElementChild?.className).toContain(
      '[&_p]:break-words',
    );
  });

  it('G3 (UIC-43): the control sits in a 260px wrapper and fills it', () => {
    render(lock());
    const wrapper = screen.getByRole('button').parentElement as HTMLElement;
    expect(wrapper.className).toContain('max-w-[260px]');
    expect(wrapper.className).toContain('w-full');
    expect(screen.getByRole('button').className).toContain('w-full');
  });

  it('G4 (UIC-17): showControl false draws the block without any button (the blocker)', () => {
    render(
      lock({
        showControl: false,
        body: `Desbloqueie ${NAME} e siga para ver as publicações.`,
      }),
    );
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(`Desbloqueie ${NAME} e siga para ver as publicações.`)).toBeTruthy();
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe(
      'Siga para ver as publicações',
    );
  });

  it('G5 (UIC-07): a confirmed follow marks the focus, refreshes the route once and shows the nine-square skeleton meanwhile', async () => {
    follow.mockResolvedValue({ ok: true, following: true, followerCount: 3 });
    refresh.mockReturnValue(new Promise(() => {}));
    const { container } = render(lock());
    fireEvent.click(screen.getByRole('button', { name: `Seguir ${NAME}` }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(follow).toHaveBeenCalledWith(ID);
    const busy = await waitFor(() => {
      const found = container.querySelector('[aria-busy="true"]');
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    expect(busy.getAttribute('aria-label')).toBe('Carregando publicações');
    expect(busy.children).toHaveLength(9);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText('Siga para ver as publicações')).toBeNull();
    expect(consumeFocusAfterFollow(ID)).toBe(true);
  });

  it('G6 (UIC-12): a failed follow keeps the card and the button, toasts the fixed sentence, marks nothing and refreshes nothing', async () => {
    follow.mockResolvedValue({ ok: false, code: 'generic' });
    const { container } = render(lock());
    fireEvent.click(screen.getByRole('button', { name: `Seguir ${NAME}` }));
    await waitFor(() =>
      expect(toast.show).toHaveBeenCalledWith({
        tone: 'error',
        message: 'Não foi possível seguir agora. Tente novamente.',
      }),
    );
    expect(refresh).not.toHaveBeenCalled();
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    expect(screen.getByText('Siga para ver as publicações')).toBeTruthy();
    expect(screen.getByRole('button', { name: `Seguir ${NAME}` }).textContent).toBe('Seguir');
    expect(consumeFocusAfterFollow(ID)).toBe(false);
  });

  it('G7 (UIC-12): a refresh that settles without unmounting the card returns it showing Seguindo', async () => {
    follow.mockResolvedValue({ ok: true, following: true, followerCount: 3 });
    let settle: () => void = () => {};
    refresh.mockReturnValue(
      new Promise<void>((resolve) => {
        settle = resolve;
      }),
    );
    const { container } = render(lock());
    fireEvent.click(screen.getByRole('button', { name: `Seguir ${NAME}` }));
    await waitFor(() => expect(container.querySelector('[aria-busy="true"]')).not.toBeNull());
    await act(async () => {
      settle();
    });
    await waitFor(() => expect(container.querySelector('[aria-busy="true"]')).toBeNull());
    expect(screen.getByText('Siga para ver as publicações')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: `Seguindo ${NAME}, toque para deixar de seguir` })
        .textContent,
    ).toBe('Seguindo');
  });

  it('G8 (T-12.6-47): the block never unlocks by itself: it renders from props only', () => {
    const { container } = render(lock());
    expect(container.textContent).not.toMatch(/\d/);
  });
});
