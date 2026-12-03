// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 2026-12-03 — the profile's insights open IN PLACE of everything under the hero:
 *  1. the view under the hero follows the address (`?view=insights`, a panel step for the owner), the
 *     closed one `hidden`, both always in the DOM;
 *  2. the hero's circle is a real link to the other view, pressed (`aria-expanded`) while open;
 *  3. a plain click only pushes the address (no route render), and a modified click is the browser's;
 *  4. opening goes to the address the server rendered the insights for (`openHref`);
 *  5. "Voltar ao perfil" (the panel header's, in place of the tenant mark) closes them and brings the
 *     page back to its top.
 */

// The address as Next would hand it to `useSearchParams` (synced with `history.pushState`).
let search = '';
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search),
}));

const { ProfileInsightsBack, ProfileInsightsToggle, ProfileInsightsView, PROFILE_INSIGHTS_ID } =
  await import('./ProfileInsights');

function Page({
  kind,
  openHref = '/perfil?view=insights',
}: {
  kind: 'owner' | 'member';
  openHref?: string;
}) {
  return (
    <>
      <ProfileInsightsToggle kind={kind} label="Insights" openHref={openHref} />
      <ProfileInsightsView
        kind={kind}
        profile={<p>conteúdo do perfil</p>}
        insights={<p>conteúdo dos insights</p>}
      />
    </>
  );
}

const view = (name: 'profile' | 'insights') =>
  document.querySelector(`[data-profile-view="${name}"]`) as HTMLElement;
const toggle = () => screen.getByRole('link', { name: 'Insights' });

let push: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  search = '';
  // The push re-renders through the mocked `useSearchParams`, as Next's sync would.
  push = vi.spyOn(window.history, 'pushState').mockImplementation((_d, _u, url) => {
    search = new URL(String(url), 'http://x.local').search.slice(1);
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the view under the hero (1)', () => {
  it('shows the profile on the bare address, the insights hidden but rendered', () => {
    render(<Page kind="member" />);
    expect(view('profile').hidden).toBe(false);
    expect(view('insights').hidden).toBe(true);
    expect(view('insights').id).toBe(PROFILE_INSIGHTS_ID);
    expect(view('insights').textContent).toBe('conteúdo dos insights');
  });

  it('shows the insights on ?view=insights', () => {
    search = 'view=insights';
    render(<Page kind="member" />);
    expect(view('profile').hidden).toBe(true);
    expect(view('insights').hidden).toBe(false);
  });

  it('shows the owner the panel on any panel step, the member never', () => {
    search = 'area=membros&faixa=em-risco';
    render(<Page kind="owner" />);
    expect(view('insights').hidden).toBe(false);
    cleanup();
    render(<Page kind="member" />);
    expect(view('insights').hidden).toBe(true);
  });
});

describe('the circle (2)', () => {
  it('links to the insights while closed and back to the profile while open', () => {
    render(<Page kind="member" />);
    expect(toggle().getAttribute('href')).toBe('/perfil?view=insights');
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(toggle().getAttribute('aria-controls')).toBe(PROFILE_INSIGHTS_ID);
    cleanup();
    search = 'view=insights';
    render(<Page kind="member" />);
    expect(toggle().getAttribute('href')).toBe('/perfil');
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(toggle().className).toContain('bg-white');
  });
});

describe('a click (3)', () => {
  it('swaps the view by pushing the address, and back again', () => {
    const { rerender } = render(<Page kind="member" />);
    fireEvent.click(toggle());
    expect(push).toHaveBeenLastCalledWith(null, '', '/perfil?view=insights');
    rerender(<Page kind="member" />);
    expect(view('insights').hidden).toBe(false);
    fireEvent.click(toggle());
    expect(push).toHaveBeenLastCalledWith(null, '', '/perfil');
    rerender(<Page kind="member" />);
    expect(view('profile').hidden).toBe(false);
  });

  it('leaves a modified click to the browser (new tab, new window)', () => {
    render(<Page kind="member" />);
    for (const modifier of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey'] as const) {
      const event = new MouseEvent('click', { bubbles: true, cancelable: true, [modifier]: true });
      toggle().dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(push).not.toHaveBeenCalled();
  });
});

describe('opening returns to what the server rendered (4)', () => {
  it('reopens on the panel step the page was loaded on', () => {
    search = 'area=membros&membro=abc';
    const openHref = '/perfil?area=membros&membro=abc';
    const { rerender } = render(<Page kind="owner" openHref={openHref} />);
    fireEvent.click(toggle());
    expect(push).toHaveBeenLastCalledWith(null, '', '/perfil');
    rerender(<Page kind="owner" openHref={openHref} />);
    expect(view('profile').hidden).toBe(false);
    expect(toggle().getAttribute('href')).toBe(openHref);
    fireEvent.click(toggle());
    expect(push).toHaveBeenLastCalledWith(null, '', openHref);
  });
});

describe('Voltar ao perfil (5)', () => {
  const back = () => screen.getByRole('link', { name: 'Voltar ao perfil' });
  function WithBack() {
    return (
      <>
        <Page kind="owner" />
        <ProfileInsightsBack label="Voltar ao perfil" />
      </>
    );
  }

  it('is a real link to the profile that closes the insights in place', () => {
    search = 'area=membros';
    const { rerender } = render(<WithBack />);
    expect(back().getAttribute('href')).toBe('/perfil');
    expect(view('insights').hidden).toBe(false);
    fireEvent.click(back());
    expect(push).toHaveBeenLastCalledWith(null, '', '/perfil');
    rerender(<WithBack />);
    expect(view('profile').hidden).toBe(false);
    expect(view('insights').hidden).toBe(true);
  });

  it('brings a page landed on the panel back to its top, and leaves one already there', () => {
    const root = document.createElement('main');
    root.id = 'app-scroll';
    const scrollTo = vi.fn();
    root.scrollTo = scrollTo as unknown as typeof root.scrollTo;
    document.body.append(root);
    try {
      render(<WithBack />);
      root.scrollTop = 0;
      fireEvent.click(back());
      expect(scrollTo).not.toHaveBeenCalled();
      Object.defineProperty(root, 'scrollTop', { configurable: true, value: 420 });
      fireEvent.click(back());
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(scrollTo.mock.calls[0]?.[0]).toMatchObject({ top: 0 });
    } finally {
      root.remove();
    }
  });

  it('leaves a modified click to the browser', () => {
    render(<WithBack />);
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true });
    back().dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(push).not.toHaveBeenCalled();
  });
});
