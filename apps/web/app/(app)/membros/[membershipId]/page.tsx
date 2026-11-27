import { KERNEL_PERMISSIONS } from '@rede-social/contracts/moderation';
import { EmptyState, PageHeader } from '@rede-social/ui';
import { CircleAlert } from 'lucide-react';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ProfileAdminTrigger } from '@/components/admin/ProfileAdminTrigger';
import { ProfileGrid } from '@/components/profile/ProfileGridSection';
import { ProfileHeader } from '@/components/profile/ProfileHeader';
import { MemberAnswersBlock } from '@/components/profile-form/MemberAnswersBlock';
import { SocialProfileBlock } from '@/components/social/SocialProfileBlock';
import { loadAdminMemberForProfile } from '@/lib/admin-members';
import { requireBootstrap } from '@/lib/bootstrap';
import { instagramLinkView } from '@/lib/feed-view';
import { memberProfileExit } from '@/lib/member-directory';
import { loadMemberProfile, loadOwnProfile } from '@/lib/profile';
import { profileGridAsk } from '@/lib/profile-grid-view';
import { splitProfileBio } from '@/lib/profile-instagram';
import { getHostTenant } from '@/lib/tenant-host';

/**
 * `/membros/[membershipId]` (PROF-02, UI-SPEC §Member profile) — another member of the SAME
 * community: photo, display name, bio. **Nothing else.** No role badge, no join date, no message
 * (D-45) — and the payload behind it is `.strict()`, so a field added to the row later cannot leak
 * onto this screen without failing the contract.
 *
 * **Since 09-10 (D-467, D-468, UI-D-501) a viewer who holds `social.participate` also sees, under the
 * header, the follower and following counts and the Seguir / Seguindo button** (`SocialProfileBlock`).
 * That block is its own read (`GET /v1/social/members/{id}`), awaited in its own `Suspense`, so the
 * base profile never waits for it and never disappears when it fails. For everyone else - a staff
 * viewer, a staff target (the API's bare 404), a tenant with `social` off - nothing renders and no
 * request is made: the screen is D-45's, byte for byte. No "Mensagem". **12.6 (D-898) reversed the
 * part of D-471 that said no post list and no post count, for the profile screens only (Início and
 * Explorar are untouched):** the counts row carries a third cell, "Publicações", and the publications
 * grid (`ProfileGrid`, D-897, D-899, D-900) sits right under the counts and the follow zone, above
 * "Sobre {name}". `profileGridAsk` decides first whether the screen asks at all (a viewer holding
 * `social.participate` or `moderation.manage` with `feed` and `social` on); a moderator gets the open
 * grid with no mark and no counts block; a support viewer, a staff target and a tenant with `social`
 * off make no request for the grid or the cell. The grid is its own read in its own `Suspense`, and
 * the API alone decides what the viewer sees (the lock, the grid or nothing). The member's Instagram
 * (2026-10-09) is not a new field: it is a line of the bio (`lib/profile-instagram.ts`), split here
 * into the text and a link under the name, the link their posts carry (`instagramLinkView`).
 *
 * **Since 12-14 (D-593, UI-D-592, UI-D-593) the form's answers sit under the same header**
 * (`MemberAnswersBlock`): for a member viewer "Sobre {name}" with ONLY the answers the admin made public
 * (absent when there is nothing to show), for `admin_tenant` and `support_tenant` "Respostas do
 * formulário" with every answer and the privacy markers. Like the social block it is its own read in its
 * own `Suspense` after the base profile, so a slow or failing read never delays or blanks the profile
 * (a small error row with a retry), and the API's bare 404 (module off, staff target) is no block at all.
 *
 * `PageHeader` carries no title on purpose: the display name IS this screen's single `h1`
 * (`headingLevel={1}`), matching the Phase 2 one-h1 rule.
 *
 * **The caller's own membership redirects to `/perfil`** (UI-D-03): a member never meets themselves
 * as a stranger. That is the ONLY special case — the directory's list predicate stays exactly
 * D-47's, and the caller still appears in their own list unfiltered.
 *
 * **Every miss is one screen.** Unknown id, another tenant's id, invited, blocked, soft-deleted: the
 * API answers ONE indistinguishable bare 404 (D-23/TENANT-04) and this route turns all of them into
 * the same `notFound()`. A transport or 5xx failure is a DIFFERENT screen ("Algo deu errado"), so
 * "we could not reach the server" is never dressed up as "this person is not in your community".
 *
 * **The admin entry (D-340, UI-D-275, 08-05).** For holders of `members.manage` or
 * `moderation.manage` in `bootstrap.permissions` — the same composed values the API guards with — the
 * `PageHeader` carries a trailing `ProfileAdminTrigger` that opens THE member admin sheet for this
 * membership. For anyone else nothing renders: the trigger is absent from the DOM and no admin read
 * is made (T-08-30). It renders only AFTER the own-profile redirect, so it can never target the
 * viewer. The profile itself (photo, name, bio) is unchanged.
 *
 * **The way back is the viewer's (2026-10-12, 09-10).** The directory is open to the staff and, while
 * `social` is on, to a member (`canBrowseMemberDirectory`), so the back link, on the profile and on its
 * error screen alike, is `memberProfileExit` of the viewer's OWN role and permissions: `/membros` for
 * whoever can browse it, `/inicio` for a member who reached this profile from a post and has no
 * directory to return to. The profile itself stays readable by every member, by its link.
 *
 * `redirect()` and `notFound()` both throw (Next 16), so both sit OUTSIDE any try/catch.
 */
export default async function MemberProfilePage({
  params,
}: {
  params: Promise<{ membershipId: string }>;
}) {
  const hostTenant = await getHostTenant();
  if (hostTenant.mode === 'platform') redirect('/inicio');

  const { membershipId } = await params;
  const [t, tf, own, result, bootstrap] = await Promise.all([
    getTranslations('members'),
    getTranslations('feed'),
    loadOwnProfile(),
    loadMemberProfile(membershipId),
    requireBootstrap(),
  ]);

  if (own && own.membershipId === membershipId) redirect('/perfil');
  if (result.status === 'not-found') notFound();

  const backHref = memberProfileExit({
    role: bootstrap.membership.role,
    permissions: bootstrap.permissions,
  });

  if (result.status === 'error') {
    return (
      <div className="mx-auto flex w-full max-w-[680px] flex-col gap-3">
        <PageHeader backHref={backHref} backLabel={t('back')} className="md:static md:px-0" />
        <EmptyState
          variant="card"
          icon={CircleAlert}
          title={t('errors.title')}
          body={t('errors.generic')}
          action={
            <a
              href={`/membros/${encodeURIComponent(membershipId)}`}
              className="inline-flex h-11 items-center justify-center rounded-xl border border-border-secondary px-5 text-sm font-bold text-text transition-colors hover:bg-bg-hover"
            >
              {t('errors.retry')}
            </a>
          }
        />
      </div>
    );
  }

  // The admin trigger: permission holders only, and only after the own-profile redirect above.
  const canManageMembers = bootstrap.permissions.includes(KERNEL_PERMISSIONS.membersManage);
  const canModerate = bootstrap.permissions.includes(KERNEL_PERMISSIONS.moderationManage);
  const adminMember =
    canManageMembers || canModerate ? await loadAdminMemberForProfile(membershipId) : null;
  // 2026-10-09: the bio carries the member's Instagram line; the header shows the text and the link.
  const { text: bio, instagram } = splitProfileBio(result.member.bio);

  // D-900: decided before any render work. False means no grid, no cell and no request.
  const askGrid = profileGridAsk({
    target: 'member',
    role: bootstrap.membership.role,
    permissions: bootstrap.permissions,
    modules: bootstrap.modules,
  });
  const retryHref = `/membros/${encodeURIComponent(membershipId)}`;

  return (
    <div className="mx-auto flex w-full max-w-[680px] flex-col gap-3">
      <PageHeader
        backHref={backHref}
        backLabel={t('back')}
        className="md:static md:px-0"
        trailing={
          adminMember ? (
            <ProfileAdminTrigger
              member={adminMember}
              tenantName={bootstrap.tenant.displayName}
              canModerate={canModerate}
              canManageMembers={canManageMembers}
            />
          ) : undefined
        }
      />
      <ProfileHeader
        headingLevel={1}
        displayName={result.member.displayName}
        avatarAssetId={result.member.avatarAssetId}
        bio={bio || null}
        instagram={instagram === null ? null : instagramLinkView(instagram, tf)}
      />
      <SocialProfileBlock
        membershipId={membershipId}
        name={result.member.displayName}
        permissions={bootstrap.permissions}
        retryHref={retryHref}
        postsCount={askGrid}
      />
      {/* D-899: the grid right under the counts and the follow zone, 16px away (the page's gap-3 plus
          mt-1), above "Sobre {name}". The section carries its own heading and its own Suspense. */}
      {askGrid ? (
        <div className="mt-1 empty:hidden">
          <ProfileGrid
            target="member"
            membershipId={membershipId}
            name={result.member.displayName}
            role={bootstrap.membership.role}
            permissions={bootstrap.permissions}
            modules={bootstrap.modules}
            retryHref={retryHref}
          />
        </div>
      ) : null}
      <MemberAnswersBlock
        membershipId={membershipId}
        name={result.member.displayName}
        role={bootstrap.membership.role}
        retryHref={retryHref}
      />
    </div>
  );
}
