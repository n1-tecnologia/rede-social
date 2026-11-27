import type { TenantRole } from '@rede-social/contracts';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { loadProfileGrid } from '@/lib/feed';
import { type ProfileGridTarget, profileGridAsk } from '@/lib/profile-grid-view';
import { ProfileGridClient, ProfileGridPending } from './ProfileGridClient';
import { ProfileGridHeading } from './ProfileGridHeading';

export interface ProfileGridProps {
  /** `own` on `/perfil`, `member` under another member's profile. */
  target: ProfileGridTarget;
  /** The profile's membership: the grid is read for this id. */
  membershipId: string;
  /** The person's display name (the lock's control name and the visitor's empty body). */
  name: string;
  /** The viewer's role, from the bootstrap. */
  role: TenantRole;
  /** The viewer's COMPOSED permissions (`bootstrap.permissions`). */
  permissions: readonly string[];
  /** The tenant's enabled modules (`bootstrap.modules`). */
  modules: readonly { key: string }[];
  /** The page's own URL, for the reload link of a first page that fails. */
  retryHref: string;
}

/** The DOM id the section's heading carries and the list is named by. */
export function profileGridHeadingId(membershipId: string): string {
  return `profile-grid-heading-${membershipId}`;
}

/**
 * The awaited half of the grid section (12.6, D-897, D-899, D-900): reads the first page and maps the
 * API's answer to a screen. Exported for the unit test only (rendered without the Suspense). It never
 * decides what a viewer may see: it renders what the API answered.
 */
export async function ProfileGridSection({ membershipId }: ProfileGridProps) {
  const [result, t] = await Promise.all([
    loadProfileGrid(membershipId),
    getTranslations('profile'),
  ]);

  if (result.status !== 'open' || result.page.items.length === 0) return null;

  const headingId = profileGridHeadingId(membershipId);
  return (
    <section aria-labelledby={headingId} data-testid="profile-grid-section">
      <ProfileGridHeading id={headingId} membershipId={membershipId}>
        {t('grid.title')}
      </ProfileGridHeading>
      <ProfileGridClient
        membershipId={membershipId}
        initialItems={result.page.items}
        initialCursor={result.page.nextCursor}
        headingId={headingId}
      />
    </section>
  );
}

/**
 * The publications grid of a profile (12.6, GRID-21, D-900): a small non-async server component whose
 * data half is awaited inside its OWN `Suspense`, so a slow or failing grid never blanks or delays the
 * profile above it and the profile never waits for it (the `SocialProfileBlock` pattern).
 *
 * It asks FIRST whether the screen should ask at all (`profileGridAsk`): a member with `social` off, or a
 * viewer the gate does not open, gets NO wrapper, NO heading, NO skeleton, NO empty state and NO request
 * (T-12.6-52).
 */
export function ProfileGrid(props: ProfileGridProps) {
  if (
    !profileGridAsk({
      target: props.target,
      role: props.role,
      permissions: props.permissions,
      modules: props.modules,
    })
  ) {
    return null;
  }

  return (
    <Suspense fallback={<ProfileGridPending />}>
      <ProfileGridSection {...props} />
    </Suspense>
  );
}
