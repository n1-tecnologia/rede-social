import { EmptyState } from '@rede-social/ui';
import { CircleAlert, Pencil, Settings } from 'lucide-react';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { OwnerPanelSection } from '@/components/dashboard/OwnerPanelSection';
import { ActivitySkeleton } from '@/components/profile/activity/ActivitySkeleton';
import { ProfileCompletenessCard } from '@/components/profile/ProfileCompletenessCard';
import { ProfileGrid } from '@/components/profile/ProfileGridSection';
import { ProfileHero, ProfileHeroAction } from '@/components/profile/ProfileHero';
import { ProfileInsightsToggle, ProfileInsightsView } from '@/components/profile/ProfileInsights';
import { ProfileRailSkeleton, ProfileSection } from '@/components/profile/ProfileSection';
import { MyAnswersSection, MyAnswersSkeleton } from '@/components/profile-form/MyAnswersSection';
import { NewQuestionsNotice } from '@/components/profile-form/NewQuestionsNotice';
import { OwnPostsCount } from '@/components/social/OwnPostsCount';
import { SocialProfileBlock } from '@/components/social/SocialProfileBlock';
import { adminIconFor } from '@/lib/admin-icon';
import { readAdminIconChoice } from '@/lib/admin-icon-cookie';
import { requireBootstrap } from '@/lib/bootstrap';
import { instagramLinkView } from '@/lib/feed-view';
import { ownerPanelFlags } from '@/lib/owner-panel';
import { loadOwnProfile } from '@/lib/profile';
import { preloadProfileSections } from '@/lib/profile-activity';
import {
  moduleFlags,
  profileCompleteness,
  readsCommunityAccess,
} from '@/lib/profile-activity-view';
import { profileFormSurfaces } from '@/lib/profile-form/profile-surfaces';
import { profileGridAsk } from '@/lib/profile-grid-view';
import { insightsOpenHref, profileInsightsKind } from '@/lib/profile-insights';
import { splitProfileBio } from '@/lib/profile-instagram';
import { getHostTenant } from '@/lib/tenant-host';
import { ProfileActivity } from './ProfileActivity';
import { ProfileCommunitiesRail } from './ProfileCommunitiesRail';
import { ProfileEventsRail } from './ProfileEventsRail';

/**
 * `/perfil` (PROF-01), the member's own profile.
 *
 * **2026-12-03, the Insights** (`lib/profile-insights.ts`): "Sua atividade" and the owner's panel no
 * longer sit under the publications grid (an infinite list, so they were reached only after its last
 * page). A bar-chart circle, first of the hero's corner icons (`ProfileInsightsToggle`, admin and
 * member only), swaps EVERYTHING under the hero for them and back (`ProfileInsightsView`): the hero
 * stays mounted, the address says which view is open (`?view=insights`, or any `?area=` step of the
 * owner's panel), and both views are rendered here, as the page always did, with the closed one
 * `hidden`. The profile view keeps the order below, the grid where it was; the notes that place the
 * report or the panel "in the same place" now read "in the insights view".
 *
 * Since 2026-10-12 (the REINE prototype's profile as a reference, not a copy) it is a hero, a warning
 * and up to three sections:
 * - the hero (`ProfileHero`): the tenant's gradient band with the pencil ("Editar perfil") and the
 *   gear ("Configurações") in its corner, where the rows used to be, the photo over the band, then
 *   the name, the Instagram link, the e-mail (the administrator's alone since 2026-11-17) and the
 *   bio, centred on the band (2026-10-13). The
 *   "Membros" row is gone with them: a member no longer learns who is in the community (`/membros`
 *   is the staff's, `member-directory`);
 * - the follower and following counts (`SocialProfileBlock mode="own"`, 09-10, D-468), only for a viewer
 *   holding `social.participate`: the same cells as another member's profile, but here the follower
 *   cells are links to the PRIVATE lists `/perfil/seguidores` and `/perfil/seguindo`, which take no id.
 *   No "Mensagem" (D-471). **12.6 (D-898) reversed the part of D-471 that said no post list and no post
 *   count: the profile screens now carry a third cell, "Publicações", and the publications grid under
 *   the counts (D-899); Início and Explorar are untouched.** The admin has no follower counts (D-467),
 *   so for that role the "Publicações" cell stands alone (`OwnPostsCount`);
 * - the publications grid (`ProfileGrid`, 12.6, D-897, D-899, D-900): in the SAME flex group as the
 *   counts (16px between them, the grid full-bleed outside the `px-4` wrapper), in its OWN `Suspense`
 *   so a slow or failing grid never delays or blanks the profile. `profileGridAsk` decides first
 *   whether this screen asks at all: a member with `social` off gets today's markup byte for byte
 *   (no group, no cell, no grid, no request); the admin's own grid keeps asking with `social` off;
 * - "Complete seu perfil" (`ProfileCompletenessCard`): the warning, only while the photo, the bio or
 *   the Instagram is missing, from the profile the page already holds (it waits for nothing). It is
 *   all that is left of the "Atividades" dashboard, which the owner removed on 2026-10-13;
 * - "Sua atividade" (`MemberActivityReport`, 2026-10-13; 08.7-03 on real data): the
 *   rede-social-dashboard preview's member report, for the `member` role ONLY (the staff never see
 *   it), on the member's OWN numbers of the nightly snapshot (`GET /v1/dashboard/activity`), with
 *   "Em breve" where nothing is measured yet. It streams in its own `Suspense` (`ProfileActivity`,
 *   `ActivitySkeleton`) with its own preparing and error cards;
 * - the owner's panel (`OwnerPanelSection`, 2026-10-15): the rede-social-dashboard preview's "Dono
 *   do cliente" screen, for the `admin_tenant` role ONLY (members and support never see it), in the
 *   same place as "Sua atividade". Its six areas, lists and details navigate by the query on
 *   `/perfil` (`?area=membros`, `lib/owner-panel.ts`); the tenant's name, icon and host are real, the
 *   numbers are SAMPLE values, untagged, until the backend measures them (item 10);
 * - "Eventos" and "Comunidades": the member's galleries, with their "Ver todos".
 * Each section exists only with its module on, and costs no request without it.
 *
 * **Nothing here waits for the sections.** The page reads what the hero needs (the bootstrap, the
 * profile, the admin icon), starts every section read beside it (`preloadProfileSections`), and
 * streams each section in its own `Suspense`; the loaders never throw, so a failed read is that
 * section's error card and never `app/error.tsx`. ONE clock read serves every relative label.
 *
 * 2026-10-09: the member's Instagram is stored inside the bio (`lib/profile-instagram.ts`), so the
 * page splits it: the hero shows the text as the bio and the handle as a link under the name, the
 * same link a post of theirs carries (`instagramLinkView`).
 *
 * **A tab page** (the Perfil tab of the BottomNav and the rail), so, like `/inicio` and
 * `/eventos`, it has no `PageHeader`. Its h1 "Perfil" stays for assistive tech only; the visible
 * heading is the member's name, the hero's h2.
 *
 * **The e-mail is decided here, on the server (2026-11-17).** The page already holds the viewer's own
 * role (D-47), and only `admin_tenant` gets the profile's e-mail handed to `ProfileHero`; for
 * `member` and `support_tenant` the prop is absent, so the string is not in the HTML at all, which
 * hiding it with CSS would not achieve. `support_tenant` is held back by the lowest-risk reading of
 * the ask. `GET /v1/me/profile` still returns it: it is the owner's own data, only its display changed.
 *
 * The platform host has no membership to show, so it lands back on `/inicio`. A refusal the
 * bootstrap map knows redirects (`requireBootstrap`, `loadOwnProfile`); a profile that cannot be
 * read renders the generic "Tentar novamente" empty state here rather than the app-level error page
 * (E1/error).
 */
export default async function ProfilePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const hostTenant = await getHostTenant();
  if (hostTenant.mode === 'platform') redirect('/inicio');

  // The layout reads the same cached bootstrap; the sections' reads start before the profile's.
  const bootstrap = await requireBootstrap();
  const flags = moduleFlags(bootstrap.modules);
  const role = bootstrap.membership.role;
  preloadProfileSections(flags, role);
  // D-900: decided before any render work. False means no group, no cell, no grid and no request.
  const askGrid = profileGridAsk({
    target: 'own',
    role,
    permissions: bootstrap.permissions,
    modules: bootstrap.modules,
  });

  const [t, tf, ta, profile, iconChoice] = await Promise.all([
    getTranslations('profile'),
    getTranslations('feed'),
    getTranslations('profile.activity'),
    loadOwnProfile(),
    readAdminIconChoice(),
  ]);
  // The viewer's OWN role: the only one this screen may know (D-47).
  const adminLabel = role === 'admin_tenant' ? tf('post.adminBadge') : null;
  // 2026-11-17: the account e-mail under the name is the administrator's alone. `support_tenant` is
  // held back on purpose (the lowest-risk reading of the ask: only `admin_tenant` is named).
  const showEmail = role === 'admin_tenant';

  if (!profile) {
    return (
      <div className="flex flex-col gap-6 px-4 pt-4 md:px-0">
        <h1 className="sr-only">{t('title')}</h1>
        <EmptyState
          variant="card"
          icon={CircleAlert}
          title={t('errors.title')}
          body={t('errors.generic')}
          action={
            <a
              href="/perfil"
              className="inline-flex h-11 items-center justify-center rounded-xl border border-border-secondary px-5 text-sm font-bold text-text transition-colors hover:bg-bg-hover"
            >
              {t('errors.retry')}
            </a>
          }
        />
      </div>
    );
  }

  // 2026-10-09: the stored bio carries the Instagram line; the hero shows the text and the link.
  const { text: bio, instagram } = splitProfileBio(profile.bio);
  const completeness = profileCompleteness({
    avatarAssetId: profile.avatarAssetId,
    bioText: bio,
    instagram,
  });
  const tz = bootstrap.tenant.timezone;
  const nowMs = Date.now();
  // 12-14: the profile form's two surfaces, for the member role with the module on only.
  const formSurfaces = profileFormSurfaces(role, bootstrap.profileForm);
  const showCompleteness = completeness.done < completeness.total;

  // 2026-12-03: the insights of this role (none for support), and the two views under the hero.
  const insightsKind = profileInsightsKind(role);
  const query = await searchParams;

  const profileView = (
    <>
      {/* D-899: the counts and the grid share ONE flex group, so the page's `gap-8` does not apply
          between them (16px). Without the grid (`social` off for a member) the wrapper is exactly
          today's, with no extra flex item. */}
      {askGrid ? (
        <div className="flex flex-col gap-4 empty:hidden">
          {role === 'admin_tenant' ? (
            <div className="px-4 empty:hidden">
              <OwnPostsCount membershipId={profile.membershipId} />
            </div>
          ) : null}
          {role === 'member' ? (
            <div className="px-4 empty:hidden">
              <SocialProfileBlock
                mode="own"
                membershipId={profile.membershipId}
                name={profile.displayName}
                permissions={bootstrap.permissions}
                retryHref="/perfil"
                postsCount
              />
            </div>
          ) : null}
          <ProfileGrid
            target="own"
            membershipId={profile.membershipId}
            name={profile.displayName}
            role={role}
            permissions={bootstrap.permissions}
            modules={bootstrap.modules}
            retryHref="/perfil"
          />
        </div>
      ) : (
        <div className="px-4 empty:hidden">
          <SocialProfileBlock
            mode="own"
            membershipId={profile.membershipId}
            name={profile.displayName}
            permissions={bootstrap.permissions}
            retryHref="/perfil"
          />
        </div>
      )}

      {/* The completeness card and, directly under it (or in its place when it is not shown), the
          "Há perguntas novas" notice (12-14, D-586, UI-D-589): a member with news about optional
          questions only; the notice dismisses itself on the server. */}
      {showCompleteness || formSurfaces.noticeCount > 0 ? (
        <div className="flex flex-col gap-3 px-4">
          {showCompleteness ? (
            <ProfileCompletenessCard
              percent={completeness.percent}
              percentLabel={t('completeness.percent', { percent: completeness.percent })}
              title={t('completeness.title')}
              progress={t('completeness.progress', {
                done: completeness.done,
                total: completeness.total,
              })}
              items={completeness.items.map((item) => ({
                key: item.key,
                label: t(`completeness.items.${item.key}`),
                done: item.done,
                stateLabel: item.done
                  ? t('completeness.state.done')
                  : t('completeness.state.missing'),
              }))}
              cta={{ href: '/perfil/editar', label: t('completeness.cta') }}
            />
          ) : null}
          {formSurfaces.noticeCount > 0 ? (
            <NewQuestionsNotice
              tenantName={bootstrap.tenant.displayName}
              count={formSurfaces.noticeCount}
            />
          ) : null}
        </div>
      ) : null}

      {/* 12-14 (D-584, UI-D-590): "Minhas respostas", for the member role with the module on only
          (the bootstrap carries `profileForm` then), in its own Suspense so a slow or failing read
          never delays or blanks the profile. It renders nothing without an active question. */}
      {formSurfaces.showAnswers ? (
        <Suspense fallback={<MyAnswersSkeleton />}>
          <MyAnswersSection tenantName={bootstrap.tenant.displayName} />
        </Suspense>
      ) : null}

      {flags.events ? (
        <ProfileSection
          id="events"
          title={t('sections.events')}
          seeAll={{
            href: '/eventos/meus',
            label: t('sections.seeAllEvents'),
            ariaLabel: t('sections.seeAllEventsLabel'),
          }}
        >
          <Suspense fallback={<ProfileRailSkeleton kind="poster" />}>
            <ProfileEventsRail tz={tz} nowMs={nowMs} />
          </Suspense>
        </ProfileSection>
      ) : null}

      {flags.communities ? (
        <ProfileSection
          id="communities"
          title={t('sections.communities')}
          seeAll={{
            href: '/comunidades',
            label: t('sections.seeAllCommunities'),
            ariaLabel: t('sections.seeAllCommunitiesLabel'),
          }}
        >
          <Suspense fallback={<ProfileRailSkeleton kind="tile" />}>
            <ProfileCommunitiesRail readsAccess={readsCommunityAccess(flags, role)} />
          </Suspense>
        </ProfileSection>
      ) : null}
    </>
  );

  // The insights view: "Sua atividade" for the member, the owner's panel for the admin.
  const insightsView =
    insightsKind === 'member' ? (
      <ProfileSection id="activity" title={ta('title')} meta={ta('period')} titleStyle="prominent">
        <Suspense fallback={<ActivitySkeleton />}>
          <ProfileActivity tz={tz} nowMs={nowMs} />
        </Suspense>
      </ProfileSection>
    ) : insightsKind === 'owner' ? (
      <OwnerPanelSection
        tenantName={bootstrap.tenant.displayName}
        branding={bootstrap.tenant.branding}
        host={hostTenant}
        query={query}
        timeZone={tz}
        flags={ownerPanelFlags(bootstrap.modules)}
      />
    ) : null;

  return (
    <div className="flex flex-col gap-8 pb-6">
      <h1 className="sr-only">{t('title')}</h1>

      <ProfileHero
        displayName={profile.displayName}
        avatarAssetId={profile.avatarAssetId}
        bio={bio || null}
        instagram={instagram === null ? null : instagramLinkView(instagram, tf)}
        email={showEmail ? profile.email : undefined}
        adminLabel={adminLabel}
        adminIcon={adminIconFor(iconChoice, profile.membershipId)}
        actions={
          <>
            {insightsKind ? (
              <ProfileInsightsToggle
                kind={insightsKind}
                label={t('actions.insights')}
                openHref={insightsOpenHref(query, insightsKind)}
              />
            ) : null}
            <ProfileHeroAction href="/perfil/editar" label={t('actions.edit')} icon={Pencil} />
            <ProfileHeroAction
              href="/configuracoes"
              label={t('actions.settings')}
              icon={Settings}
            />
          </>
        }
      />

      {insightsKind ? (
        <ProfileInsightsView kind={insightsKind} profile={profileView} insights={insightsView} />
      ) : (
        profileView
      )}
    </div>
  );
}
