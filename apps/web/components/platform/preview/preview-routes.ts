import { insightsOpen, PROFILE_PATH } from '@/lib/profile-insights';
import type { PreviewScreen } from './TenantPreviewProvider';

/** The screen a tab key opens in the preview (`home`/`profile` are the kernel's own keys). */
export function screenOfTab(key: string): PreviewScreen | null {
  return key === 'home' ||
    key === 'communities' ||
    key === 'reels' ||
    key === 'events' ||
    key === 'profile'
    ? key
    : null;
}

/**
 * The app routes the preview emulates, by path prefix. A member's profile (`/membros/{id}`, the
 * sample author's `/membros/exemplo`) opens the profile screen too: the preview has no other
 * person's profile, and the directory `/membros` itself is the staff's since 2026-10-12. The first
 * prefix that matches wins.
 */
const ROUTES: ReadonlyArray<readonly [string, PreviewScreen]> = [
  ['/inicio', 'home'],
  ['/comunidades', 'communities'],
  ['/reels', 'reels'],
  ['/eventos', 'events'],
  ['/perfil', 'profile'],
  ['/membros', 'profile'],
  ['/configuracoes', 'settings'],
  ['/entrar', 'login'],
];

/**
 * The preview screen an in-app link opens; `null` for a route the preview does not emulate (a post
 * page, an absolute URL), which the preview then simply does not follow. The profile with its
 * insights open (`/perfil?view=insights`, 2026-12-03) is the `insights` screen: the same profile, with
 * the insights under the hero.
 */
export function screenForHref(href: string): PreviewScreen | null {
  const path = href.split(/[?#]/, 1)[0] ?? '';
  if (path === PROFILE_PATH) {
    const search = href.slice(path.length).split('#', 1)[0] ?? '';
    if (insightsOpen(new URLSearchParams(search), 'member')) return 'insights';
  }
  for (const [prefix, screen] of ROUTES) {
    if (path === prefix || path.startsWith(`${prefix}/`)) return screen;
  }
  return null;
}
