import { KERNEL_PERMISSIONS } from '@rede-social/contracts/moderation';
import { SOCIAL_PERMISSIONS } from '@rede-social/module-social/contracts';
import { describe, expect, it } from 'vitest';
import { type ProfileGridAskInput, profileGridAsk } from './profile-grid-view';

/**
 * 12.6 (D-897, D-900): `profileGridAsk` is the ONE gate that decides whether a screen asks the API for
 * the grid. The table has a row for every cell of the rule.
 */

const PARTICIPATE = SOCIAL_PERMISSIONS.participate;
const MODERATE = KERNEL_PERMISSIONS.moderationManage;
const on = (...keys: string[]) => keys.map((key) => ({ key }));

type Row = [string, ProfileGridAskInput, boolean];

const rows: Row[] = [
  // The caller's OWN profile.
  [
    'own: a member with feed, social and social.participate asks',
    { target: 'own', role: 'member', permissions: [PARTICIPATE], modules: on('feed', 'social') },
    true,
  ],
  [
    'own: a member with social OFF asks nothing (no grid, no skeleton, no request)',
    { target: 'own', role: 'member', permissions: [PARTICIPATE], modules: on('feed') },
    false,
  ],
  [
    'own: a member without social.participate asks nothing',
    { target: 'own', role: 'member', permissions: [], modules: on('feed', 'social') },
    false,
  ],
  [
    'own: a member with social.participate but the feed module off asks nothing',
    { target: 'own', role: 'member', permissions: [PARTICIPATE], modules: on('social') },
    false,
  ],
  [
    'own: the admin keeps asking with social OFF',
    { target: 'own', role: 'admin_tenant', permissions: [MODERATE], modules: on('feed') },
    true,
  ],
  [
    'own: the admin with social ON asks',
    { target: 'own', role: 'admin_tenant', permissions: [], modules: on('feed', 'social') },
    true,
  ],
  [
    'own: a support user asks (the section decides whether an empty answer draws)',
    { target: 'own', role: 'support_tenant', permissions: [], modules: on('feed') },
    true,
  ],
  [
    'own: the admin with the feed module off asks nothing',
    { target: 'own', role: 'admin_tenant', permissions: [], modules: on('social') },
    false,
  ],
  [
    'own: no modules at all asks nothing',
    { target: 'own', role: 'admin_tenant', permissions: [PARTICIPATE, MODERATE], modules: [] },
    false,
  ],
  // ANOTHER member's profile.
  [
    'member: a member with feed, social and social.participate asks',
    { target: 'member', role: 'member', permissions: [PARTICIPATE], modules: on('feed', 'social') },
    true,
  ],
  [
    'member: the moderator (moderation.manage, no social.participate) asks',
    {
      target: 'member',
      role: 'admin_tenant',
      permissions: [MODERATE],
      modules: on('feed', 'social'),
    },
    true,
  ],
  [
    'member: a support viewer holding neither permission asks nothing',
    { target: 'member', role: 'support_tenant', permissions: [], modules: on('feed', 'social') },
    false,
  ],
  [
    'member: a member without social.participate and without moderation.manage asks nothing',
    { target: 'member', role: 'member', permissions: [], modules: on('feed', 'social') },
    false,
  ],
  [
    'member: social OFF asks nothing even for the moderator',
    { target: 'member', role: 'admin_tenant', permissions: [MODERATE], modules: on('feed') },
    false,
  ],
  [
    'member: social OFF asks nothing for a member',
    { target: 'member', role: 'member', permissions: [PARTICIPATE], modules: on('feed') },
    false,
  ],
  [
    'member: the feed module OFF asks nothing',
    {
      target: 'member',
      role: 'admin_tenant',
      permissions: [MODERATE, PARTICIPATE],
      modules: on('social'),
    },
    false,
  ],
  [
    'member: an unrelated module list asks nothing',
    {
      target: 'member',
      role: 'member',
      permissions: [PARTICIPATE],
      modules: on('events', 'communities'),
    },
    false,
  ],
];

describe('profileGridAsk (D-897, D-900)', () => {
  it.each(rows)('%s', (_label, input, expected) => {
    expect(profileGridAsk(input)).toBe(expected);
  });

  it('uses the published permission words, which are pinned here once', () => {
    // A drifted constant must fail a test instead of silently moving the whole table with it.
    expect(PARTICIPATE).toBe('social.participate');
    expect(MODERATE).toBe('moderation.manage');
  });
});
