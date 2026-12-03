import { describe, expect, it } from 'vitest';
import { screenForHref, screenOfTab } from './preview-routes';

describe('screenForHref — the app links the phone preview follows', () => {
  it('maps every emulated route, with its sub-paths, query and hash', () => {
    expect(screenForHref('/inicio')).toBe('home');
    expect(screenForHref('/eventos')).toBe('events');
    expect(screenForHref('/eventos/123?origem=inicio')).toBe('events');
    expect(screenForHref('/comunidades/abc#topo')).toBe('communities');
    expect(screenForHref('/reels')).toBe('reels');
    expect(screenForHref('/perfil/editar')).toBe('profile');
    // 2026-12-03: the profile with its insights open is the insights screen; any other query is not.
    expect(screenForHref('/perfil?view=insights')).toBe('insights');
    expect(screenForHref('/perfil?x=1&view=insights#topo')).toBe('insights');
    expect(screenForHref('/perfil')).toBe('profile');
    expect(screenForHref('/perfil#activity')).toBe('profile');
    expect(screenForHref('/perfil?view=outra')).toBe('profile');
    expect(screenForHref('/perfil/editar?view=insights')).toBe('profile');
    expect(screenForHref('/membros')).toBe('profile');
    // 2026-10-12: the sample author's link is a member's profile, never the staff's directory.
    expect(screenForHref('/membros/exemplo')).toBe('profile');
    expect(screenForHref('/entrar')).toBe('login');
    expect(screenForHref('/configuracoes')).toBe('settings');
    expect(screenForHref('/configuracoes/midia')).toBe('settings');
  });

  it('follows nothing else: unknown routes, look-alike prefixes and absolute URLs', () => {
    expect(screenForHref('/post/device-preview-post')).toBeNull();
    expect(screenForHref('/eventosx')).toBeNull();
    expect(screenForHref('https://example.com/inicio')).toBeNull();
    expect(screenForHref('')).toBeNull();
  });
});

describe('screenOfTab — a nav tab key to its preview screen', () => {
  it('knows the kernel and module tabs and nothing else', () => {
    expect(screenOfTab('home')).toBe('home');
    expect(screenOfTab('events')).toBe('events');
    expect(screenOfTab('profile')).toBe('profile');
    expect(screenOfTab('login')).toBeNull();
    expect(screenOfTab('feed')).toBeNull();
  });

  it("12.8-07: the feed (the lupa's slot) has no preview screen, so the preview's bar never holds a fifth slot and mirrors no dense ladder", () => {
    // If this starts failing, the preview now draws the lupa: give its top bar the app's dense
    // ladder (TopBar.tsx, five or more slots) or prove the bar still holds at most four slots.
    expect(screenOfTab('feed')).toBeNull();
    expect(screenOfTab('reels')).not.toBeNull();
  });
});
