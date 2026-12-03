import { describe, expect, it } from 'vitest';
import { ownerAreaHref } from './owner-panel';
import {
  insightsOpen,
  insightsOpenHref,
  PROFILE_INSIGHTS_HREF,
  PROFILE_PATH,
  profileInsightsKind,
} from './profile-insights';

/**
 * The profile's insights (2026-12-03), opened in place under the hero of `/perfil`:
 *  1. only the admin (the owner's panel) and the member ("Sua atividade") have them;
 *  2. they live on the profile's own address: `?view=insights`, and the panel's links stay
 *     `/perfil?area=…`;
 *  3. the address decides whether they are open: `?view=insights` for both, any `?area=` step for
 *     the owner only, never for a role without insights.
 */
describe('profileInsightsKind (1)', () => {
  it('gives the owner the panel, the member the activity, the support nothing', () => {
    expect(profileInsightsKind('admin_tenant')).toBe('owner');
    expect(profileInsightsKind('member')).toBe('member');
    expect(profileInsightsKind('support_tenant')).toBeNull();
  });
});

describe('the insights live on /perfil (2)', () => {
  it('opens them with a query on the profile, and the panel keeps its address', () => {
    expect(PROFILE_PATH).toBe('/perfil');
    expect(PROFILE_INSIGHTS_HREF).toBe('/perfil?view=insights');
    expect(ownerAreaHref('financeiro')).toBe('/perfil?area=financeiro');
  });
});

describe('insightsOpen (3)', () => {
  const q = (search: string) => new URLSearchParams(search);

  it('opens on ?view=insights for both roles', () => {
    expect(insightsOpen(q('view=insights'), 'owner')).toBe(true);
    expect(insightsOpen(q('view=insights'), 'member')).toBe(true);
    expect(insightsOpen(q('x=1&view=insights'), 'member')).toBe(true);
  });

  it('opens on a panel step for the owner only', () => {
    expect(insightsOpen(q('area=membros'), 'owner')).toBe(true);
    expect(insightsOpen(q('area='), 'owner')).toBe(true);
    expect(insightsOpen(q('area=membros'), 'member')).toBe(false);
  });

  it('stays closed on the bare profile, another view, or a role without insights', () => {
    expect(insightsOpen(q(''), 'owner')).toBe(false);
    expect(insightsOpen(q(''), 'member')).toBe(false);
    expect(insightsOpen(q('view=outra'), 'member')).toBe(false);
    expect(insightsOpen(q('view=INSIGHTS'), 'member')).toBe(false);
    expect(insightsOpen(q('view=insights'), null)).toBe(false);
    expect(insightsOpen(q('area=membros'), null)).toBe(false);
  });
});

describe('insightsOpenHref — what the circle reopens (4)', () => {
  it('is the page address when it already opens the insights the server rendered', () => {
    expect(insightsOpenHref({ area: 'membros', membro: 'x' }, 'owner')).toBe(
      '/perfil?area=membros&membro=x',
    );
    expect(insightsOpenHref({ view: 'insights' }, 'member')).toBe('/perfil?view=insights');
    expect(insightsOpenHref({ area: ['a&b', 'c'] }, 'owner')).toBe('/perfil?area=a%26b&area=c');
  });

  it('is the plain insights address otherwise (the panel the server rendered by default)', () => {
    expect(insightsOpenHref({}, 'owner')).toBe(PROFILE_INSIGHTS_HREF);
    expect(insightsOpenHref({ area: 'membros' }, 'member')).toBe(PROFILE_INSIGHTS_HREF);
    expect(insightsOpenHref({ x: '1', area: undefined }, 'owner')).toBe(PROFILE_INSIGHTS_HREF);
  });
});
