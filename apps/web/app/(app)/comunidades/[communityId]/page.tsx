import { PURPOSE_WIDTHS } from '@rede-social/contracts/media';
import { avatarUrlFor } from '@rede-social/contracts/profiles';
import { MediaImage } from '@rede-social/core/ui';
import { CommunityHeader } from '@rede-social/module-communities/ui';
import { FEED_CAPTION_TRUNCATE_AT } from '@rede-social/module-feed/contracts';
import { Avatar, EmptyState, SectionTitle, StatusPill } from '@rede-social/ui';
import { CircleAlert, Lock, Pencil } from 'lucide-react';
import { notFound, redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import {
  loadMoreCommunityPostsAction,
  refreshCommunityPostsAction,
} from '@/app/(app)/comunidades/actions';
import {
  deletePostAction,
  likePostAction,
  unlikePostAction,
} from '@/app/(app)/inicio/feed-actions';
import { likeStoryAction, unlikeStoryAction } from '@/app/(app)/stories/story-actions';
import { StoriesSurface } from '@/components/stories/StoriesSurface';
import { readAdminIconChoice } from '@/lib/admin-icon-cookie';
import { loadAuthorInstagrams, withAuthorInstagrams } from '@/lib/author-instagram';
import { requireBootstrap } from '@/lib/bootstrap';
import { communityRelation, loadCommunity } from '@/lib/communities';
import { inCommunityTab, parseCommunityTab } from '@/lib/community-tabs';
import { loadFeed } from '@/lib/feed';
import { postAdminLabel, postCardView } from '@/lib/feed-view';
import { canBrowseMemberDirectory } from '@/lib/member-directory';
import { gridTileView, type TileTranslator } from '@/lib/profile-grid-view';
import {
  feedCommentsProps,
  postCardLabels,
  postMenuLabels,
  postMenuSafety,
  reelsOverlayProps,
  storyCommentsProps,
} from '@/lib/registry';
import { getCommunityAccess } from '@/lib/store';
import { lockedPageView } from '@/lib/store-view';
import { loadHighlights } from '@/lib/stories';
import {
  highlightGroupView,
  highlightRowCircles,
  openableHighlights,
  storyViewerLabels,
} from '@/lib/story-view';
import { getHostTenant, primaryHostOrigin } from '@/lib/tenant-host';
import { CommunityMenu } from './CommunityMenu';
import { CommunityPosts } from './CommunityPosts';
import { CommunityTabs } from './CommunityTabs';
import { DeleteCommunityControl } from './DeleteCommunityControl';
import { LockedCommunity } from './LockedCommunity';
import { ReactivateCommunity } from './ReactivateCommunity';

/**
 * `/comunidades/[communityId]` (COMM-03, UI-D-43, UI-D-37) — the screen a member lands on when they
 * tap a community card, and the destination every D-71 label in the main feed points at.
 *
 * Its shape is `/post/[postId]`'s, three files and all, because that route already solves every
 * problem this one has: the async `params`, the platform-host redirect, the `Promise.all` of
 * translations plus loads, and the split between "this community is not reachable" and "we could
 * not reach the server".
 *
 * **ID-based, with the slug stored beside it** (D-56's precedent). The URL segment is the uuid, so a
 * rename never breaks a shared link and a `/{slug}` redirect stays trivially addable later.
 *
 * **Every miss is ONE screen** (D-23 / UI-D-16). An unknown id, another tenant's community and a
 * soft-deleted one all arrive here as `loadCommunity`'s single `not-found`, because the API answers
 * one indistinguishable bare 404 for all three and a 400 for an id that is not a uuid. `notFound()`
 * then renders `not-found.tsx`, which says nothing about which it was. A transport or 5xx failure is
 * a DIFFERENT screen below.
 *
 * **An ARCHIVED community still opens, read-only** (UI-D-37, 05-RESEARCH §Pattern 7). Archive is a
 * WRITE gate and a LIST gate, never a feed gate: the page renders normally with the neutral
 * "Arquivada" pill beside the name and its inline note under the description, and the compose entry
 * is ABSENT rather than disabled — the project-wide rule for a control the viewer may not use. A 404
 * here would break both a shared link and every post of that community already in the feed, which is
 * exactly what archiving must not do.
 *
 * **09.3 (the client's FRONT.pdf item 12):** a manager's archived note also carries a LIVE "Excluir
 * comunidade" under Reativar (`DeleteCommunityControl`, D-553): it exists only on an archived
 * community, for whoever may manage communities, and always opens a confirmation first. A member and
 * an active community never see it.
 *
 * **The compose entry is the shipped `ComposeFab`, unchanged** (D-70, UI-D-44), rendered by
 * `FeedList` from the `createHref` and `canPost` this page passes: mobile gets the floating control,
 * desktop gets a brand button in the header row above the list, and the FAB stands down while the
 * empty state's own CTA is the screen's single brand fill. `canPost` is the API's `viewer.actions.post`
 * (10-14, the Escopo seam: the organization's voice for an organization community, the creator alone for
 * a member's, D-706) AND `status === 'active'` — never a role or an id comparison in the web tier.
 *
 * **10-14 (UI-D-709..UI-D-717).** Every control is decided by the community payload's `viewer` flags, so
 * the creator, another member, an admin on a member community and `support_tenant` each see exactly what
 * the API says they may do; a MEMBER community gains the header's "Criada por" byline; a blocked or
 * departed creator's community is the API's bare 404 and so this page's one not-found screen.
 *
 * **There is no public render path.** The route lives inside the `(app)` group, so `proxy.ts`
 * bounces a session-less visitor to `/entrar` before this file runs, and the page reads the session
 * and the host headers at request time — which is what keeps it OUT of the static route list
 * (`scripts/check-static-routes.sh`).
 *
 * `redirect()` and `notFound()` both throw (Next 16), so both sit OUTSIDE any try/catch.
 *
 * **08.2-09 — the locked variant (UI-D-373, D-354, D-355).** With `store` among the bootstrap's
 * modules, the store access read (`getCommunityAccess`) runs in the FIRST `Promise.all`, beside the
 * community summary; with the store off no store request is made (P81). When it says `locked` for
 * this viewer the page renders `LockedCommunity` and never calls the highlights loader (D-355); the
 * feed read is the same `loadFeed`, whose answer for a locked community is the sample and a number
 * (08.2-03). An archived community keeps today's page whatever its product links (P80). A failed
 * access read is `null`: the page renders today's unlocked chrome, and the feed API's gate still
 * answers only the sample — fewer hints, never more content (UI-D-384). `?exclusivo=1` (the landing
 * of a hidden post's link, UI-D-376) only adds one line on the locked variant and is ignored here
 * otherwise.
 *
 * **2026-10-09:** with Reels on (`reelsOverlayProps`), one tap on a video of the readable list opens
 * Reels over this page at that video, in THIS community's lane (`FeedSurface`'s `communityId`). The
 * locked variant's read-only sample never does.
 */
export default async function CommunityPage({
  params,
  searchParams,
}: {
  params: Promise<{ communityId: string }>;
  /** 2026-12-01: `aba` is the tab under the highlights (`lib/community-tabs.ts`); absent, the feed. */
  searchParams: Promise<{ exclusivo?: string | string[]; aba?: string | string[] }>;
}) {
  const hostTenant = await getHostTenant();
  if (hostTenant.mode === 'platform') redirect('/inicio');

  const [{ communityId }, query, bootstrap] = await Promise.all([
    params,
    searchParams,
    requireBootstrap(),
  ]);
  const storeOn = bootstrap.modules.some((module) => module.key === 'store');
  const [tc, tf, ts, te, locale, shareOrigin, result, adminIcon, access] = await Promise.all([
    getTranslations('communities'),
    getTranslations('feed'),
    // The highlight circles are the stories module's component with the stories module's copy —
    // the Destaques SECTION TITLE is the communities namespace's, because it names the section
    // rather than the things in it.
    getTranslations('stories'),
    getTranslations('app.error'),
    getLocale(),
    primaryHostOrigin(),
    loadCommunity(communityId),
    readAdminIconChoice(),
    storeOn ? getCommunityAccess(communityId) : Promise.resolve(null),
  ]);

  if (result.status === 'not-found') notFound();

  if (result.status === 'error') {
    return (
      <div className="mx-auto flex w-full max-w-[680px] flex-col gap-3 px-4 pt-4">
        <EmptyState
          variant="card"
          icon={CircleAlert}
          title={te('title')}
          body={te('body')}
          action={
            <a
              href={`/comunidades/${encodeURIComponent(communityId)}`}
              className="inline-flex h-11 items-center justify-center rounded-xl border border-border-secondary px-5 text-sm font-bold text-text transition-colors hover:bg-bg-hover"
            >
              {te('retry')}
            </a>
          }
        />
      </div>
    );
  }

  const community = result.community;
  const archived = community.status !== 'active';
  // 10-14 (UI-D-710, D-706): every control below is decided by the API's `viewer` flags and nothing
  // else — the host never compares a role or an id. `canEdit` is the SAME decision the write routes
  // make (T-05-03; the organization's `manage`, or the creator of a member community), so without it
  // there is no edit affordance at all, not a disabled one. Publish controls are ABSENT rather than
  // disabled, and absent on an archived community whatever the flags say (UI-D-37).
  const { viewer } = community;
  const canEdit = viewer.canEdit;

  // P80: an archived community keeps today's page; the store adds no variant to it. Staff never get
  // here: the API answers `locked: false` for them.
  if (!archived && access?.locked === true && access.communityId === community.id) {
    const lockedPage = await loadFeed({ communityId: community.id });
    const sample = (lockedPage?.items ?? []).slice(0, 1);
    // The sample's author's Instagram (2026-10-09), read beside the store's copy.
    const [tStore, sampleInstagrams] = await Promise.all([
      getTranslations(),
      loadAuthorInstagrams(sample),
    ]);
    const view = lockedPageView(
      access,
      lockedPage?.lockedCount ?? 0,
      { communityName: community.name, fromPost: query.exclusivo === '1' },
      tStore,
    );
    const nowLocked = Date.now();
    const { media: lockedMedia, ...lockedCard } = postCardLabels(tf);
    // UI-D-372 / UI-D-373: the member's tags, in the header's `statusPill` slot. Managers never see
    // this variant (staff read in full), so these are always the member's tags.
    const tags = (
      <span className="flex flex-wrap gap-1">
        <StatusPill tone="neutral" data-community-tag="exclusive">
          <Lock aria-hidden size={12} />
          {tc('tags.exclusive')}
        </StatusPill>
        {view.archivedTag ? (
          <StatusPill tone="neutral" data-community-tag="product-archived">
            {tc('tags.productArchived')}
          </StatusPill>
        ) : null}
      </span>
    );
    return (
      <LockedCommunity
        header={
          <CommunityHeader
            name={community.name}
            description={community.description}
            backHref="/comunidades"
            backLabel={tc('page.back')}
            coverAssetId={community.coverAssetId}
            coverVariantWidths={community.coverVariantWidths}
            coverAlt={tc('card.cover', { community: community.name })}
            statusPill={tags}
          />
        }
        view={view}
        choices={view.choices.map((choice) => ({
          href: choice.href,
          name: choice.name,
          priceLabel: choice.priceLabel,
          ariaLabel: choice.ariaLabel,
          thumb: choice.imageAssetId ? (
            <MediaImage
              assetId={choice.imageAssetId}
              widths={PURPOSE_WIDTHS.cover}
              alt=""
              sizes="40px"
              ratio=""
              className="h-full w-full"
            />
          ) : (
            <span
              className="block h-full w-full"
              style={{ backgroundImage: 'var(--brand-gradient)' }}
            />
          ),
        }))}
        posts={{
          // The feed view marks the sample read-only and drops its share url (`access: 'sample'`).
          items: sample.map((post) =>
            postCardView(
              post,
              nowLocked,
              tf,
              shareOrigin,
              bootstrap.tenant.timezone,
              postAdminLabel(post, tf),
              adminIcon,
              sampleInstagrams,
            ),
          ),
          captionTruncateAt: FEED_CAPTION_TRUNCATE_AT,
          locale,
          region: tc('region', { community: community.name }),
          labels: { ...lockedCard, media: lockedMedia },
        }}
        postsError={lockedPage === null}
        labels={{
          emptyTitle: tc('emptyPosts.title'),
          emptyBody: tc('emptyPosts.body'),
          errorTitle: te('title'),
          errorBody: te('body'),
          errorRetry: te('retry'),
        }}
        selfHref={`/comunidades/${encodeURIComponent(community.id)}`}
      />
    );
  }

  // The community is readable, so its posts are asked for SECOND rather than in the `Promise.all`
  // above: a miss must not pay for a page of posts nobody will see, and a cross-tenant probe must
  // not cost the API a second query either (the `/post/[postId]` rule).
  // D-109 / UI-D-63: a curator of an ACTIVE community gets the dashed admin circles — its empty
  // highlights as links and the trailing "Gerenciar" — so it reads the curator row. An archived
  // community keeps the member read and gets no manage circle (UI-D-64); its manage screen stays
  // reachable by direct link for take-downs (UI-D-80).
  const curates = !archived && viewer.canCurate;
  const [{ page, instagrams }, placed, reels] = await Promise.all([
    // 2026-10-09: with its authors' Instagram handles, looked up as soon as the page is in.
    loadFeed({ communityId: community.id }).then(withAuthorInstagrams),
    // HIGHLIGHT-04: this community's named highlights. A member's read (no `scope`) never carries an
    // empty highlight (D-102). `null` is "the tenant has no stories module" or "we could not read
    // it" — both render NOTHING, which is the same answer an empty row gives.
    loadHighlights(
      curates ? { communityId: community.id, scope: 'all' } : { communityId: community.id },
    ),
    // 2026-10-09: one tap on a video opens Reels over the list, in THIS community's lane.
    reelsOverlayProps(bootstrap),
  ]);
  const now = Date.now();
  const { media, ...card } = postCardLabels(tf);
  // 2026-12-01: the tabs' tiles are the profile grid's (12.6), named with the profile's own words.
  const tp = await getTranslations('profile');
  const tile: TileTranslator = (key, values) => tp(key as never, values as never);
  // 10-14 (carry-forward of 10-11): a post inside a MEMBER community leaves that community, not "Explorar"
  // (D-702: it was never in Início or Explorar), so the author's delete body and the moderator's removal
  // body name the community. The organization's community keeps the shipped wording.
  const postMenuLabelsFor = (kind: 'organization' | 'member') => ({
    ...postMenuLabels(tf),
    ...(kind === 'member'
      ? { deleteBodyMember: tf('deleteCommunity.body'), removeBody: tf('removeCommunity.body') }
      : {}),
  });

  /**
   * HIGHLIGHT-04 / UI-D-64: under "Destaques", the community's NAMED HIGHLIGHTS — the same row
   * Início draws, minus the tenant circle (D-104 is Início's alone). The pinned-story row this
   * replaced (D-68's "the Destaques circles ARE the pinned stories") is gone.
   *
   * **It is the SAME `StoriesStrip` the `/inicio` home slot renders** through the same
   * `StoriesSurface` client shell, with the same builders (`highlightCircleView`,
   * `highlightGroupView`): one circle per highlight in the API's `position, id` order, each OPENING
   * its own viewer group at its first story (D-107). A group's items are NOT carried by this render:
   * the viewer reads them lazily when the member reaches that circle, exactly as on Início. Every
   * highlight circle wears the neutral archive ring (UI-D-61). There is no tabbed layout (D-68).
   *
   * **The leading `+` is the D-80 door restated for this row (D-92, UI-D-53).** It is the strip's
   * `link` circle with the `own` disc — "Seu story" — pointed at `/stories/publicar?comunidade={id}`,
   * so the composer opens pre-filled with this community's first highlight (or its D-112 gate when it
   * has none) and the story lands in this row. It is drawn exactly like Início's (UI-D-28, as
   * amended on 2026-10-02): a centred `Plus` in the dashed "only you see this" ring (UI-D-63), never
   * the admin's photo. **Its gate is the API's `viewer.actions.story`** (10-14, the Escopo seam) AND an
   * active community — what the API requires for a publish that names a destination (T-05.2-32) — so
   * this door never opens onto a composer that cannot choose one. For the organization's admin it is
   * the unchanged rule; for a MEMBER community it is the creator only (D-706).
   *
   * **An ARCHIVED community shows its non-empty highlights read-only** (UI-D-64, the D-93 analogue):
   * no `+` at all — not a disabled one — while its circles still open.
   *
   * **A curator of an active community also gets UI-D-63's admin circles** (05.2-09): an EMPTY
   * highlight as a dashed link to `/comunidades/{id}/destaques?editar={highlightId}` (never a viewer
   * group) and the trailing "Gerenciar" circle to the manage screen — the ONE curation door (D-109).
   *
   * `null` means the row AND its `SectionTitle` are both absent with nothing in their place (UI E02
   * empty, UI-D-53) — never a reserved height. That is the case only with no highlight, no `+` and
   * no manage circle: a curator always sees "Gerenciar" (D-108), and a member sees nothing.
   */
  const highlightItems = placed?.items ?? [];
  const playable = openableHighlights(highlightItems);
  // The Escopo seam: the "+" circle is the community's STORY door, so it reads `viewer.actions.story`
  // (today equal to `canPublish`; the per-product action scope built after Phase 11 refines it in the
  // API). The FAB and the desktop button read `viewer.actions.post` below.
  const canPublishHere = !archived && viewer.actions.story;
  const highlights: ReactNode =
    highlightItems.length === 0 && !canPublishHere && !curates ? null : (
      <StoriesSurface
        circles={[
          // The D-80 door restated for this row (D-92, UI-D-53): the leading `+` link circle.
          ...(canPublishHere
            ? [
                {
                  kind: 'link' as const,
                  key: 'own',
                  href: `/stories/publicar?comunidade=${community.id}`,
                  label: ts('own.label'),
                  actionLabel: ts('own.actionCommunity', { community: community.name }),
                  ring: 'dashed' as const,
                  disc: { kind: 'own' as const },
                },
              ]
            : []),
          // One circle per highlight; the k-th PLAYABLE one opens group k — the circles and the
          // groups below are built from the same read in the same order, so they never disagree.
          // A curator's empty highlights are dashed links, and "Gerenciar" closes the row.
          ...highlightRowCircles(
            highlightItems,
            0,
            ts,
            curates
              ? {
                  manageHref: `/comunidades/${community.id}/destaques`,
                  manageActionLabel: ts('highlights.circle.actionCommunity', {
                    community: community.name,
                  }),
                }
              : undefined,
          ),
        ]}
        // With nothing playable (the `+` and the admin circles alone) there is nothing to open, so
        // there is no viewer at all — the home strip's rule.
        viewer={
          playable.length === 0
            ? undefined
            : {
                groups: playable.map(highlightGroupView),
                labels: storyViewerLabels(ts),
                onLike: likeStoryAction,
                onUnlike: unlikeStoryAction,
                comments: storyCommentsProps(
                  locale,
                  tf,
                  ts,
                  bootstrap,
                  await getTranslations('moderation'),
                ),
                // UI-D-66: "Destacar" for a curator of THIS community, the API's own per-community
                // answer (`viewer.canCurate`: the organization's manage half on an organization
                // community, the creator on a member one), never the tenant-wide permission (review
                // WR-06). The API stays the boundary.
                canCurate: viewer.canCurate,
                // The empty highlight sheet's "Criar destaque" opens THIS community's manage screen.
                originCommunityId: community.id,
                // 2026-10-20 (FRONT.pdf): share a story like a post, on the verified host.
                ...(shareOrigin === null
                  ? {}
                  : { share: { origin: shareOrigin, title: bootstrap.tenant.displayName } }),
              }
        }
        regionLabel={tc('page.highlights')}
        // 2026-10-20 (FRONT.pdf): the row's desktop arrows, the same as Início's.
        scrollLabels={{ previous: ts('scroll.previous'), next: ts('scroll.next') }}
      />
    );

  /**
   * UI-D-709: the header's "Criada por" line, for a MEMBER community only. The creator reads "Criada
   * por você" as plain text; everyone else reads "Criada por {name}" where the name is a link to
   * `/membros/{membershipId}` only where that profile opens (a member while `social` is on, or staff:
   * `canBrowseMemberDirectory`, the rule the directory itself uses) and plain text otherwise (UI-D-510,
   * UI-D-716). Never brand (UI-D-36). Only the display name, the avatar asset and the membership id
   * reach this page, never the user id (D-703); the name renders as React text (T-10-54).
   */
  const creator = community.kind === 'member' ? community.createdBy : null;
  const profileOpens = canBrowseMemberDirectory({
    role: bootstrap.membership.role,
    permissions: bootstrap.permissions,
  });
  const bylineNode = creator ? (
    <>
      <Avatar size="sm" alt="" src={avatarUrlFor(creator.avatarAssetId)} />
      <p
        data-community-byline-text
        className="min-w-0 truncate text-xs font-normal text-text-tertiary"
      >
        {viewer.isOwner ? (
          tc('byline.you')
        ) : (
          <>
            {tc('byline.label')}
            {profileOpens ? (
              <a
                href={`/membros/${creator.membershipId}`}
                aria-label={tc('byline.profile', { name: creator.displayName })}
                className="rounded font-bold text-text-secondary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
              >
                {creator.displayName}
              </a>
            ) : (
              <span className="font-bold text-text-secondary">{creator.displayName}</span>
            )}
          </>
        )}
      </p>
    </>
  ) : undefined;

  /**
   * 11-24 (D-733, AD-1, AD-8, UI-D-869): the header's "Mais opções da comunidade", from the viewer's `canReport`
   * and `canBlock` riders and nothing else (never a role, never `social`). The creator's riders are false, so
   * they get no control; staff get Denunciar and never Bloquear. It is drawn only on THIS page of an ACTIVE
   * community: the locked page above, an archived community and the not-found screen show no content to
   * report, so they get none (the locked branch builds its own header and never reaches this line).
   */
  const menuSafety = postMenuSafety(bootstrap);
  const menuBlock =
    viewer.canBlock === true && community.kind === 'member' && community.createdBy
      ? { membershipId: community.createdBy.membershipId, name: community.createdBy.displayName }
      : null;
  const menuNode =
    !archived && menuSafety !== undefined && (viewer.canReport === true || menuBlock !== null) ? (
      <CommunityMenu
        communityId={community.id}
        canReport={viewer.canReport === true}
        block={menuBlock}
        tenantName={bootstrap.tenant.displayName}
        safety={menuSafety}
      />
    ) : null;

  return (
    <div className="mx-auto flex w-full max-w-[680px] flex-col">
      <CommunityHeader
        name={community.name}
        description={community.description}
        backHref="/comunidades"
        backLabel={tc('page.back')}
        coverAssetId={community.coverAssetId}
        coverVariantWidths={community.coverVariantWidths}
        coverAlt={tc('card.cover', { community: community.name })}
        // COMM-01's edit entry, mirroring the back control on the other side of the cover. A LINK,
        // not a button: the form is a full-screen route (the `ComposeFab` rule). Its reactivate
        // control stays as the SECOND route back from archive (D-90); the first is the Reativar
        // island in the archived note below.
        // 11-24: the slot is a cluster, so the edit pencil and the menu sit side by side (pencil first).
        action={
          canEdit || menuNode ? (
            <>
              {canEdit ? (
                <a
                  href={`/comunidades/${community.id}/editar`}
                  aria-label={tc('form.editTitle')}
                  data-community-edit
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-sm transition-colors hover:bg-black/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black/40"
                >
                  <Pencil aria-hidden size={20} />
                </a>
              ) : null}
              {menuNode}
            </>
          ) : undefined
        }
        statusPill={
          archived ? <StatusPill tone="neutral">{tc('archived.pill')}</StatusPill> : undefined
        }
        // UI-D-709: only a member-created community has a byline; the organization's has none.
        byline={bylineNode}
        // D-90 / UI-D-52: a manager's archived note carries the one-tap Reativar island under the
        // unchanged text; a member's is exactly today's string, with no button.
        note={
          archived ? (
            canEdit ? (
              <>
                {tc('archived.note')}
                <ReactivateCommunity communityId={community.id} />
                <DeleteCommunityControl
                  communityId={community.id}
                  className="mt-2"
                  relation={communityRelation(community)}
                />
              </>
            ) : (
              tc('archived.note')
            )
          ) : undefined
        }
      />

      {highlights ? (
        <section aria-label={tc('page.highlights')} className="flex flex-col gap-2 pb-4">
          <SectionTitle className="px-4">{tc('page.highlights')}</SectionTitle>
          {highlights}
        </section>
      ) : null}

      {/* 2026-12-01 (the product owner: "coloca abaixo dos destaques ... exatamente como no perfil do
          instagram"): the five tabs under the highlights. Their row's own hairline replaces the
          prototype's line between the container's chrome and its content. The feed tab is the list
          below, unchanged; the grid tab starts from the SAME first read, with no second request. */}
      <CommunityTabs
        communityId={community.id}
        initialTab={parseCommunityTab(query.aba)}
        initialGrid={
          page === null
            ? null
            : {
                tiles: page.items
                  .filter((post) => inCommunityTab(post, 'grade'))
                  .map((post) => gridTileView(post, tile)),
                cursor: page.nextCursor,
              }
        }
        labels={{
          tablist: tc('tabs.label', { community: community.name }),
          tabs: {
            feed: tc('tabs.feed'),
            grade: tc('tabs.grade'),
            videos: tc('tabs.videos'),
            documentos: tc('tabs.documentos'),
            estaticos: tc('tabs.estaticos'),
          },
          loading: tc('tabs.loading'),
          loadedMore: tc('tabs.loadedMore'),
          empty: {
            grade: { title: tc('tabs.empty.grade.title'), body: tc('tabs.empty.grade.body') },
            videos: { title: tc('tabs.empty.videos.title'), body: tc('tabs.empty.videos.body') },
            documentos: {
              title: tc('tabs.empty.documentos.title'),
              body: tc('tabs.empty.documentos.body'),
            },
            estaticos: {
              title: tc('tabs.empty.estaticos.title'),
              body: tc('tabs.empty.estaticos.body'),
            },
          },
          older: {
            title: tc('tabs.older.title'),
            body: tc('tabs.older.body'),
            action: tc('tabs.older.action'),
          },
          errors: {
            first: tc('tabs.errors.first'),
            more: tc('tabs.errors.more'),
            retry: te('retry'),
          },
          documentBy: tc.raw('tabs.documentBy') as string,
          documentOpen: tc('tabs.documentOpen'),
          downloadError: tf('errors.generic'),
        }}
        tileLabels={{ processing: tp('grid.tile.processing'), failed: tp('grid.tile.failed') }}
        locale={locale}
        timeZone={bootstrap.tenant.timezone}
        feed={
          // No side gutter: the posts run edge to edge like Início's timeline (the REINE layout,
          // 2026-10-02), 12px of page ground under the row; the feed keeps its own empty and error
          // cards inset.
          <div className="pt-3 pb-6">
            <CommunityPosts
              initialItems={
                page === null
                  ? []
                  : page.items.map((post) =>
                      postCardView(
                        post,
                        now,
                        tf,
                        shareOrigin,
                        bootstrap.tenant.timezone,
                        postAdminLabel(post, tf),
                        adminIcon,
                        instagrams,
                      ),
                    )
              }
              initialCursor={page?.nextCursor ?? null}
              initialError={page === null}
              // UI-D-44 / UI-D-37 / UI-D-710: the API's `viewer.actions.post` (the Escopo seam) AND the
              // status. An archived community offers no compose entry at all — not a disabled one.
              canPost={!archived && viewer.actions.post}
              captionTruncateAt={FEED_CAPTION_TRUNCATE_AT}
              createHref={`/criar?comunidade=${community.id}`}
              locale={locale}
              onLoadMore={loadMoreCommunityPostsAction.bind(null, community.id)}
              onRefresh={refreshCommunityPostsAction.bind(null, community.id)}
              onLike={likePostAction}
              onUnlike={unlikePostAction}
              comments={{
                title: tf('comments.title'),
                ...feedCommentsProps(locale, tf, bootstrap, await getTranslations('moderation')),
              }}
              share={{
                title: bootstrap.tenant.displayName,
                copied: tf('share.copied'),
                error: tf('errors.generic'),
              }}
              menu={{
                labels: postMenuLabelsFor(community.kind),
                deletedLabel: tf('toasts.deleted'),
                removedLabel: tf('toasts.removed'),
                onDelete: deletePostAction,
                safety: postMenuSafety(bootstrap),
              }}
              reels={reels}
              communityId={community.id}
              labels={{
                ...card,
                // UI-D-46: the community page's landmark names the CONTAINER, never the tenant-wide
                // feed — `feed.region` is "Feed principal" and belongs to a different surface.
                region: tc('region', { community: community.name }),
                carousel: media.carousel,
                attachmentError: media.attachmentError,
                emptyTitle: tc('emptyPosts.title'),
                emptyBody: tc('emptyPosts.body'),
                // UI-D-710: the owner of a member community has their own sentence; the organization's
                // admin keeps today's.
                emptyBodyAuthor: viewer.isOwner
                  ? tc('emptyPosts.bodyOwner')
                  : tc('emptyPosts.body'),
                emptyCta: tc('page.compose'),
                errorTitle: te('title'),
                errorBody: te('body'),
                errorRetry: te('retry'),
                loadMoreError: tf('errors.loadMore'),
                loadMoreRetry: te('retry'),
                createCta: tc('page.compose'),
                createFab: tc('page.compose'),
                genericError: tf('errors.generic'),
              }}
            />
          </div>
        }
      />
    </div>
  );
}
