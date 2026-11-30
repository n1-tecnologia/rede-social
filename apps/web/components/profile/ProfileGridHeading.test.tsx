// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { consumeFocusAfterFollow, markFocusAfterFollow } from '@/components/social/post-focus';
import { ProfileGridHeading } from './ProfileGridHeading';
import { consumeGridScrollAfterPin, markGridScrollAfterPin } from './pin-return';

/**
 * 12.6 (UI-D-906, UIC-07): the section's visually hidden heading. It is programmatically focusable and
 * takes focus exactly once, after a follow marked THIS profile; it never steals focus on a plain visit.
 */

const ID = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
  consumeFocusAfterFollow(ID);
  consumeFocusAfterFollow(OTHER);
  consumeGridScrollAfterPin(ID);
  consumeGridScrollAfterPin(OTHER);
});
afterEach(cleanup);

describe('ProfileGridHeading', () => {
  it('H1: an h2 with the id, tabIndex -1, visually hidden, carrying the text', () => {
    render(
      <ProfileGridHeading id="profile-grid-title" membershipId={ID}>
        Publicações
      </ProfileGridHeading>,
    );
    const heading = screen.getByRole('heading', { level: 2, name: 'Publicações' });
    expect(heading.id).toBe('profile-grid-title');
    expect(heading.getAttribute('tabindex')).toBe('-1');
    expect(heading.className).toContain('sr-only');
  });

  it('H2: a plain visit never takes focus', () => {
    render(
      <ProfileGridHeading id="g" membershipId={ID}>
        Publicações
      </ProfileGridHeading>,
    );
    expect(document.activeElement).toBe(document.body);
  });

  it('H3: after a follow marked this profile the heading takes focus once on mount', () => {
    markFocusAfterFollow(ID);
    render(
      <ProfileGridHeading id="g" membershipId={ID}>
        Publicações
      </ProfileGridHeading>,
    );
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2 }));
    expect(consumeFocusAfterFollow(ID)).toBe(false);
  });

  it('H4: a mark for another profile is left alone and steals nothing', () => {
    markFocusAfterFollow(OTHER);
    render(
      <ProfileGridHeading id="g" membershipId={ID}>
        Publicações
      </ProfileGridHeading>,
    );
    expect(document.activeElement).toBe(document.body);
    expect(consumeFocusAfterFollow(OTHER)).toBe(true);
  });

  it('H5: the heading that persists across the refresh takes focus when the mark arrives later', () => {
    const view = render(
      <ProfileGridHeading id="g" membershipId={ID}>
        Publicações
      </ProfileGridHeading>,
    );
    expect(document.activeElement).toBe(document.body);
    markFocusAfterFollow(ID);
    view.rerender(
      <ProfileGridHeading id="g" membershipId={ID}>
        Publicações
      </ProfileGridHeading>,
    );
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2 }));
  });
});

describe('ProfileGridHeading - the scroll after a pin write (12.7, D-922, UI-D-918, UIC-27)', () => {
  const scrollIntoView = vi.fn();
  beforeEach(() => {
    scrollIntoView.mockClear();
    Element.prototype.scrollIntoView = scrollIntoView;
  });

  const inSection = (membershipId = ID) => (
    <section aria-labelledby="g" data-testid="profile-grid-section">
      <ProfileGridHeading id="g" membershipId={membershipId}>
        Publicações
      </ProfileGridHeading>
    </section>
  );

  it('S1: with a fresh mark for its membership the section scrolls to the top once, instantly', () => {
    markGridScrollAfterPin(ID);
    const view = render(inSection());
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'instant' });
    expect(scrollIntoView.mock.contexts[0]).toBe(screen.getByTestId('profile-grid-section'));

    view.rerender(inSection());
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it('S2: a plain visit never scrolls', () => {
    render(inSection());
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("S3: another membership's mark is left alone and nothing scrolls", () => {
    markGridScrollAfterPin(OTHER);
    render(inSection());
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(consumeGridScrollAfterPin(OTHER)).toBe(true);
  });

  it('S4: a follow mark still focuses the heading and does not scroll', () => {
    markFocusAfterFollow(ID);
    render(inSection());
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2 }));
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('S5: with an environment that has no scrollIntoView nothing throws', () => {
    // @ts-expect-error simulating an environment without the method
    Element.prototype.scrollIntoView = undefined;
    markGridScrollAfterPin(ID);
    expect(() => render(inSection())).not.toThrow();
    expect(consumeGridScrollAfterPin(ID)).toBe(false);
  });

  it('S6: a heading outside a section does nothing and does not throw', () => {
    markGridScrollAfterPin(ID);
    render(
      <ProfileGridHeading id="g" membershipId={ID}>
        Publicações
      </ProfileGridHeading>,
    );
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
