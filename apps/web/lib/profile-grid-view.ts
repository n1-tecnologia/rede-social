import type { TenantRole } from '@rede-social/contracts';
import { KERNEL_PERMISSIONS } from '@rede-social/contracts/moderation';
import { SOCIAL_PERMISSIONS } from '@rede-social/module-social/contracts';

/**
 * 12.6 (D-897, D-900, D-905..D-907, GRID-19..GRID-21): the pure half of the profile's publications
 * grid. No React, no catalog import, no clock, no request: a screen passes the bootstrap's role,
 * permissions and modules (and, for a tile, a post and a translator) and renders what comes back.
 *
 * The web never decides what a viewer may SEE: the API answers open, locked, hidden or unavailable
 * and `loadProfileGrid` maps those. Everything here is either "should this screen ASK at all"
 * (`profileGridAsk`) or "how does this post draw" (the tile functions).
 */

/** Whose profile the screen draws: the caller's own (`/perfil`) or another member's. */
export type ProfileGridTarget = 'own' | 'member';

/** What a screen knows about the viewer, straight from the bootstrap. */
export type ProfileGridAskInput = {
  target: ProfileGridTarget;
  role: TenantRole;
  permissions: readonly string[];
  modules: readonly { key: string }[];
};

/**
 * Whether the screen asks the API for the grid AT ALL (D-900): when this is false there is no
 * request, no skeleton, no empty state and no section. It decides only whether to ASK; what the
 * viewer may then see is the API's answer.
 *
 * - **Own profile**: the `feed` module is on AND (the role is staff, `admin_tenant` or
 *   `support_tenant`, OR the `social` module is on and `social.participate` is held). So a member with
 *   `social` off gets nothing, while the admin's own grid keeps asking with `social` off (D-897: every
 *   role on its own profile; a support user's grid only shows when it has posts, which the section
 *   decides, not this gate).
 * - **Another member's profile**: `feed` AND `social` are both on AND the viewer holds
 *   `social.participate` OR `moderation.manage`. A staff viewer holding neither (a support user) never
 *   asks.
 *
 * UI-D-900 once said "a staff viewer without `social.participate` sees today's profile"; that sentence
 * conflicts with D-901 for `admin_tenant`, because `social.participate` is composed for the role
 * `member` only and a moderator holds `moderation.manage` instead. The planner's decision adopts D-901
 * and A-UI-17 as written here: either permission, plus the `social` module key. The API handler
 * already accepts either permission.
 */
export function profileGridAsk(input: ProfileGridAskInput): boolean {
  const on = new Set(input.modules.map((module) => module.key));
  if (!on.has('feed')) return false;

  const participates = input.permissions.includes(SOCIAL_PERMISSIONS.participate);
  if (input.target === 'own') {
    if (input.role === 'admin_tenant' || input.role === 'support_tenant') return true;
    return on.has('social') && participates;
  }

  const moderates = input.permissions.includes(KERNEL_PERMISSIONS.moderationManage);
  return on.has('social') && (participates || moderates);
}
