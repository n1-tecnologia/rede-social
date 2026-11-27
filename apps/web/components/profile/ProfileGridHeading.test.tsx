// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { consumeFocusAfterFollow, markFocusAfterFollow } from '@/components/social/post-focus';
import { ProfileGridHeading } from './ProfileGridHeading';

/**
 * 12.6 (UI-D-906, UIC-07): the section's visually hidden heading. It is programmatically focusable and
 * takes focus exactly once, after a follow marked THIS profile; it never steals focus on a plain visit.
 */

const ID = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
  consumeFocusAfterFollow(ID);
  consumeFocusAfterFollow(OTHER);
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
