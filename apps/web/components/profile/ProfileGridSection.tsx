import type { TenantRole } from '@rede-social/contracts';
import { FEED_PERMISSIONS } from '@rede-social/module-feed/contracts';
import { getTranslations } from 'next-intl/server';
import { type ReactNode, Suspense } from 'react';
import { ProfileGridLock } from '@/components/social/ProfileGridLock';
import { loadProfileGrid } from '@/lib/feed';
import { type ProfileGridTarget, profileGridAsk } from '@/lib/profile-grid-view';
import { getSocialProfile } from '@/lib/social';
import { ProfileGridClient, ProfileGridPending } from './ProfileGridClient';
import { ProfileGridEmpty } from './ProfileGridEmpty';
import { ProfileGridError } from './ProfileGridError';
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
 *
 * - `open` with tiles: the paged grid; `open` with none: the empty state, and NOTHING for a support
 *   user reading their own grid (D-897: "when they have posts");
 * - `locked`: the lock block, with the facts of the cached `getSocialProfile` mapped by UI-D-906 (the
 *   viewer who blocked the person: the "Desbloqueie" body and no control; any other viewer who cannot
 *   follow, and a read that failed or found the person ineligible: no block at all);
 * - `hidden`: nothing, no wrapper, no heading; `unavailable`: the first-page error line.
 *
 * The heading is the SAME element in every state that draws, above the lock/grid swap, so a follow that
 * refreshes the route leaves it mounted and it can take the focus the follow marked.
 */
export async function ProfileGridSection({
  target,
  membershipId,
  name,
  role,
  permissions,
  retryHref,
}: ProfileGridProps) {
  const [result, t] = await Promise.all([
    loadProfileGrid(membershipId),
    getTranslations('profile'),
  ]);

  if (result.status === 'hidden') return null;

  const headingId = profileGridHeadingId(membershipId);
  const section = (body: ReactNode) => (
    <section aria-labelledby={headingId} data-testid="profile-grid-section">
      <ProfileGridHeading id={headingId} membershipId={membershipId}>
        {t('grid.title')}
      </ProfileGridHeading>
      {body}
    </section>
  );

  if (result.status === 'unavailable') {
    return section(
      <ProfileGridError
        kind="first"
        message={t('grid.errors.first')}
        retryLabel={t('grid.errors.retry')}
        retryHref={retryHref}
      />,
    );
  }

  if (result.status === 'locked') {
    const [social, tSocial] = await Promise.all([
      getSocialProfile(membershipId),
      getTranslations('social'),
    ]);
    // The facts say what is OFFERED, never why. Without them there is no honest control to draw.
    if (social.status !== 'ok') return null;
    const blocker = social.data.blockedByViewer === true;
    if (!blocker && social.data.canFollow === false) return null;

    return section(
      <ProfileGridLock
        membershipId={membershipId}
        name={name}
        title={tSocial('gridLock.title')}
        body={tSocial(blocker ? 'gridLock.bodyBlocker' : 'gridLock.body', { name })}
        showControl={!blocker}
        loadingLabel={t('grid.loading')}
      />,
    );
  }

  if (result.page.items.length > 0) {
    return section(
      <ProfileGridClient
        membershipId={membershipId}
        initialItems={result.page.items}
        initialCursor={result.page.nextCursor}
        headingId={headingId}
      />,
    );
  }

  // An open answer with no tile: the empty state, never reached from the lock.
  if (target === 'member') {
    return section(
      <ProfileGridEmpty
        title={t('grid.empty.visitor.title')}
        body={t('grid.empty.visitor.body', { name })}
      />,
    );
  }

  // D-897: a support user's own grid draws only when it has posts.
  if (role === 'support_tenant') return null;

  // The link is drawn only for a viewer who may publish (the composed permission); the destination
  // follows the role as a link target only, never as an access decision.
  if (!permissions.includes(FEED_PERMISSIONS.create)) {
    return section(
      <ProfileGridEmpty
        title={t('grid.empty.own.title')}
        body={t('grid.empty.own.bodyNoCreate')}
      />,
    );
  }
  const admin = role === 'admin_tenant';
  return section(
    <ProfileGridEmpty
      title={t('grid.empty.own.title')}
      body={t(admin ? 'grid.empty.own.bodyAdmin' : 'grid.empty.own.bodyMember')}
      action={
        admin
          ? { href: '/inicio', label: t('grid.empty.own.ctaAdmin') }
          : { href: '/inicio?aba=explorar', label: t('grid.empty.own.ctaMember') }
      }
    />,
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
