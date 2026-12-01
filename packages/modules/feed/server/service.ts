import type { AccessRefusal, PostAccess } from '@rede-social/contracts/access';
import type { ReportSubjectType } from '@rede-social/contracts/moderation';
import { deniedCommunityIds, LOCKED_COMMUNITY_IDS } from '@rede-social/core/db/community-gate';
import { SOCIAL_ENABLED, SOCIAL_VISIBLE_AUTHOR_IDS } from '@rede-social/core/db/social-gate';
import { type Tx, withTenantTx } from '@rede-social/core/db/tenant-tx';
import type { RequestContext } from '@rede-social/core/server/auth/context';
import { communityActionAllowed } from '@rede-social/core/server/communities/action-gate';
import { emit } from '@rede-social/core/server/events/bus';
import { ApiError } from '@rede-social/core/server/http/api-error';
import { enqueueInTx } from '@rede-social/core/server/jobs/boss';
import { moduleLogger } from '@rede-social/core/server/logging';
import {
  type MemberMediaPolicy,
  memberMediaPolicyFor,
} from '@rede-social/core/server/media/member-policy';
import { recordModerationAction } from '@rede-social/core/server/moderation/log';
import { moduleFlags } from '@rede-social/core/server/modules/flags-cache';
import { decodeCursor, encodeCursor } from '@rede-social/core/server/paging';
import { likeEscape } from '@rede-social/core/server/profiles/search';
import {
  memberCommunityPostLimiter,
  safetyLimiterKey,
} from '@rede-social/core/server/safety/limits';
import { sql } from 'drizzle-orm';
import type {
  CommentsQuery,
  CreateComment,
  CreatePost,
  FeedAuthorCount,
  FeedComment,
  FeedCommentPage,
  FeedCommentThread,
  FeedFollowRequiredDetails,
  FeedMemberIssue,
  FeedPage,
  FeedPinResult,
  FeedPost,
  FeedQuery,
  LikeResult,
  LinkPreview,
  LinkPreviewProvider,
  LinkPreviewStatus,
  PostCommunity,
  PostMediaItem,
  RepliesQuery,
  UpdatePost,
  VideoCommunities,
} from '../contracts/index';
import {
  COMMENT_THREAD_REPLIES_CAP,
  FEED_MAX_ATTACHMENTS,
  FEED_MAX_IMAGES,
  FEED_MAX_PAGE_SIZE,
  FEED_MAX_PINNED_POSTS,
  FEED_PIN_LIMIT_REACHED,
  FEED_UNFURL_QUEUE,
  FEED_VIDEO_COMMUNITIES_CAP,
  firstUrlIn,
  normaliseSearchTerm,
  searchTermIssue,
} from '../contracts/index';
import { feedPosts } from '../db/schema';
import { embedUrlFor } from './embed-url';
import { assertAllowedUrl, normaliseUrl, urlHash } from './unfurl/guard';

const log = moduleLogger('module-feed');

/**
 * The feed service (FEED-02, FEED-07, FEED-08) — a PURE TENANT-LANE area.
 *
 * Every function is `withTenantTx(ctx, …)`: the tenant is never a parameter and never a written
 * predicate. Layer 3 (`feed_posts_tenant_isolation`, `memberships_tenant_select`,
 * `member_profiles_tenant_select`) supplies it, which is what makes FEED-07's cross-tenant 404 fall
 * out of the same code path as an unknown id — there is nothing here that compares tenant ids, so no
 * later edit can turn that 404 into a 403 that confirms the row exists somewhere.
 */

/**
 * One hydrated row of the list projection. Snake_case: it comes straight off `tx.execute`, which
 * returns the driver's own row objects — NOT Drizzle's column-mapped ones — so the timestamps arrive
 * as text and are formatted by the statement itself (see `ISO_MICROSECONDS`).
 */
type FeedRow = {
  id: string;
  created_at: string;
  edited_at: string | null;
  caption: string;
  community_id: string | null;
  /** The `left join public.communities` half (05-03). Both null for a tenant-wide post. */
  community_name: string | null;
  community_slug: string | null;
  /**
   * 11.1-08 (D-886, UI-D-889): this post's community entry of the caller's buyer scope map
   * (`app.community_buyer_scope()`), a scalar InitPlan of the projection: no join and no statement. `null` for a post with no
   * community, for staff, and for a community with no product link or a member-created one. Only `toPost` reads it, through
   * `communityActionsOf`; it never reaches the wire. Optional so a hand-written row of a test still types.
   */
  buyer_scope?: unknown;
  like_count: number;
  comment_count: number;
  viewer_liked: boolean;
  author_user_id: string;
  /**
   * 09-03 (D-473): the stamped audience; `'followers'` is emitted on the wire (`audience`), and since
   * 10-05 (D-709) so is `'community'` (a post written inside a member community).
   */
  visibility: 'tenant' | 'followers' | 'community';
  membership_id: string;
  display_name: string;
  avatar_asset_id: string | null;
  /** 13-14 (D-616): the author's role on this tenant, for `canBlock` (a member only). Never sent as is. */
  author_role: string;
  media_kind: 'none' | 'gallery' | 'video';
  /** `json_agg` of the post's media rows, already ordered. `[]` when the post carries none. */
  media: PostMediaItem[];
  /** The `left join feed_link_previews` half — all null when the post carries no preview row. */
  link_preview_status: LinkPreviewStatus | null;
  link_preview_url: string | null;
  link_preview_title: string | null;
  link_preview_description: string | null;
  link_preview_site_name: string | null;
  link_preview_provider: LinkPreviewProvider | null;
  link_preview_image_asset_id: string | null;
  /**
   * 12.7 (D-913): selected ONLY by the author grid's first-page statement (`PIN_COLUMNS`). `toPost` reads it to emit
   * `pinned: true`; every other statement leaves it undefined, so no other read carries the key.
   */
  pinned?: boolean;
  /** 12.7: the pin moment as fixed-width ISO text, for ordering the pinned side only. It never reaches the wire. */
  pinned_moment?: string | null;
  /**
   * 12.7 (D-912, PIN-16): selected ONLY by `getPost`, as the write's own predicate (`pinnableAsAuthor`) for the post's
   * author; `toPost` emits `canPin: true` from it and never `false`. Every other statement leaves it undefined.
   */
  can_pin?: boolean;
};

/**
 * ISO-8601 in UTC with MICROSECOND precision, produced by Postgres rather than by JavaScript.
 *
 * This matters for correctness, not tidiness. The cursor's `n` is this exact string, and the page
 * predicate compares it back as `::timestamptz`. Round-tripping through a JS `Date` would truncate
 * `timestamptz`'s microseconds to milliseconds, moving the page boundary EARLIER than the row it
 * came from — which silently SKIPS any post written in the same millisecond but a later microsecond.
 * Keeping the full precision in text makes `(created_at, id)` a genuinely total order end to end.
 */
const ISO_MICROSECONDS = sql.raw(`'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'`);

/**
 * THE projection, written once and shared by the list and the detail read so the two can never
 * disagree about what a post looks like.
 *
 * The author's display name and avatar asset id come back in the SAME statement as the post (Pitfall
 * 3): a feed page costs ONE statement against the feed tables, never one plus N. The join carries NO
 * tenant condition — `memberships` and `member_profiles` are both RLS-scoped to this lane, so writing
 * one would be dead weight that a reader could mistake for the actual isolation.
 *
 * 04-03 closed 04-01's `viewerLiked` stub HERE rather than with a second query: the `feed_likes`
 * lookup is a LEFT JOIN in this same statement, bounded to one row by `feed_likes_post_uq`, so the
 * page still costs ONE statement and `feed-query-budget.test.ts` still passes at
 * `FEED_LIST_STATEMENT_BUDGET = 1`. Taking the viewer as a parameter is what keeps that true.
 *
 * 04-04 closed the `hasMedia` stub the SAME way: the media collection is a `left join lateral` that
 * aggregates `feed_post_media` joined to `media_assets` INSIDE this statement, not a second round
 * trip per post. Two consequences worth stating, because both are load-bearing:
 *   - the `join media_assets` runs in the tenant lane, so `media_assets_tenant_select`
 *     (`tenant_id = app.tenant_id() and deleted_at is null`) is what decides visibility. A
 *     soft-deleted asset simply drops out of the array — the card renders one slide fewer rather
 *     than a broken frame;
 *   - the payload carries an ASSET ID and a ladder, never a URL. `MediaImage` derives
 *     `/v1/media/{assetId}/{variant}` on the client, so a cached page can never outlive a signed
 *     Storage URL (R-05, T-04-23).
 */
const postProjection = (viewerUserId: string, extraColumns: ReturnType<typeof sql> = sql``) => sql`
    select p.id,${extraColumns}
           to_char(p.created_at at time zone 'utc', ${ISO_MICROSECONDS}) as created_at,
           to_char(p.edited_at at time zone 'utc', ${ISO_MICROSECONDS}) as edited_at,
           p.caption,
           p.community_id,
           c.name as community_name,
           c.slug as community_slug,
           -- 11.1-08 (UI-D-889): the viewer's buyer entry of THIS post's community. The scope call is an uncorrelated scalar
           -- subquery, so it plans as ONE InitPlan per statement (pinned by 242-buyer-permissions-plans.sql), never as a
           -- per-row SubPlan and never as a join: the page stays one statement. The map is read through \`->\` on the row's own
           -- community id; a post with no community reads null.
           (select app.community_buyer_scope()) -> p.community_id::text as buyer_scope,
           p.like_count,
           p.comment_count,
           (pl.id is not null) as viewer_liked,
           p.author_user_id,
           p.visibility,
           p.media_kind,
           pm.media,
           lp.status as link_preview_status,
           lp.url as link_preview_url,
           lp.title as link_preview_title,
           lp.description as link_preview_description,
           lp.site_name as link_preview_site_name,
           lp.provider as link_preview_provider,
           lp.image_asset_id as link_preview_image_asset_id,
           ms.id as membership_id,
           mp.display_name,
           mp.avatar_asset_id,
           ms.role as author_role
      from feed_posts p
      join memberships ms on ms.user_id = p.author_user_id
      join member_profiles mp on mp.membership_id = ms.id
      left join feed_likes pl on pl.post_id = p.id and pl.user_id = ${viewerUserId}::uuid
      -- MEDIA-04 rides the statement that already exists (Pitfall 3 / the query budget): a preview
      -- is ONE nullable foreign key, so this is a plain left join and the page still costs ONE
      -- statement. The join carries no tenant condition: feed_link_previews_tenant_isolation
      -- scopes it, exactly like every other table in this lane.
      left join feed_link_previews lp on lp.id = p.link_preview_id
      -- D-71's "em {Comunidade}" label rides the statement that already exists (Pitfall 3/11): the
      -- container is ONE nullable foreign key, so this is a plain left join and a feed page still
      -- costs ONE statement. Two things about it are deliberate:
      --   * the c.tenant_id = p.tenant_id condition is here even though communities_tenant_isolation
      --     already scopes this lane. It is the ONE join condition in this projection that carries a
      --     tenant predicate, because this is the one join whose failure mode is a FOREIGN TENANT'S
      --     NAME rendered inside a post card (T-05-14). Defence in depth, stated not implied;
      --   * the JOIN carries NO c.status and NO c.deleted_at condition. Archive is a write gate and a
      --     list gate, never a feed gate (05-RESEARCH Pattern 7): an archived community's posts stay
      --     in the feed, still labelled and still reachable, so the feed keeps exactly one ordering
      --     expression and no outstanding cursor is ever invalidated by an archive. A DELETED
      --     community's posts (09.3-06, D-555) are removed by the callers' WHERE predicate
      --     (c.deleted_at is null, in feedPage and getPost), NEVER by this ON: a filter in the ON
      --     would null c and leave the post in the feed as a community-less one. For a post with no
      --     community the joined row is all NULL, so the WHERE predicate is true for it.
      left join public.communities c
             on c.id = p.community_id and c.tenant_id = p.tenant_id
      left join lateral (
        select coalesce(
                 json_agg(
                   json_build_object(
                     'assetId', m.media_asset_id,
                     'kind', m.kind,
                     'position', m.position,
                     'status', a.status,
                     'width', a.width,
                     'height', a.height,
                     'mime', a.mime,
                     'bytes', a.bytes,
                     'filename', a.filename,
                     'variantWidths', a.variant_widths
                   )
                   -- Gallery/video first, attachments after, each in its own position order. A bare
                   -- "order by kind" would sort 'file' ahead of 'image' alphabetically and put the
                   -- PDFs above the photos.
                   order by (m.kind = 'file'), m.position
                 ),
                 '[]'::json
               ) as media
          from feed_post_media m
          join media_assets a on a.id = m.media_asset_id
         where m.post_id = p.id
      ) pm on true`;

/**
 * Row → published contract. Timestamps cross the wire as ISO strings, never as `Date` — and here
 * they already ARE ISO strings, formatted by the statement (`ISO_MICROSECONDS`).
 *
 * `viewerLiked` comes from the projection's `left join feed_likes` (04-03) — not from a second query
 * per post, and not from application state. `canManage` is "I wrote it" for now; Phase 8's MODER-01
 * widens it to the moderator case.
 */
/**
 * The preview, projected ONLY when it actually resolved (UI-D-11).
 *
 * A `'pending'` or `'failed'` row returns null here, so a post whose link was refused is
 * INDISTINGUISHABLE on the wire from a post that carried no link at all — which is UI-D-13's
 * silence expressed as an absence rather than as a field the client would have to be trusted to
 * ignore. `hostname` is derived here so the card never parses a URL; if the stored URL somehow will
 * not parse, the preview degrades to null rather than raising.
 */
function toLinkPreview(row: FeedRow): LinkPreview | null {
  if (row.link_preview_status !== 'resolved' || row.link_preview_url === null) return null;
  let hostname: string;
  try {
    hostname = new URL(row.link_preview_url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
  // 08-08: the inline player (UI-D-282) only for a provider preview whose URL yields a strict id.
  const embedUrl = embedUrlFor(row.link_preview_provider, row.link_preview_url);
  return {
    status: 'resolved',
    url: row.link_preview_url,
    title: row.link_preview_title,
    description: row.link_preview_description,
    siteName: row.link_preview_site_name,
    hostname,
    provider: row.link_preview_provider,
    imageAssetId: row.link_preview_image_asset_id,
    ...(embedUrl !== null ? { embedUrl } : {}),
  };
}

/**
 * 13-14 (D-616, UI-D-632): the two rider booleans every post and comment answer carries, computed on the server
 * exactly like `canManage` so the web never compares a role. `canReport`: the viewer did not write it.
 * `canBlock`: the viewer did not write it AND the author's role is `member` (AD-1: staff can be reported, never
 * blocked by a member).
 *
 * 11-15 (D-733, A-11-ROLE): the viewer's OWN role of record is the third input. `canBlock` is also false when the
 * viewer is not a `member`: staff accounts see Denunciar and never Bloquear {nome}. Read from the request context
 * by the caller (`viewerIsMember`, `ctx.role === 'member'`); a caller that forgets it reads false, so the control
 * is hidden, never shown. The SQL definer `app.member_block_create` is NOT narrowed by role: the rider and the
 * screen are the enforcement (the recorded residual of A-11-ROLE). OPTIONAL in the contract, so an API older than
 * the web simply omits them and the web reads them as false. They say nothing about whether anyone reported or
 * blocked anyone.
 */
const reportRiders = (
  authorUserId: string,
  authorRole: string | null,
  viewerUserId: string,
  viewerIsMember = false,
): { canReport: boolean; canBlock: boolean } => {
  const notOwn = authorUserId !== viewerUserId;
  return { canReport: notOwn, canBlock: notOwn && authorRole === 'member' && viewerIsMember };
};

/**
 * 11.1-08 (BPERM-16, UI-D-889): the viewer's OWN `like`, `comment` and `share` in the post's community, and ONLY when at
 * least one of them is withheld. TOTAL: the driver hands `jsonb` back parsed, but a string is accepted too; anything that is
 * not an object, or whose three members are not literal booleans, reads as NO entry. ABSENT means all three are true, so a
 * post with no community, in a member community, with no linked product, in a staff lane, or whose viewer holds all three
 * carries no key at all and is byte for byte what it was before. The five-name scope map (`post`, `story`, `openHighlight`
 * included) never leaves the service: only these three booleans do, and never a product, an entitlement or a flag name.
 */
function communityActionsOf(
  raw: unknown,
): { like: boolean; comment: boolean; share: boolean } | null {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const entry = value as Record<string, unknown>;
  const { like, comment, share } = entry;
  if (typeof like !== 'boolean' || typeof comment !== 'boolean' || typeof share !== 'boolean') {
    return null;
  }
  return like && comment && share ? null : { like, comment, share };
}

/** The optional `actions` key of the post's community label: present only when something is withheld. */
const communityActionsOfRow = (
  row: FeedRow,
): { actions?: { like: boolean; comment: boolean; share: boolean } } => {
  const actions = communityActionsOf(row.buyer_scope);
  return actions === null ? {} : { actions };
};

const toPost = (
  row: FeedRow,
  viewerUserId: string,
  canModerate = false,
  viewerIsMember = false,
): FeedPost => ({
  id: row.id,
  createdAt: row.created_at,
  editedAt: row.edited_at,
  caption: row.caption,
  author: {
    membershipId: row.membership_id,
    displayName: row.display_name,
    avatarAssetId: row.avatar_asset_id,
  },
  likeCount: row.like_count,
  commentCount: row.comment_count,
  viewerLiked: row.viewer_liked,
  communityId: row.community_id,
  // D-71. Both halves of the pair are checked rather than just the id: a `community_id` whose join
  // found nothing (a row the lane cannot see) must read as "tenant-wide" rather than as a community
  // with an empty name — the label is either complete or absent, never a blank link.
  community:
    row.community_id !== null && row.community_name !== null && row.community_slug !== null
      ? {
          id: row.community_id,
          name: row.community_name,
          slug: row.community_slug,
          ...communityActionsOfRow(row),
        }
      : null,
  canManage: row.author_user_id === viewerUserId,
  ...reportRiders(row.author_user_id, row.author_role, viewerUserId, viewerIsMember),
  mediaKind: row.media_kind,
  // 12.7 (D-913, PIN-15): emitted ONLY on the pinned items of page 1 of the author grid (the one statement that selects
  // `PIN_COLUMNS`), as the literal `true`, never `false` and never the timestamp. Every other read leaves it absent.
  ...(row.pinned === true ? { pinned: true as const } : {}),
  // 12.7 (D-912, PIN-16): `canPin` is selected by `getPost` alone, as the write's own predicate, and only ever for the
  // post's author; emitted as the literal `true`, never `false`. It is not `canManage` and not derived from a role.
  ...(row.can_pin === true ? { canPin: true as const } : {}),
  // `coalesce(..., '[]'::json)` inside the lateral means the array is always present; the `?? []`
  // guards only the `left join` miss (a post row with no lateral match cannot happen, but a future
  // projection that drops the join would otherwise crash the map rather than render no media).
  media: row.media ?? [],
  linkPreview: toLinkPreview(row),
  // 09-03 (D-471): emitted ONLY for a member post, so an older web never meets a new key while
  // `social` is off for every tenant. Absent means the organization's voice.
  // 10-05 (D-709): the third value, `'community'`, rides the same optional key.
  ...(row.visibility === 'followers' || row.visibility === 'community'
    ? { audience: row.visibility }
    : {}),
  // 09-07 (D-475): emitted ONLY as 'moderation' (never null), only to a holder of `moderation.manage`
  // looking at a member post somebody else wrote. `canManage` stays author-only. The viewer's
  // `canModerate` is read by the ROUTE before the transaction; the statement of `softDeletePost`
  // is what actually decides, this key only tells the web whether to offer the control.
  // 10 review WR-01: a post written inside a member community (`'community'`) is a member post too,
  // and `softDeletePostInTx` admits it for the same holder, so the key rides it as well.
  ...(canModerate &&
  (row.visibility === 'followers' || row.visibility === 'community') &&
  row.author_user_id !== viewerUserId
    ? { removal: 'moderation' as const }
    : {}),
});

/**
 * REELS-03 (05.3): "this post is a READY video" — the ONE fragment Reels' list and its lanes read
 * (plan 05.3-02's `video-communities` read shares it, so a lane can never open empty: Pitfall 7).
 *
 * `'video'` and `'ready'` are LITERALS, never bound parameters, on purpose: a bound parameter cannot
 * prove a partial index's predicate, so `media_kind = $1` could never select
 * `feed_posts_tenant_video_created_idx` (`where media_kind = 'video'`) — the communities list's own
 * lesson. The `exists` runs inside the tenant lane: RLS on `feed_post_media` and on `media_assets`
 * (`media_assets_tenant_select`: own tenant, `deleted_at is null`) keeps the probe in the lane and
 * hides a soft-deleted asset, so a deleted video drops its post out of Reels. The probe is served by
 * `feed_post_media_video_uq` (`on (post_id) where kind = 'video'`), and the page stays ONE statement.
 */
const READY_VIDEO_POST = sql`
         and p.media_kind = 'video'
         and exists (
           select 1
             from feed_post_media vm
             join media_assets va on va.id = vm.media_asset_id
            where vm.post_id = p.id
              and vm.kind = 'video'
              and va.status = 'ready')`;

/**
 * 12.6 (D-907): "this post is not a video, or its video is READY" — the author grid's rule for every viewer who is
 * not the author. It is the negation-friendly twin of `READY_VIDEO_POST` (same `exists`, same literals `'video'` and
 * `'ready'`, never bound parameters, so the probe keeps `feed_post_media_video_uq` and RLS on `media_assets` hides a
 * soft-deleted asset): a post whose video is pending, processing, failed, rejected or deleted is absent from every
 * other person's grid, while the post page still serves it so a tap never lands on a 404.
 */
const READY_OR_NOT_VIDEO = sql`
         and (p.media_kind <> 'video' or exists (
           select 1
             from feed_post_media vm
             join media_assets va on va.id = vm.media_asset_id
            where vm.post_id = p.id
              and vm.kind = 'video'
              and va.status = 'ready'))`;

/** The `media` filter's predicate: the ready-video fragment for `media=video`, else nothing. */
function mediaPredicate(query: FeedQuery): ReturnType<typeof sql> {
  return query.media === 'video' ? READY_VIDEO_POST : sql``;
}

/**
 * 10-06 (D-708, A12): "this community may be shown to THIS viewer", the feed's form of the rule the communities
 * module states for its own list and detail (a module may not import another, MOD-02, so the two are written
 * side by side). An ORGANIZATION community always passes. A MEMBER community passes only while its creator is a
 * LIVE member (a blocked or departed creator hides the whole community for everybody, the moderator included;
 * `communities_member_hidden_gate` is the backstop) and while the VIEWER has not blocked that creator
 * (`app.is_blocked_by_viewer`, the predicate `NOT_BLOCKED_AUTHOR` and `getPost` use). A miss is the bare 404 on
 * the community's feed (D-23), and a community that fails it names no Reels lane. Reads the alias `c`.
 */
const MEMBER_COMMUNITY_VISIBLE = sql`
         and (
           c.kind = 'organization'
           or (
             exists (
               select 1
                 from public.memberships lm
                where lm.tenant_id = c.tenant_id
                  and lm.user_id = c.created_by_user_id
                  and lm.status = 'active'
                  and lm.blocked_at is null
                  and lm.deleted_at is null)
             and not app.is_blocked_by_viewer(c.created_by_user_id)
           )
         )`;

/**
 * 08.2 (STORE-16, decision 11, RESEARCH Pitfall 3) — "this post is NOT in a community locked for the
 * caller". RLS (`feed_posts_community_gate`) deliberately ADMITS a locked community's newest post (the
 * sample shown on its own page), so a feed read that relies on RLS alone would put that sample in
 * Início and in Reels. Every merged read appends this predicate itself.
 *
 * `LOCKED_COMMUNITY_IDS` is the kernel seam wrapped as `coalesce((select …), '{}'::uuid[])`: an
 * InitPlan evaluated ONCE per statement (pgTAP 180 pins `InitPlan` in the plan), and '{}' for staff
 * and while the store is off, so the predicate is then true for every row.
 */
/**
 * 13-14 (D-616, NATIVE-33, UI-D-636): "the author is not someone the VIEWER blocked". A VIEWER predicate and
 * nothing more: `app.is_blocked_by_viewer` is true only for the blocker looking at the blocked member (the select
 * policy of `member_blocks` shows a lane its own rows only), so every other viewer's page is byte-identical, the
 * blocked member sees nothing different, and no placeholder or recomputed counter says that something is hidden
 * (AD-2, AD-3). It sits beside `deleted_at is null` in every read that returns a member's content and adds no join.
 * Staff are never blockable by a member (SQL `BL001`), so an official post is never hidden by it.
 */
const NOT_BLOCKED_AUTHOR = sql`and not app.is_blocked_by_viewer(p.author_user_id)`;

/**
 * 12.7 (Pitfall 5): the three BASE conditions every feed page carries (a live post, a live community or none, the
 * author not blocked by the viewer), written ONCE and used by `feedPage` and by `authorGridFirstPage`, so the
 * cursor pages and the first page can never disagree about what is listable. `countAuthorPosts` keeps its own copy
 * on purpose (its docblock names the 'count equals tiles walked' tests as the guard).
 */
const PAGE_BASE = sql`p.deleted_at is null and c.deleted_at is null
         ${NOT_BLOCKED_AUTHOR}`;

const NOT_LOCKED = sql`and (p.community_id is null or p.community_id <> all (${LOCKED_COMMUNITY_IDS}))`;

/**
 * 09-03 (SOCIAL-06, D-483, D-484; RESEARCH Pattern 2) — "the caller may read this post's AUDIENCE":
 * the SERVICE form of the restrictive policy `feed_posts_social_gate` (`packages/modules/feed/db/
 * schema.ts`). The two are written side by side so a reviewer sees them agree; the policy is the
 * backstop, this fragment is the precise rule and is what narrows the page.
 *
 *   an organization post (`visibility = 'tenant'`) passes for everyone; a member post passes only
 *   while `social` is on, only when its author is a LIVE member (`ms` is the projection's join to the
 *   author's membership, so liveness costs nothing: D-484), and only for the author themself, a
 *   follower (both inside `SOCIAL_VISIBLE_AUTHOR_IDS`) or the moderator (`canModerate`).
 *
 * `canModerate` is a boolean the ROUTE computes from `permissionsForRequest` before the service
 * opens its transaction (the comment-removal rule, T-08-08); it is `true` only for the Explorar
 * scope, NEVER for Início or Reels' member lane (D-480). It is rendered as a literal `true` or
 * `false`, never a bound parameter, so the statement keeps one shape per caller kind.
 *
 * The literal `p.visibility = 'tenant'` comparisons stay literals so a partial index can prove them.
 * Membership-status vocabulary: the same folding as the rest of the kernel (`status = 'blocked'` or
 * `blocked_at is not null` is blocked; removed is `deleted_at`).
 */
function memberPostVisible(canModerate: boolean, includeCommunity = false): ReturnType<typeof sql> {
  // 09-04 (T-09-11, measured): the liveness test on `ms` is written ONLY on the moderator branch. For
  // everyone else it is already inside `SOCIAL_VISIBLE_AUTHOR_IDS` (the seam holds the caller and the
  // LIVE followees only: blocked and removed authors are not in it), so repeating it here changed no
  // answer but made the predicate reference TWO tables. A disjunction over two tables cannot be pushed
  // below the join to `memberships`; it becomes a join filter the planner estimates at a fraction of
  // the video rows, and on a mixed-audience volume fixture that flipped Reels' 'Todos' from the
  // partial video index to a sequential scan (`130-reels.sql`). Over `p` alone it is a plain filter.
  //
  // 10-05 (D-709, RESEARCH Pitfall 1): the member clause names the `'followers'` audience on its own. A
  // `'community'` post (written inside a member community) has an author the viewer may follow, and
  // without that literal Reels 'Todos' (`memberPostVisible(false)`) would list a followed creator's
  // community video outside its community page. Only the single-post reads (`getPost`,
  // `assertPostInteractive`, `includeCommunity = true`) add `p.visibility = 'community'` back: a community
  // post is readable and interactive for the whole tenant (D-701), with `social` on or off (D-718), and
  // RLS (`feed_posts_social_gate`, plan 10-03) states the same rule.
  const community = includeCommunity ? sql` or p.visibility = 'community'` : sql``;
  if (canModerate) {
    return sql`(p.visibility = 'tenant'${community}
        or (${SOCIAL_ENABLED}
            and ms.status = 'active' and ms.blocked_at is null and ms.deleted_at is null))`;
  }
  return sql`(p.visibility = 'tenant'${community}
        or (p.visibility = 'followers' and ${SOCIAL_ENABLED}
            and p.author_user_id = any (${SOCIAL_VISIBLE_AUTHOR_IDS})))`;
}

/** The `details.access` values of a 403 on locked content (`@rede-social/contracts/access`). */
const COMMUNITY_LOCKED: AccessRefusal = 'community_locked';
/** 09-05 (D-469): a member's followers-only post, asked by a member who does not follow its author. */
const FOLLOW_REQUIRED = 'follow_required' satisfies AccessRefusal;
/** The marker of a post served as a locked community's free sample. */
const SAMPLE: PostAccess = 'sample';

/**
 * ONE keyset page, given the ONE predicate that distinguishes the three feeds (05-03).
 *
 * Everything below the predicate — the projection, the cursor comparison, the ordering expression,
 * the over-fetch and the `encodeCursor` — is written once HERE, so the merged feed, the module-off
 * fallback and a community's own page cannot drift apart on any of them. That is the whole content
 * of D-73's "one query, one ordering expression": the difference between the three is a `where`
 * fragment, never a second query path and never a second route. 05.3's `media=video` narrowing
 * (`READY_VIDEO_POST`) is appended to that same fragment by both callers, so Reels is Início's own
 * predicate plus a video narrowing and nothing else.
 */
async function feedPage(
  ctx: RequestContext,
  query: FeedQuery,
  predicate: ReturnType<typeof sql>,
  options: { sampleOnly?: boolean; canModerate?: boolean; idsFirst?: boolean } = {},
): Promise<FeedPage> {
  // 08.2 (D-354, D-356, RESEARCH Pitfall 4): a community LOCKED for the caller reads exactly ONE row,
  // with NO over-fetch. RLS admits only its newest post, so a `limit 2` would walk every other post of
  // the community looking for a second row that can never pass; `limit 1` stops at the first.
  const sampleOnly = options.sampleOnly === true;
  const limit = sampleOnly ? 1 : query.limit;
  const after = decodeCursor(query.cursor);
  const afterAt = after?.n ?? null;
  const afterId = after?.id ?? null;

  const keyset = sql`and (
           ${afterAt}::timestamptz is null
           or (p.created_at, p.id) < (${afterAt}::timestamptz, ${afterId}::uuid)
         )`;

  const rows = options.idsFirst
    ? await withTenantTx(ctx, async (tx) => {
        // 12.8 (D-930, research Assumption A6): the bound for a dense term. A statement that matches no feed table, so
        // the statement budget of the page is untouched; the setting dies with the transaction (`set local`).
        await tx.execute(sql`set local statement_timeout = '5s'`);
        // 12.8 (D-932, research Pattern 2): IDS FIRST. The filtered, ordered, limited id set is materialised before the
        // projection (the likes, the link preview and the media aggregate) is paid for, so a common term costs the
        // projection of `limit + 1` rows and never of every match. The CTE carries EXACTLY the row-filtering joins of the
        // projection (memberships `ms`, member_profiles `mp`, communities `c`), so its id set equals the flat statement's
        // and the moderator branch of `memberPostVisible` finds its `ms` alias. The outer `order by` repeats the inner
        // one so the rows come back in the CTE's order. ONE statement against the feed tables, whatever the page.
        return tx.execute<FeedRow>(sql`
          with page as materialized (
            select p.id, p.created_at
              from feed_posts p
              join memberships ms on ms.user_id = p.author_user_id
              join member_profiles mp on mp.membership_id = ms.id
              left join public.communities c
                     on c.id = p.community_id and c.tenant_id = p.tenant_id
             where ${PAGE_BASE}
               ${predicate}
               ${keyset}
             order by p.created_at desc, p.id desc
             limit ${limit + 1}
          )
          ${postProjection(ctx.userId)}
          join page on page.id = p.id
         order by p.created_at desc, p.id desc`);
      })
    : await withTenantTx(ctx, (tx) =>
        tx.execute<FeedRow>(sql`
      ${postProjection(ctx.userId)}
       where ${PAGE_BASE}
         ${predicate}
         ${keyset}
       order by p.created_at desc, p.id desc
       limit ${sampleOnly ? limit : limit + 1}`),
      );

  // Over-fetch by one: `nextCursor` is non-null EXACTLY when another row exists, so the sentinel
  // never fires a "load more" that comes back empty.
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor =
    rows.length > limit && last ? encodeCursor({ n: last.created_at, id: last.id }) : null;

  // 09-07 (D-475): only the Explorar scope and a community's own page pass `canModerate`, so
  // `removal` never rides Início or Reels. 10 review WR-01: the community page does, because a
  // moderator may remove one post inside a member community.
  const canModerate = options.canModerate === true;
  return {
    items: page.map((row) => toPost(row, ctx.userId, canModerate, ctx.role === 'member')),
    nextCursor,
  };
}

/**
 * `GET /v1/feed?limit=&cursor=` (FEED-02, D-73, D-74) — one keyset page of the tenant's MAIN feed:
 * tenant-wide posts and community posts interleaved, strictly chronological, newest first.
 *
 * **D-73: the merged predicate is an ABSENCE.** Because COMM-02 makes every member of the tenant a
 * viewer of every community, "which communities may this member see" has no answer to compute — the
 * V1 merged feed is simply the feed with no filter on `community_id` at all. There is no per-source
 * cap, no ranking and no interleaving rule: `created_at desc, id desc` is the whole ordering, so a
 * community post and a tenant-wide post written a second apart sit a second apart on screen.
 *
 * **D-74: the module flag is the SINGLE switch.** With `communities` disabled for this tenant the
 * predicate reverts to Phase 4's `community_id is null` — the rows are untouched, the community
 * posts simply stop being listed, and re-enabling restores them with no migration and no backfill.
 * Nothing else in this file branches on the flag, and there is deliberately no second route: a
 * tenant that turns the module off must get the OLD feed, not a different one.
 *
 * Reading the flag costs nothing measurable: `requireModule('feed')` has already populated
 * `moduleFlags` for this tenant on this very request, so this is a cache hit, and the cache's own
 * read is against `tenant_modules` — a table outside the feed query budget's regex either way.
 *
 * **Which index serves which predicate is a MEASURED fact, not an assumption** (05-RESEARCH
 * §Pattern 3, and the schema docblock repeats the table): enabled → `feed_posts_tenant_created_all_idx`,
 * disabled → the partial `feed_posts_tenant_created_idx`. `090-feed.sql` pins BOTH plans on a volume
 * fixture, so losing either one is a red pgTAP run rather than a silent sequential scan.
 *
 * **Three audiences, ONE projection and ONE ordering expression `(created_at desc, id desc)`**
 * (09-04, D-471, D-480). They differ only by a `where` fragment, never by a second query path:
 *
 *   | audience             | predicate                                          | index                                          | who sees what |
 *   |----------------------|----------------------------------------------------|------------------------------------------------|---------------|
 *   | Início               | `p.visibility = 'tenant'` (+ the community rule)   | `feed_posts_tenant_org_created_idx` (communities on), `feed_posts_tenant_org_nocommunity_created_idx` (off) | the organization's voice only, for everyone |
 *   | Reels 'Todos'        | `memberPostVisible(false)` + the ready-video rule  | `feed_posts_tenant_video_created_idx`          | organization videos, plus the viewer's followees' and own; never the moderator's view of others |
 *   | Explorar             | `p.visibility = 'followers' and p.community_id is null` + `memberPostVisible(canModerate)` | `feed_posts_tenant_followers_created_idx` | the viewer's followees' and own member posts; every live member post for a holder of `moderation.manage` |
 *
 * Ordering is TOTAL: two posts written in the same microsecond occupy two stable adjacent slots that
 * a page boundary can neither duplicate nor skip, even while somebody else is publishing. The
 * cursor's `n` is the row's own `created_at`, read back from the projection rather than re-derived
 * in JavaScript, so it can never disagree with the index.
 *
 * `decodeCursor` is TOTAL (see its docblock): a tampered, truncated or stale envelope degrades to
 * page 1 instead of raising, and nothing from the string reaches SQL before `cursorSchema` accepted
 * it (T-03-52). The tenant predicate is RLS, never the cursor.
 */
export async function listFeed(
  ctx: RequestContext,
  query: FeedQuery,
  opts: { canModerate: boolean } = { canModerate: false },
): Promise<FeedPage> {
  // 09-03 (EXPL-02, D-471): `scope=explorar` is the member-post audience: the posts of the people the
  // viewer follows plus the viewer's own (and, for the moderator, every member's), newest first, on
  // the SAME projection, ordering expression and cursor envelope. A member post has no community, so
  // neither the merged-feed rule nor the community lock applies; the explicit literals prove the
  // audience, and `memberPostVisible` is the precise rule (RLS alone admits more than one audience).
  // Off is the bare module answer: the route has already asked, this is the defence in depth.
  if (query.scope === 'explorar') {
    if (!(await moduleFlags.isEnabled(ctx, 'social'))) throw new ApiError(404, 'MODULE_DISABLED');
    const page = await feedPage(
      ctx,
      query,
      sql`and p.visibility = 'followers' and p.community_id is null and ${memberPostVisible(opts.canModerate)}`,
      { canModerate: opts.canModerate },
    );
    // 09-04 (UI-D-494, planning decision 3): the empty states are decided HERE, not by the web. Only an
    // empty FIRST page of a non-moderator asks, in a second statement that reads the kernel seam and
    // NO feed table (so the statement budget of 1 is untouched): "does the caller follow anyone live?"
    // is `cardinality(app.social_visible_author_ids()) > 1` (the set holds the caller plus the LIVE
    // followees). A tampered cursor degrades to page 1 (`decodeCursor` is total), so it counts as a
    // first page here too.
    if (page.items.length === 0 && !opts.canModerate && decodeCursor(query.cursor) === null) {
      const [row] = await withTenantTx(ctx, (tx) =>
        tx.execute<{ follows: boolean }>(
          sql`select cardinality(${SOCIAL_VISIBLE_AUTHOR_IDS}) > 1 as follows`,
        ),
      );
      page.followsAnyone = row?.follows === true;
    }
    log.info(
      {
        event: 'feed.list',
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        requestId: ctx.requestId,
        limit: query.limit,
        returned: page.items.length,
        hasNext: page.nextCursor !== null,
        scope: 'explorar',
        canModerate: opts.canModerate,
      },
      'feed listed',
    );
    return page;
  }

  const communitiesEnabled = await moduleFlags.isEnabled(ctx, 'communities');
  const page = await feedPage(
    ctx,
    query,
    // D-73 enabled: no COMMUNITY filter, only 08.2's `NOT_LOCKED` (a community locked for the caller
    // contributes nothing, its sample included: Pitfall 3). D-74 disabled: the Phase 4 predicate,
    // unchanged, and the store gate adds nothing (the two are ALTERNATIVES, never both missing, P75).
    // Then REELS-03's ready-video narrowing when `media=video` (Reels' 'Todos').
    //
    // 09-03 (SOCIAL-04, RESEARCH Pitfall 3): `p.visibility = 'tenant'` is the audience of Início. RLS
    // ADMITS the posts of followed members to a follower, so without this explicit literal they would
    // appear in Início.
    //
    // 09-04 (EXPL-06, D-480): Reels' 'Todos' is the one place a member's video joins the mix, so the
    // video path swaps that literal for the shared member fragment with `canModerate = false`: the
    // organization's videos plus the videos of the viewer's LIVE followees and the viewer's own,
    // newest first on the same `(created_at, id)` cursor. The viewer is never treated as the moderator
    // here, so a holder of `moderation.manage` sees member videos in Explorar and NOT in Reels, and no
    // lane or route is added (D-480). The fragment is served by `feed_posts_tenant_video_created_idx`
    // (measured in 09-03-SPIKE.md: no sibling index is needed).
    sql`${communitiesEnabled ? NOT_LOCKED : sql`and p.community_id is null`} and ${
      query.media === 'video' ? memberPostVisible(false) : sql`p.visibility = 'tenant'`
    } ${mediaPredicate(query)}`,
  );

  // T-04-05: the SHAPE of the read — counts, ids and flags. A caption is member content and never
  // reaches a log line, an error `details` payload or an OpenAPI example.
  log.info(
    {
      event: 'feed.list',
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId: ctx.requestId,
      limit: query.limit,
      returned: page.items.length,
      hasNext: page.nextCursor !== null,
      communitiesEnabled,
      media: query.media ?? null,
    },
    'feed listed',
  );

  return page;
}

/**
 * `GET /v1/feed?communityId=…` (COMM-03) — one community's own posts, same projection, same cursor
 * envelope, same ordering expression as the merged feed.
 *
 * It is exposed as a PARAMETER of the existing feed route rather than as a sibling path
 * (`/v1/feed/communities/{id}`) for one reason that outlives the choice: the cursor. Both pages are
 * built by `feedPage` from the identical `(created_at, id)` tuple, so a cursor is meaningful in
 * either — and the day the community page gains a filter the main feed also wants, there is one
 * `FeedQuery` to add it to instead of two that have to be kept in step. The equality predicate here
 * is the query `feed_posts_tenant_community_created_idx` was built for in Phase 4.
 *
 * **The community is resolved FIRST, inside the tenant lane, and a miss is a BARE 404** — unknown
 * id, another tenant's id, soft-deleted: one answer for all three, with no `details` (D-23,
 * T-05-02). There is nothing here that compares tenant ids, so no later edit can turn that 404 into
 * a 403 that confirms the row exists somewhere.
 *
 * An ARCHIVED community still lists its posts (05-RESEARCH §Pattern 7): archiving gates the WRITES
 * and removes the container from the tab, it does not retract what members already read.
 *
 * With the `communities` module disabled the route answers the same bare 404 — not because the id is
 * wrong, but because a tenant without the module has no communities to name (D-74, ROLE-06's "never
 * tell 'you may not' from 'there is nothing here'").
 */
export async function listCommunityFeed(
  ctx: RequestContext,
  communityId: string,
  query: FeedQuery,
  opts: { canModerate: boolean } = { canModerate: false },
): Promise<FeedPage> {
  if (!(await moduleFlags.isEnabled(ctx, 'communities'))) throw new ApiError(404, 'NOT_FOUND');

  // 09-04 (D-480): a community lane never lists a `'followers'` member post: that audience has no
  // community (`feed_posts_visibility_shape_chk`), so the equality below can never match one. 10-05
  // (D-709): a post written inside a member community carries the audience `'community'` WITH the
  // community's id, so it IS matched here, and the shape check guarantees the only audiences a community
  // id can carry are `'tenant'` and `'community'`: the equality needs no visibility term, which also
  // keeps the plan `feed_posts_tenant_community_created_idx` serves unchanged.
  const visible = await withTenantTx(ctx, async (tx) => {
    // 08.2 (STORE-11): `locked` asks the kernel gate seam whether this community is locked for the
    // caller (a store product links it and the caller holds none). '{}' for staff and while the store
    // is off, so `locked` is false for them.
    const rows = await tx.execute<{ id: string; locked: boolean; post_count: number }>(sql`
      select c.id, (c.id = any (${LOCKED_COMMUNITY_IDS})) as locked, c.post_count
        from public.communities c
       where c.id = ${communityId}::uuid
         and c.tenant_id = ${ctx.tenantId}::uuid
         and c.deleted_at is null
         ${MEMBER_COMMUNITY_VISIBLE}
       limit 1`);
    return rows[0];
  });
  if (!visible) throw new ApiError(404, 'NOT_FOUND');

  // 08.2 (D-354, D-356): a locked community shows a member only its newest post, and nothing in a
  // Reels lane (`media=video`): the sample is a teaser on the community page, never a playable reel.
  if (visible.locked && query.media === 'video') return { items: [], nextCursor: null };

  // Then REELS-03's ready-video narrowing when `media=video` (one Reels lane).
  const page = await feedPage(
    ctx,
    query,
    sql`and p.community_id = ${communityId}::uuid ${mediaPredicate(query)}`,
    { sampleOnly: visible.locked, canModerate: opts.canModerate },
  );

  // 08.2 (D-354, STORE-13): the one item a locked community shows is its SAMPLE, marked as such, and
  // the rest is a NUMBER: `post_count` (the trigger-owned live-post counter) minus the sample, never
  // an estimate (P52). No hidden post's id or content travels with it (P51). A locked community with
  // no live post answers the plain empty page, with no `lockedCount` key (P50).
  if (visible.locked && page.items.length > 0) {
    page.items = page.items.map((item) => ({ ...item, access: SAMPLE }));
    page.lockedCount = Math.max(visible.post_count - 1, 0);
  }

  // The SHAPE of the read. A community NAME is member-facing content and never reaches a log line
  // (T-05-06) — the id does, exactly as the post id does.
  log.info(
    {
      event: 'feed.community.list',
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId: ctx.requestId,
      communityId,
      limit: query.limit,
      returned: page.items.length,
      hasNext: page.nextCursor !== null,
      media: query.media ?? null,
      locked: visible.locked,
    },
    'community feed listed',
  );

  return page;
}

/**
 * 12.6 (D-897, D-900, D-902; RESEARCH Pattern 1): who the author grid of `GET /v1/feed?authorId=` is for,
 * decided from ONE statement over `memberships` and the kernel's follow seam, BEFORE any feed table is read.
 * A refusal therefore costs ZERO statements against the feed tables, and a stranger gets the same answer for an
 * author with posts and an author without (PR-2).
 *
 * The decision table, in this order and nothing else:
 *
 *   1. no live row for the id in the tenant lane (unknown, another tenant's, blocked, invited, removed) -> bare 404
 *   2. the target is not a `member` and is not the caller's own membership (the admin's and the support team's
 *      profile stay closed to members, D-467, D-897) -> the same bare 404
 *   3. a `member` target (the caller's own included) while the `social` module is off -> 404 `MODULE_DISABLED` (D-900)
 *   4. not self, and the caller holds neither `social.participate` nor `moderation.manage` (a real support user,
 *      who cannot follow) -> bare 403
 *   5. not self, not a moderator, and the target is not in `SOCIAL_VISIBLE_AUTHOR_IDS` (the caller plus the live
 *      followees) -> 403 whose `details` are EXACTLY `{ access: 'follow_required' }`: no author, no count, no name (D-902)
 *   6. otherwise open
 *
 * `opts` come from the ROUTE, read from `permissionsForRequest` once BEFORE this transaction opens (the
 * comment-removal rule, T-08-08). A moderator holds no `social.participate` (composed for `member` only), which is why
 * the fourth row asks for either permission and never `requirePermission('social.participate')`.
 *
 * The follow fact comes only from the kernel seam: the feed module never names or reads a social table (MOD-02).
 */
export async function resolveAuthorGrid(
  ctx: RequestContext,
  membershipId: string,
  opts: { canModerate: boolean; canParticipate: boolean },
): Promise<{ userId: string; isSelf: boolean }> {
  const target = await withTenantTx(ctx, async (tx) => {
    const rows = await tx.execute<{
      id: string;
      user_id: string;
      role: string;
      is_self: boolean;
      readable: boolean;
    }>(sql`
      select m.id, m.user_id, m.role,
             (m.user_id = ${ctx.userId}::uuid) as is_self,
             (m.user_id = any (${SOCIAL_VISIBLE_AUTHOR_IDS})) as readable
        from memberships m
       where m.id = ${membershipId}::uuid
         and m.status = 'active' and m.blocked_at is null and m.deleted_at is null
       limit 1`);
    return rows[0];
  });
  if (!target) throw new ApiError(404, 'NOT_FOUND');
  const isSelf = target.is_self === true;
  if (target.role !== 'member' && !isSelf) throw new ApiError(404, 'NOT_FOUND');
  // The flag is read after the statement above has released its connection (the one-connection rule).
  if (target.role === 'member' && !(await moduleFlags.isEnabled(ctx, 'social'))) {
    throw new ApiError(404, 'MODULE_DISABLED');
  }
  if (!isSelf && !opts.canModerate && !opts.canParticipate) throw new ApiError(403, 'FORBIDDEN');
  if (!isSelf && !opts.canModerate && target.readable !== true) {
    throw new ApiError(403, 'FORBIDDEN', { access: FOLLOW_REQUIRED });
  }
  return { userId: target.user_id, isSelf };
}

/**
 * 12.8 (D-926, D-927, D-928, D-930, SRCH-10, SRCH-11): the search's predicate, ONE fragment appended to `feedPage`'s base
 * conditions (`PAGE_BASE`: a live post, a live community or none, an author the viewer did not block). It is composed ONLY
 * of fragments the post page already uses, so a term can never reach a post `getPost` would refuse the same viewer:
 *   - the community rule: `NOT_LOCKED` while `communities` is on (RLS admits a locked community's newest post as the
 *     community page's sample, so RLS alone is not enough), else `p.community_id is null` (the feed's own D-74 rule);
 *   - `memberPostVisible(canModerate, true)`, character for character `getPost`'s own clause;
 *   - the video rule (decision A4 of the research, taken here): the author's OWN unfinished video stays findable by its
 *     author (the post page and the author's grid serve it to its author), while every other viewer, a moderator
 *     included, finds a video post only once its asset is ready (D-907, REELS-03);
 *   - `p.caption <> ''`: a post with no legend can never match (D-926: the legend is the only text compared);
 *   - a defence for a fold that shortens the term below three characters;
 *   - the fold, `app.imm_unaccent(lower(x))` on BOTH sides in SQL (the API never folds), as a `like` whose `needle` is the
 *     term passed through `likeEscape` and bound as ONE parameter, with the single backslash as the escape character, so a
 *     percent sign, an underscore and a backslash typed by a member are literal.
 * The term is a filter, never an authorisation: no privileged lane, no definer function, no policy bypass, and RLS stays the
 * backstop in the same lane. There is no index, no column and no migration behind it (D-930, amended).
 */
function searchPredicate(a: {
  viewerUserId: string;
  canModerate: boolean;
  communitiesEnabled: boolean;
  needle: string;
  term: string;
}): ReturnType<typeof sql> {
  return sql`${a.communitiesEnabled ? NOT_LOCKED : sql`and p.community_id is null`}
         and ${memberPostVisible(a.canModerate, true)}
         and (p.author_user_id = ${a.viewerUserId}::uuid or (true ${READY_OR_NOT_VIDEO}))
         and p.caption <> ''
         and length(app.imm_unaccent(lower(${a.term}::text))) >= 3
         and app.imm_unaccent(lower(p.caption))
             like '%' || app.imm_unaccent(lower(${a.needle}::text)) || '%' escape '\\'`;
}

/**
 * `GET /v1/feed?q=` (12.8, SRCH-01, SRCH-03, SRCH-04; D-926 to D-932, D-943) — the posts whose legend contains the term,
 * that THIS viewer may open, newest first, on the feed's own `(created_at, id)` keyset and opaque cursor, in ONE statement
 * (the ids-first shape of `feedPage`). Never ranked: the response is the unchanged page, with no total, no score and no
 * match position.
 *
 * The term is re-checked here (`searchTermIssue`) because the service is also reachable by callers that never pass the
 * route validator. `communities` is read BEFORE the transaction (the one-connection rule) and `canModerate` is read by the
 * route from `permissionsForRequest` before this transaction opens (T-08-08). No `social.participate` is asked (D-940):
 * every role that sees the feed can search.
 */
export async function listSearch(
  ctx: RequestContext,
  query: FeedQuery,
  opts: { canModerate: boolean },
): Promise<FeedPage> {
  const issue = searchTermIssue(query.q ?? '');
  if (issue !== null) {
    throw new ApiError(400, 'VALIDATION_FAILED', { issues: [{ path: 'q', message: issue }] });
  }
  const communitiesEnabled = await moduleFlags.isEnabled(ctx, 'communities');
  const term = normaliseSearchTerm(query.q ?? '');
  const predicate = searchPredicate({
    viewerUserId: ctx.userId,
    canModerate: opts.canModerate,
    communitiesEnabled,
    needle: likeEscape(term),
    term,
  });
  const page = await feedPage(ctx, query, predicate, {
    idsFirst: true,
    canModerate: opts.canModerate,
  });

  // The SHAPE of the read: ids, counts and booleans. NEVER the term, the folded term or a caption (D-943, T-04-05).
  log.info(
    {
      event: 'feed.search',
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId: ctx.requestId,
      limit: query.limit,
      returned: page.items.length,
      hasNext: page.nextCursor !== null,
      hasQuery: true,
      canModerate: opts.canModerate,
    },
    'feed searched',
  );

  return page;
}

/**
 * 12.6 (D-901, RESEARCH Pattern 1): the author grid's predicate, ONE fragment appended to `feedPage`'s own base
 * conditions (`p.deleted_at is null`, `c.deleted_at is null`, `NOT_BLOCKED_AUTHOR`). It is the post page's rule
 * (`memberPostVisible(canModerate, true)`) restricted to one author, so every tile is a post `getPost` serves; the
 * author reads their own posts, a holder of `moderation.manage` passes the gate, and an organization post is open
 * to every member who can read the feed.
 *
 * `authorUserId` is the user id resolved by `resolveAuthorGrid`, written as a typed literal so the planner can use
 * `feed_posts_tenant_author_created_idx` (a join on `memberships` would drive the plan from the wrong table).
 * `viewerIsAuthor` and `communitiesEnabled` are part of the option shape on purpose: the locked-community, the
 * communities-off and the non-ready-video exclusions of plan 12.6-04 are added to THIS function, so the list and the
 * count of plan 12.6-05 read one fragment and cannot drift.
 */
function authorGridPredicate(a: {
  authorUserId: string;
  viewerIsAuthor: boolean;
  canModerate: boolean;
  communitiesEnabled: boolean;
}): ReturnType<typeof sql> {
  // D-903: a post written inside a community is on the grid only while the viewer has access to that community.
  // With `communities` on, the kernel seam's `NOT_LOCKED` takes a locked community's posts out (RLS admits the
  // newest one as the community page's sample, so RLS alone is not enough); with it off the feed's own D-74
  // rule applies and community posts simply stop being listed (assumption A8, in the owner's ledger).
  // D-907: only the AUTHOR keeps their own unfinished video; for everybody else (the moderator included) a video
  // post lists only once its asset is ready.
  return sql`and p.author_user_id = ${a.authorUserId}::uuid
         ${a.communitiesEnabled ? NOT_LOCKED : sql`and p.community_id is null`}
         and ${memberPostVisible(a.canModerate, true)}
         ${a.viewerIsAuthor ? sql`` : READY_OR_NOT_VIDEO}`;
}

/**
 * 12.7 (D-912, D-917, PIN-16): "this post may receive a NEW pin from its author", the ONE definition shared by the pin
 * write (`setPostPinned`) and by the post payload's `canPin` (plan 12.7-05), so the datum the web draws and the route
 * that decides cannot drift. It is the author's own `authorGridPredicate` (the post is one their own grid lists:
 * live, not in a community locked for them, not in a community while `communities` is off) PLUS the ready-or-not-video
 * rule the author's grid waives, because a video still processing or failed is on the author's grid yet must not be
 * pinned (D-907 shows it to nobody else, so pinning it would put an unplayable tile first for every viewer).
 *
 * Written as `(true <fragments>)` so the `and ...` fragments of the two helpers become one boolean expression that a
 * `select` list can name. It is NOT `canManage` and not a role: the author predicate lives in the statement.
 */
function pinnableAsAuthor(a: {
  authorUserId: string;
  communitiesEnabled: boolean;
}): ReturnType<typeof sql> {
  return sql`(true
         ${authorGridPredicate({
           authorUserId: a.authorUserId,
           viewerIsAuthor: true,
           canModerate: false,
           communitiesEnabled: a.communitiesEnabled,
         })}
         ${READY_OR_NOT_VIDEO})`;
}

/**
 * `GET /v1/feed/authors/{membershipId}/count` (12.6, GRID-14, D-902, D-910) — HOW MANY posts the grid of
 * `listAuthorFeed` holds for THIS viewer, taken live and exact, in ONE statement.
 *
 * Same decision table as the list (`resolveAuthorGrid`, which reads no feed table, so a locked viewer, a staff
 * target and a miss learn no number and cost zero feed statements), then `count(*)::int` over the SAME
 * `authorGridPredicate` plus the three base conditions `feedPage` carries (`p.deleted_at is null`,
 * `c.deleted_at is null`, `NOT_BLOCKED_AUTHOR`), repeated here and never edited in `feedPage`: any change to those
 * base conditions must be mirrored, which the 'count equals tiles walked' test per viewer kind guards.
 *
 * The `from` is slim on purpose: posts, the author's membership and the community left join. NO likes, link-preview,
 * media lateral or member-profile join (`postProjection` would pay the media aggregate per row for a number that
 * reads none of it); the projection's `member_profiles` join is an inner join on a row the
 * `member_profiles_from_membership` trigger guarantees for every membership, so it cannot change the number.
 * A maintained counter is rejected: the number depends on the viewer (follow graph, locked communities, video
 * readiness, blocks), and a stored total would tell a stranger how many posts a person has.
 */
export async function countAuthorPosts(
  ctx: RequestContext,
  membershipId: string,
  opts: { canModerate: boolean; canParticipate: boolean },
): Promise<FeedAuthorCount> {
  const target = await resolveAuthorGrid(ctx, membershipId, opts);
  const communitiesEnabled = await moduleFlags.isEnabled(ctx, 'communities');
  const rows = await withTenantTx(ctx, (tx) =>
    tx.execute<{ n: number }>(sql`
      select count(*)::int as n
        from feed_posts p
        join memberships ms on ms.user_id = p.author_user_id
        left join public.communities c
               on c.id = p.community_id and c.tenant_id = p.tenant_id
       where p.deleted_at is null and c.deleted_at is null
         ${NOT_BLOCKED_AUTHOR}
         ${authorGridPredicate({
           authorUserId: target.userId,
           viewerIsAuthor: target.isSelf,
           canModerate: opts.canModerate,
           communitiesEnabled,
         })}`),
  );
  const count = rows[0]?.n ?? 0;

  // The SHAPE of the read: ids and booleans only. The number never reaches a log line.
  log.info(
    {
      event: 'feed.author_count',
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId: ctx.requestId,
      membershipId,
      self: target.isSelf,
      canModerate: opts.canModerate,
    },
    'author posts counted',
  );

  return { count };
}

/** Byte order, newest first, for the fixed-width ISO text and the lowercase uuid text (never a locale compare). */
const descending = (a: string, b: string): number => (a === b ? 0 : a < b ? 1 : -1);

/**
 * 12.7: the two extra columns of the first-page statement, ending in a comma like `getPost`'s extra column. `pinned` is
 * the flag `toPost` turns into the key; `pinned_moment` orders the pinned side in the service and never leaves it.
 */
const PIN_COLUMNS = sql`
           (p.pinned_at is not null) as pinned,
           to_char(p.pinned_at at time zone 'utc', ${ISO_MICROSECONDS}) as pinned_moment,`;

/**
 * 12.7 (D-918, D-920, D-921; PIN-11 to PIN-15): the first page of an author's grid, pinned posts first, in ONE statement.
 *
 * Two parenthesised, individually ordered branches joined by `union all` (which needs no equality operator on the `json`
 * media column, unlike `union distinct`), both built from `postProjection` plus `PAGE_BASE` plus the SAME `predicate`
 * text, so the viewer gate is identical in both: a pinned post the viewer cannot open is absent from branch A and,
 * being pinned, from branch B, so the page is filled from the rest with no gap and no sign that it is pinned (D-920).
 *   - branch A: `p.pinned_at is not null`, `pinned_at desc, id desc`, capped at `FEED_MAX_PAGE_SIZE` and NOT at
 *     `FEED_MAX_PINNED_POSTS`: a fourth listed pin can exist when access to a community returns (plan 12.7-02), and
 *     clamping would drop it from both branches and make the count route disagree with a full walk;
 *   - branch B: `p.pinned_at is null`, the feed's own `(created_at desc, id desc)` keyset, over-fetched by one.
 * The service never relies on the output order of `union all`: it partitions by the pinned flag and sorts each side on
 * the fixed-width ISO text. With `k` visible pinned rows the page takes `max(limit - k, 1)` rest rows, so a page holds
 * `limit` items whenever it can; a `limit` below `k` (direct API callers only) returns every pinned post plus ONE rest
 * row, never skipping or repeating. The cursor is the feed's own `{ v, n, id }` cut from the last INCLUDED rest row, so
 * every later page is the unchanged `feedPage` plus `and p.pinned_at is null`.
 */
async function authorGridFirstPage(
  ctx: RequestContext,
  query: FeedQuery,
  predicate: ReturnType<typeof sql>,
): Promise<FeedPage> {
  const rows = await withTenantTx(ctx, (tx) =>
    tx.execute<FeedRow>(sql`
      (${postProjection(ctx.userId, PIN_COLUMNS)}
        where ${PAGE_BASE}
          ${predicate}
          and p.pinned_at is not null
        order by p.pinned_at desc, p.id desc
        limit ${sql.raw(String(FEED_MAX_PAGE_SIZE))})
      union all
      (${postProjection(ctx.userId, PIN_COLUMNS)}
        where ${PAGE_BASE}
          ${predicate}
          and p.pinned_at is null
        order by p.created_at desc, p.id desc
        limit ${query.limit + 1})`),
  );

  // Partition and sort here: the output order of `union all` is not a contract.
  const pinned = rows
    .filter((row) => row.pinned === true)
    .sort(
      (a, b) => descending(a.pinned_moment ?? '', b.pinned_moment ?? '') || descending(a.id, b.id),
    );
  const rest = rows
    .filter((row) => row.pinned !== true)
    .sort((a, b) => descending(a.created_at, b.created_at) || descending(a.id, b.id));

  const restTake = Math.max(query.limit - pinned.length, 1);
  const restPage = rest.slice(0, restTake);
  const last = restPage[restPage.length - 1];
  const nextCursor =
    rest.length > restTake && last ? encodeCursor({ n: last.created_at, id: last.id }) : null;

  return {
    items: [...pinned, ...restPage].map((row) =>
      toPost(row, ctx.userId, false, ctx.role === 'member'),
    ),
    nextCursor,
  };
}

/**
 * `GET /v1/feed?authorId=<membershipId>` (12.6, GRID-01, D-898, D-909) — one author's posts that THIS viewer may
 * open, 24 per page when the web asks for `FEED_GRID_PAGE_SIZE`.
 *
 * The `listCommunityFeed` shape: the target is resolved FIRST (`resolveAuthorGrid`, one statement that reads no
 * feed table, and which throws the whole decision table), then ONE statement against the feed tables.
 *
 * 12.7 (D-918, D-921) the ORDER: page 1 (no cursor, or a cursor `decodeCursor` degrades to none) is
 * `authorGridFirstPage`: the author's pinned posts first, most recently pinned first, then the rest newest first, and the
 * pinned items carry `pinned: true`. Every later page is the UNCHANGED `feedPage` over the rest, with
 * `and p.pinned_at is null` appended, on the unchanged opaque cursor, so a full walk returns each visible post once. The
 * pinned branch is capped at the page cap and not at 3, and a `limit` below the pinned count returns every pinned post
 * plus one rest row. One cursor envelope and one projection with the feed; ONE statement per page. The grid has no
 * moderation menu, so no `removal` rides it.
 */
export async function listAuthorFeed(
  ctx: RequestContext,
  query: FeedQuery,
  opts: { canModerate: boolean; canParticipate: boolean },
): Promise<FeedPage> {
  if (query.authorId === undefined) throw new ApiError(404, 'NOT_FOUND');
  const target = await resolveAuthorGrid(ctx, query.authorId, opts);
  const communitiesEnabled = await moduleFlags.isEnabled(ctx, 'communities');
  const predicate = authorGridPredicate({
    authorUserId: target.userId,
    viewerIsAuthor: target.isSelf,
    canModerate: opts.canModerate,
    communitiesEnabled,
  });
  const page =
    decodeCursor(query.cursor) === null
      ? await authorGridFirstPage(ctx, query, predicate)
      : await feedPage(ctx, query, sql`${predicate} and p.pinned_at is null`, {
          canModerate: false,
        });

  // The SHAPE of the read: ids, counts and booleans. A caption is member content and never reaches a log line.
  log.info(
    {
      event: 'feed.author_list',
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId: ctx.requestId,
      membershipId: query.authorId,
      limit: query.limit,
      returned: page.items.length,
      hasNext: page.nextCursor !== null,
      self: target.isSelf,
      canModerate: opts.canModerate,
    },
    'author feed listed',
  );

  return page;
}

/**
 * `GET /v1/feed/video-communities` (REELS-04, D-117, D-119, D-120) — the communities worth a Reels
 * lane: the tenant's ACTIVE, not-deleted communities holding at least one post `?media=video` would
 * list, newest activity first, at most `FEED_VIDEO_COMMUNITIES_CAP`, in ONE statement.
 *
 * **No lane is ever empty (RESEARCH Pitfall 7).** The `exists` below appends `READY_VIDEO_POST` —
 * the SAME fragment `mediaPredicate` gives the list — to the same `deleted_at is null` +
 * `community_id` equality `listCommunityFeed` pages on. The two cannot drift: there is one fragment,
 * and a lane is named only when the page it opens has a first item.
 *
 * **Which communities.** `c.status = 'active'` is a LITERAL, never a bound parameter, so it is
 * provably implied by `communities_tenant_activity_idx`'s partial predicate (`status = 'active' and
 * deleted_at is null`) — the communities list's own lesson — and an archived or removed community can
 * never be named here, whatever videos it holds (T-05.3-07). The order is `position asc,
 * last_activity_at desc, id desc`, exactly the Comunidades list's active ordering (the admin's order
 * since 2026-10-03, D-76's activity order as its tie-breaker), which
 * `communities_tenant_position_idx` carries under the same partial predicate.
 *
 * **The tenant predicate is a CONSTANT on BOTH sides of the `exists`** (`${ctx.tenantId}`), never
 * the correlated `p.tenant_id = c.tenant_id`. RLS already scopes both tables; the constant is what
 * lets the planner walk `feed_posts_tenant_community_created_idx (tenant_id, community_id, …)` for
 * each community — 05.2 measured the correlated form as a Seq Scan (the stories projection's
 * docblock), and pgTAP 130 pins "no Seq Scan on feed_posts" for this statement on a volume fixture.
 * It is also the explicit defence against naming another tenant's community (T-05.3-06).
 *
 * **Communities off (D-120): an honest `{ items: [] }`**, never a 404 — the lane row simply hides.
 * The flag is read BEFORE the transaction opens (05.2's one-connection rule: `moduleFlags` may read
 * `tenant_modules` on a cache miss, and that read must not hold a second connection inside the
 * tenant transaction). The read takes no parameter (D-117: lanes are communities, never tags).
 */
export async function listVideoCommunities(ctx: RequestContext): Promise<VideoCommunities> {
  const communitiesEnabled = await moduleFlags.isEnabled(ctx, 'communities');

  const items = communitiesEnabled
    ? await withTenantTx(ctx, (tx) =>
        tx.execute<PostCommunity>(sql`
      select c.id, c.name, c.slug
        from public.communities c
       where c.tenant_id = ${ctx.tenantId}::uuid
         and c.deleted_at is null
         and c.status = 'active'
         ${MEMBER_COMMUNITY_VISIBLE}
         -- 08.2 (STORE-16): a community locked for the caller names no lane. RLS still admits its
         -- sample, so without this a lane would open on a teaser (Pitfall 3). One InitPlan.
         and c.id <> all (${LOCKED_COMMUNITY_IDS})
         and exists (
           select 1
             from public.feed_posts p
            where p.tenant_id = ${ctx.tenantId}::uuid
              and p.community_id = c.id
              and p.deleted_at is null
              ${READY_VIDEO_POST})
       order by c.position asc, c.last_activity_at desc, c.id desc
       limit ${FEED_VIDEO_COMMUNITIES_CAP}`),
      )
    : [];

  // The SHAPE of the read — ids and counts. A community NAME is member-facing content and never
  // reaches a log line (T-05-06).
  log.info(
    {
      event: 'feed.video_communities',
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId: ctx.requestId,
      returned: items.length,
      communitiesEnabled,
    },
    'video communities listed',
  );

  return { items: items.map((row) => ({ id: row.id, name: row.name, slug: row.slug })) };
}

/**
 * `GET /v1/feed/posts/{postId}` (FEED-07 groundwork, T-04-01).
 *
 * ONE bare 404 with NO `details` payload for every miss — unknown id, another tenant's id,
 * soft-deleted. A details key here, even `{ post: 'not_found' }` vs `{ post: 'deleted' }`, would be an
 * existence oracle over an enumerable uuid space (D-23, the `getItem` posture).
 *
 * Two misses are told apart, each by a definer called ONLY after the lane's own read found no row:
 *
 *  - 08.2 (STORE-17): a post of a community locked for the caller → 403 `community_locked` with the
 *    community id;
 *  - 09-05 (SOCIAL-06, D-469): a member's followers-only post, asked by a `member` who does not follow
 *    its author → 403 `follow_required` whose `details` are EXACTLY `{ access, author }` — who the
 *    author is and nothing else of the post (PR-2). The author's name and avatar are read in the
 *    caller's own lane after the definer says yes, from the two tenant-wide readable tables, so this
 *    function's select list is the single place that decides what a stranger learns.
 *
 * Every other miss — a blocked or removed author (D-484), `social` off (D-483), the author's own link
 * while it is off, a real support user (who cannot follow, D-467), another tenant — stays the bare 404.
 *
 * 12.7 (D-912, D-913, D-914, PIN-15, PIN-16): the author's OWN read carries two optional keys, computed in this same
 * statement. `canPin: true` is the pin write's own predicate (`pinnableAsAuthor`, shared with `setPostPinned`) so the
 * datum and the route cannot drift; it stays true for a pinned post (unpinning is always offered) and is the literal
 * false for a `member` whose `social` module is off. `pinned: true` words the row. Neither is `canManage`, a role or the
 * moderation permission, neither is ever emitted false, and no other viewer's read changes by a byte. A post in a
 * community locked for its author is the 403 above, so no `canPin` can ride it (A-UI-14, UIC-29).
 *
 * `opts.canModerate` is read by the ROUTE from `moderation.manage` before this transaction opens
 * (T-08-08). It lets an `admin_tenant` read a LIVE author's member post through the same predicate as
 * Explorar; a blocked author's post is the bare 404 for the admin too (RESEARCH Open Question 5).
 */
export async function getPost(
  ctx: RequestContext,
  postId: string,
  opts: { canModerate: boolean } = { canModerate: false },
): Promise<FeedPost> {
  // 12.7 (D-912, D-914): both flags are read BEFORE the transaction opens (the one-connection rule; the module-flag
  // cache is outside the tenant transaction and `tenant_modules` is outside the detail budget). A `member` whose
  // `social` module is off gets the literal false, an admin's own post keeps its datum.
  const communitiesEnabled = await moduleFlags.isEnabled(ctx, 'communities');
  const memberWithSocialOff =
    ctx.role === 'member' && !(await moduleFlags.isEnabled(ctx, 'social'));
  // The datum IS the write's predicate: `setPostPinned` builds its `pinnable` column from the same `pinnableAsAuthor`
  // fragment, so a post that carries `canPin` accepts the write and one that does not answers the bare 404. Unpinning
  // stays offered for a pinned post even when it stopped being pinnable. Never `canManage`, never a role, never JS.
  const canPinColumn = memberWithSocialOff
    ? sql`false`
    : sql`(p.author_user_id = ${ctx.userId}::uuid
             and (p.pinned_at is not null
                  or ((c.deleted_at is null) and ${pinnableAsAuthor({
                    authorUserId: ctx.userId,
                    communitiesEnabled,
                  })})))`;

  const found = await withTenantTx(ctx, async (tx) => {
    const rows = await tx.execute<FeedRow & { locked: boolean }>(sql`
      ${postProjection(
        ctx.userId,
        sql` (p.community_id is not null and p.community_id = any (${LOCKED_COMMUNITY_IDS})) as locked,
           (p.author_user_id = ${ctx.userId}::uuid and p.pinned_at is not null) as pinned,
           ${canPinColumn} as can_pin,`,
      )}
       where p.id = ${postId}::uuid
         and p.deleted_at is null
         and c.deleted_at is null
         ${NOT_BLOCKED_AUTHOR}
         and ${memberPostVisible(opts.canModerate, true)}
       limit 1`);
    if (rows[0]) return { row: rows[0], lockedCommunityId: null, lockedAuthor: null };

    // 13-14 (D-616, UI-D-636): a blocked author's post is "não encontrado", whatever the two gates below would
    // have said about it (a locked community or an unfollowed author would otherwise answer a 403 that names it).
    // Paid on the miss only, and the bare miss it falls into is the same 404 an unknown id gets.
    const hidden = await tx.execute<{ blocked: boolean }>(sql`
      select app.is_blocked_by_viewer(p.author_user_id) as blocked
        from feed_posts p
       where p.id = ${postId}::uuid and p.deleted_at is null
       limit 1`);
    if (hidden[0]?.blocked === true) {
      return { row: undefined, lockedCommunityId: null, lockedAuthor: null };
    }

    // 08.2 (STORE-17, RESEARCH Pattern 6): an RLS miss cannot tell "hidden by the store gate" from
    // "absent". The definer answers the community id ONLY for a live post of this tenant in a
    // community locked for the caller (and not its sample); every other miss is null.
    const locked = await tx.execute<{ community_id: string | null }>(sql`
      select app.feed_locked_post_community(${postId}::uuid) as community_id`);
    const lockedCommunityId = locked[0]?.community_id ?? null;
    if (lockedCommunityId !== null)
      return { row: undefined, lockedCommunityId, lockedAuthor: null };

    // 09-05 (D-469): the same question for the social gate. Non-null only for a `member` caller and a
    // live followers-only post of a live author the caller does not follow.
    const social = await tx.execute<{ author_user_id: string | null }>(sql`
      select app.feed_social_locked_author(${postId}::uuid) as author_user_id`);
    const authorUserId = social[0]?.author_user_id ?? null;
    if (authorUserId === null)
      return { row: undefined, lockedCommunityId: null, lockedAuthor: null };

    // The author's record, in the caller's OWN lane (both tables are tenant-wide readable). Nothing
    // else of the post is selected on this path.
    const authors = await tx.execute<{
      membership_id: string;
      display_name: string;
      avatar_asset_id: string | null;
    }>(sql`
      select ms.id as membership_id, mp.display_name, mp.avatar_asset_id
        from memberships ms
        join member_profiles mp on mp.membership_id = ms.id
       where ms.user_id = ${authorUserId}::uuid and ms.deleted_at is null
       limit 1`);
    const author = authors[0];
    return {
      row: undefined,
      lockedCommunityId: null,
      lockedAuthor: author
        ? {
            membershipId: author.membership_id,
            displayName: author.display_name,
            avatarAssetId: author.avatar_asset_id,
          }
        : null,
    };
  });

  if (found.row) {
    const post = toPost(found.row, ctx.userId, opts.canModerate, ctx.role === 'member');
    // The sample of a locked community: readable, marked, never interactive (D-356).
    return found.row.locked ? { ...post, access: SAMPLE } : post;
  }
  // A hidden post of a locked community: "locked", with the community id so a shared link can route
  // to the buy section, and nothing else of the post (T-08.2-09, accepted: same tenant, unguessable
  // ids). Unknown, deleted and other-tenant ids stay the bare 404 with no details (D-23).
  if (found.lockedCommunityId !== null) {
    throw new ApiError(403, 'FORBIDDEN', {
      access: COMMUNITY_LOCKED,
      communityId: found.lockedCommunityId,
    });
  }
  // A followers-only member post the caller may not read: the author and nothing else (D-469, PR-2).
  if (found.lockedAuthor !== null) {
    throw new ApiError(403, 'FORBIDDEN', {
      access: FOLLOW_REQUIRED,
      author: found.lockedAuthor,
    } satisfies FeedFollowRequiredDetails);
  }
  throw new ApiError(404, 'NOT_FOUND');
}

/* ── Shared by the create and the edit path (04-09) ────────────────────────────────────────────── */

/** One referenced asset, in insert order, with the `(kind, purpose)` pair it MUST have. */
type WantedMedia = { assetId: string; kind: 'image' | 'video' | 'file'; position: number };

/**
 * The three body-shape rules, in the SERVICE (D-53 and the two per-post caps).
 *
 * The route's schema already refuses these shapes and this is not redundant defence: `createPost`
 * and `updatePost` are also reachable from the seed, from a future admin import and from any handler
 * that assembles its own input, none of which pass through the route's validator.
 */
function assertMediaShape(images: string[], attachments: string[], hasVideo: boolean): void {
  if (images.length > 0 && hasVideo) {
    throw new ApiError(400, 'VALIDATION_FAILED', { media: 'gallery_and_video' });
  }
  if (images.length > FEED_MAX_IMAGES) {
    throw new ApiError(400, 'VALIDATION_FAILED', { media: 'too_many_images' });
  }
  if (attachments.length > FEED_MAX_ATTACHMENTS) {
    throw new ApiError(400, 'VALIDATION_FAILED', { media: 'too_many_attachments' });
  }
}

/**
 * D-473 / D-474 (09-06): what a MEMBER's post may carry, judged from the request alone so it can run
 * BEFORE the transaction opens, before any asset lookup and before any community lookup. The refusals
 * are validation codes (`details.member`, the closed `FEED_MEMBER_ISSUES` set) because a hidden control
 * is not a rule: the composer hides the picker, this is what stops a crafted request.
 *
 *  - a non-empty `attachmentAssetIds` is `member_no_attachments` (a member never attaches a PDF, in a
 *    community as anywhere); it comes first, so a refused caller learns nothing about assets (an unknown
 *    id is NOT a 404 here). 10-05 (D-706) removed the old "member has no community" refusal: a member
 *    who names a community now goes through the OWNER seam (`resolveCommunityTarget`), which answers 404
 *    for a miss and 403 unless the member created it. The old code stays in `FEED_MEMBER_ISSUES`;
 *  - a null policy means the `social` module is not effective for the tenant (the flags-cache window
 *    after it was switched off): 403, the same answer the permission guard gives once the cache expires;
 *  - a video needs `video.enabled`, except that an EDIT re-sending the post's own existing video is not
 *    a new upload (`existingVideoId`);
 *  - more images than the tenant's `photosPerPost` is the existing `too_many_images` code.
 *
 * Ownership and readiness of the assets are judged by `validateAssets` (it needs the rows).
 */
function memberRules(
  policy: MemberMediaPolicy | null,
  input: {
    images: string[];
    video: string | null;
    attachments: string[];
    existingVideoId: string | null;
  },
): void {
  const refuse = (issue: FeedMemberIssue) =>
    new ApiError(400, 'VALIDATION_FAILED', { member: issue });
  if (input.attachments.length > 0) throw refuse('member_no_attachments');
  if (!policy) throw new ApiError(403, 'FORBIDDEN');
  if (input.video !== null && !policy.video.enabled && input.video !== input.existingVideoId) {
    throw refuse('member_video_off');
  }
  if (input.images.length > policy.photosPerPost) {
    throw new ApiError(400, 'VALIDATION_FAILED', { media: 'too_many_images' });
  }
}

/**
 * A `42501` (insufficient privilege, the row-level-security refusal) anywhere in the cause chain. The
 * same walk `isMediaShapeViolation` does, with its own `seen` set.
 */
function isInsufficientPrivilege(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const e = current as { code?: unknown; cause?: unknown };
    if (e.code === '42501') return true;
    current = e.cause;
  }
  return false;
}

/**
 * 11.1-08 (D-888, Pitfall 3): the member-only translation of a database refusal. The guard of a like, a comment or a
 * comment heart reads the buyer's grant in one statement and the write checks it again in the next, so a revoke or an
 * unticked flag committing between the two reaches the write as a `42501` from the restrictive gate. For a MEMBER that is
 * the same bare `403 FORBIDDEN` the guard answers (no `details`), so the two paths are indistinguishable. A `42501` for
 * staff is NEVER masked: a staff lane has no grant to lose, so it can only be a real policy bug, and it stays a 500.
 * Use as `.catch(refuseMemberPrivilege(ctx))` on the transaction promise.
 */
const refuseMemberPrivilege =
  (ctx: RequestContext) =>
  (error: unknown): never => {
    if (ctx.role === 'member' && isInsufficientPrivilege(error))
      throw new ApiError(403, 'FORBIDDEN');
    throw error;
  };

/** The insert order the gallery's `position` comes from: images, then the video, then the files. */
function wantedMediaFor(
  images: string[],
  video: string | null,
  attachments: string[],
): WantedMedia[] {
  return [
    ...images.map((assetId, position) => ({ assetId, kind: 'image' as const, position })),
    ...(video !== null ? [{ assetId: video, kind: 'video' as const, position: 0 }] : []),
    ...attachments.map((assetId, position) => ({ assetId, kind: 'file' as const, position })),
  ];
}

/**
 * ONE validation read for every referenced id, inside the writing transaction — shared verbatim by
 * create and edit (T-04-56: an edit that attaches another tenant's asset must be refused by the
 * SAME rule, not by a second copy of it that could drift).
 *
 * The read runs in the TENANT LANE, so `media_assets_tenant_select` is what scopes it: another
 * tenant's asset id simply does not come back, and the refusal is the same one an unknown id gets —
 * there is nothing here that compares tenant ids, so no later edit can turn this into a 403 that
 * confirms the asset exists somewhere (T-04-22).
 */
async function validateAssets(
  tx: Tx,
  wanted: WantedMedia[],
  /**
   * 09-06 (D-473, T-09-20): set for a MEMBER's write. Every asset a member attaches must be one they
   * uploaded (`owner_user_id`), and a member's video must be strictly `ready` - there is no
   * `processing` placeholder for a member, which is also how the duration cap is enforced at publish
   * (the ready job rejects an over-long video, so a `rejected` one is never publishable). The admin
   * path passes nothing and is unchanged.
   */
  memberOwnerId?: string,
): Promise<void> {
  if (wanted.length === 0) return;
  const ids = wanted.map((item) => item.assetId);
  // `in (…)` over individually-cast literals rather than `= any($1::uuid[])`: the driver binds a
  // JS string array as `text[]`, and the cast to `uuid[]` is the kind of implicit conversion
  // that works until one id is malformed and the statement fails as a 500 instead of a 400.
  const idList = sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const rows = await tx.execute<{
    id: string;
    kind: string;
    purpose: string;
    status: string;
    owner_user_id: string;
  }>(
    sql`select id, kind, purpose, status, owner_user_id from media_assets where id in (${idList})`,
  );
  const byId = new Map(rows.map((row) => [row.id, row]));

  for (const item of wanted) {
    const asset = byId.get(item.assetId);
    const expectedPurpose = item.kind === 'file' ? 'attachment' : 'post';
    // D-53 / Phase 3: a video may be published while its transcode runs — the card shows the
    // `processando` placeholder. Everything else must already be `ready`.
    const statusOk =
      asset?.status === 'ready' ||
      (item.kind === 'video' && memberOwnerId === undefined && asset?.status === 'processing');
    const ownerOk = memberOwnerId === undefined || asset?.owner_user_id === memberOwnerId;
    if (
      !asset ||
      asset.kind !== item.kind ||
      asset.purpose !== expectedPurpose ||
      !statusOk ||
      !ownerOk
    ) {
      throw new ApiError(400, 'VALIDATION_FAILED', { media: 'asset_not_usable' });
    }
  }
  // A duplicate id in the array would pass the loop above but fail `feed_post_media_position_uq`
  // only if it landed on the same position, so it is refused here instead.
  if (new Set(ids).size !== ids.length) {
    throw new ApiError(400, 'VALIDATION_FAILED', { media: 'asset_not_usable' });
  }
}

/** ONE multi-row insert of the post's media. `postMediaKind` is the PARENT's own `media_kind`. */
async function insertPostMedia(
  tx: Tx,
  ctx: RequestContext,
  postId: string,
  mediaKind: string,
  wanted: WantedMedia[],
): Promise<void> {
  if (wanted.length === 0) return;
  const values = sql.join(
    wanted.map(
      (item) =>
        sql`(${ctx.tenantId}::uuid, ${postId}::uuid, ${mediaKind}, ${item.assetId}::uuid, ${item.kind}, ${item.position})`,
    ),
    sql`, `,
  );
  await tx.execute(sql`
    insert into feed_post_media
      (tenant_id, post_id, post_media_kind, media_asset_id, kind, position)
    values ${values}`);
}

type LinkCandidate = { url: string; hash: string; normalised: string };

/**
 * MEDIA-04, the WRITE-TIME half, shared by create and edit.
 *
 * **A refusal is SWALLOWED (UI-D-13).** `assertAllowedUrl` throwing means the policy said no; the
 * post still publishes, the link still renders bare inside the caption, and the response carries
 * nothing that separates "blocked host" from "no metadata". An error here would turn the composer
 * into an internal-network scanner: an admin could paste `http://169.254.169.254/` and read the
 * difference. Silence is the mitigation. An EMPTY string is the composer's "no preview, thank you"
 * — `new URL('')` throws, so removing the prévia needs no second field on the create path.
 *
 * NOTE the write path deliberately does NOT check the target's ADDRESS. It cannot: deciding whether
 * a hostname points into a private range needs a resolver, and a resolver in a request path is the
 * outbound work this whole design moves to the worker. The SOCKET is the boundary (`guardedAgent`),
 * so a refused URL costs one row and one job that lands 'failed'.
 */
function resolveLinkCandidate(raw: string | null | undefined): LinkCandidate | null {
  if (raw === null || raw === undefined) return null;
  try {
    // The SAME matcher the caption renderer auto-links with (`firstUrlIn`), then the same
    // synchronous policy the worker re-applies. Two matchers would mean a card under a URL the
    // caption did not turn blue, or the reverse.
    assertAllowedUrl(raw);
    return { url: raw, hash: urlHash(raw), normalised: normaliseUrl(raw) };
  } catch {
    return null;
  }
}

/**
 * The per-tenant cache row for a candidate link, plus its unfurl job — resolved BEFORE the post
 * write so `link_preview_id` is stamped in one statement.
 *
 * `on conflict (tenant_id, url_hash) do nothing` is what makes a second post of the same link cost
 * NO second outbound fetch: the insert returns a row only when it actually created one, so the
 * enqueue runs exactly once per (tenant, url). A cache hit falls through to the select and reuses
 * whatever the first post already resolved. The uniqueness is per TENANT, so the same link in
 * another community is a separate row and a separate fetch — the price of the isolation (T-04-34).
 *
 * The enqueue is in the SAME transaction as the row: a rollback takes the job with it, so there is
 * no window where a `pending` preview exists with nothing to resolve it. `singletonKey` is the
 * preview id, so a retried request cannot stack two fetches of one URL (T-07-04).
 */
async function upsertLinkPreview(
  tx: Tx,
  ctx: RequestContext,
  candidate: LinkCandidate | null,
): Promise<string | null> {
  if (candidate === null) return null;

  const insertedPreview = await tx.execute<{ id: string }>(sql`
    insert into feed_link_previews (tenant_id, url_hash, url, status)
    values (${ctx.tenantId}::uuid, ${candidate.hash}, ${candidate.normalised}, 'pending')
    on conflict (tenant_id, url_hash) do nothing
    returning id`);

  const fresh = insertedPreview[0];
  if (fresh) {
    await enqueueInTx(
      tx,
      FEED_UNFURL_QUEUE,
      { tenantId: ctx.tenantId, previewId: fresh.id, url: candidate.normalised },
      { singletonKey: fresh.id },
    );
    return fresh.id;
  }

  const existing = await tx.execute<{ id: string }>(sql`
    select id from feed_link_previews where url_hash = ${candidate.hash} limit 1`);
  return existing[0]?.id ?? null;
}

/**
 * COMM-04's destination check, and since 10-05 (D-706) the POST OWNER seam: "may THIS caller publish in
 * THIS community?" — decided here, in the post's OWN transaction, from the community's stamped `kind` and
 * `created_by_user_id`, so a community cannot be archived or re-owned between the check and the insert.
 * The permission (`feed.post.create`) only says "may try"; this function says "may do".
 *
 * Four answers, in this FIXED order, and the asymmetry between them is the security decision (D-23,
 * T-05-12, T-05-13, T-10-14):
 *  1. not visible in this lane (unknown id, ANOTHER TENANT'S id, soft-deleted) → a BARE 404 with no
 *     `details`. A per-cause code over an enumerable uuid space would let the composer enumerate
 *     another organisation's containers one 400 at a time;
 *  2. the OWNER decision, ORDERED branches, first one that holds permits the write:
 *       (1) `kind = 'member'` and `created_by_user_id = ctx.userId` and the caller is a member: the creator;
 *       (2) `kind = 'organization'` and the caller speaks for the organization (any staff role that got
 *           this far: the route already required `feed.post.create`, which no support user holds);
 *       (3) RESERVED, the Escopo seam, evaluated only when 1 and 2 fail: `kind = 'organization'`, a
 *           caller whose posting identity is a member (the same role read the audience stamp already
 *           makes, not a new role gate) and `communityActionAllowed(tx, id, 'post')`. The SQL stub it
 *           asks answers `false` for every input, so this branch is NEVER taken in Phase 10;
 *     when none holds → `403 FORBIDDEN`. An admin can therefore never publish in a member community, and
 *     the database agrees (WR-04, migration `*_member_content_write_gates.sql`): the staff branch of
 *     `feed_posts_social_insert_gate` admits a `'tenant'` post only with no community or in an
 *     ORGANIZATION community of the caller's tenant, and its member branch only the creator's own active
 *     member community. A non-owner learns nothing the tenant cannot already read: every community is
 *     visible to the whole tenant (D-701);
 *  3. visible, permitted, but `archived` → `400 VALIDATION_FAILED { community: 'archived' }`, AFTER the
 *     403 test (a stranger never learns the state of somebody else's community from a 400). The creator
 *     can already see the "Arquivada" pill, so the code discloses nothing new;
 *  4. active → the insert proceeds.
 *
 * It RETURNS the audience to stamp, derived from the branch that permitted the write, never from the
 * body or from the role alone: `'community'` for branches 1 and 3 (`visibility = 'community'` with the
 * community's id) and `'tenant'` for branch 2. A post a buyer's product granted is therefore NEVER
 * stamped `'tenant'`, so the 'Administrador' mark (09 UI-D-509, OQ-4 of 10-UI-SPEC) can never render on it.
 *
 * The read runs in the TENANT LANE, so `communities_tenant_isolation` is what scopes it. The
 * explicit `tenant_id` predicate beside it is layer 2 of the three, exactly as `listCommunityFeed`
 * carries it: a cross-tenant `communityId` cannot be written even if a policy were ever relaxed,
 * and the foreign key is the third layer underneath both.
 */
async function resolveCommunityTarget(
  ctx: RequestContext,
  tx: Tx,
  communityId: string,
): Promise<'tenant' | 'community'> {
  const rows = await tx.execute<{
    id: string;
    status: string;
    kind: 'organization' | 'member';
    created_by_user_id: string | null;
  }>(sql`
    select c.id, c.status, c.kind, c.created_by_user_id from public.communities c
     where c.id = ${communityId}::uuid
       and c.tenant_id = ${ctx.tenantId}::uuid
       and c.deleted_at is null
     limit 1`);
  const community = rows[0];
  if (!community) throw new ApiError(404, 'NOT_FOUND');

  const isMember = ctx.role === 'member';
  let audience: 'tenant' | 'community' | null = null;
  if (community.kind === 'member') {
    // Branch 1: the creator, and only as the member they are (an admin is never an owner here).
    if (isMember && community.created_by_user_id === ctx.userId) audience = 'community';
  } else if (!isMember) {
    // Branch 2: the organization's voice, in an organization community.
    audience = 'tenant';
  } else {
    // 11.1-08 (D-896, T-11.1-28, A-11.1-LIM): the buyer branch is the ONLY one a limiter guards. Every attempt counts, a
    // refused one included, BEFORE the permission read and before any write (the one statement ahead of it is the community
    // row above, which is what tells this branch from the creator's and the organization's). A member post with no
    // community, the creator's own member community and every staff post never reach this line.
    if (!memberCommunityPostLimiter.consume(safetyLimiterKey(ctx))) {
      throw new ApiError(429, 'RATE_LIMITED');
    }
    // Branch 3 (11.1-02, D-880, D-881): a member whose ACTIVE product entitlements grant `post` in this organization
    // community. The SQL function is the union over those entitlements; the insert gate repeats it with its own terms.
    if (await communityActionAllowed(tx, community.id, 'post')) audience = 'community';
  }
  if (audience === null) throw new ApiError(403, 'FORBIDDEN');

  if (community.status === 'archived') {
    throw new ApiError(400, 'VALIDATION_FAILED', { community: 'archived' });
  }
  return audience;
}

/**
 * `POST /v1/feed/posts` (FEED-08, COMM-04).
 *
 * - `tenantId` and `authorUserId` come from `ctx`, never from the body (T-04-02, T-07-01). The
 *   policy's `with check (tenant_id = app.tenant_id())` makes a forged stamp a `42501` rather than a
 *   cross-tenant write, so the rule is enforced twice on purpose.
 * - `emit` runs only after `withTenantTx` RESOLVES, and even then only QUEUES the event on
 *   `ctx.events`; the response middleware delivers it once the handler returned. A subscriber can
 *   therefore never observe a post that a rollback erased (MOD-03, criterion 4).
 * - **COMM-04's write is TWO checks, not one.** The PERMISSION is the route's literal
 *   `requirePermission('feed.post.create')` — it is a post, and publishing into a community is not a
 *   second kind of act. The destination is then VALIDATED here (`resolveCommunityTarget`) against
 *   this tenant's own rows. Do not collapse the two: a role check on the community would hard-code
 *   V1's posting policy, and a permission-shaped refusal would answer 403 where the product means
 *   "that container is archived".
 * - **10-05 (D-706, D-709): the destination check is also the OWNER seam.** It answers 404 for a miss,
 *   403 unless the caller owns the target (the creator of a member community, or the organization's
 *   voice in an organization community), then 400 for an archived one, and it returns the audience the
 *   branch that permitted the write stamps (`'community'` or `'tenant'`). With no community the audience
 *   is the role's, as since 09-03.
 */
export async function createPost(ctx: RequestContext, input: CreatePost): Promise<FeedPost> {
  const images = input.imageAssetIds ?? [];
  const attachments = input.attachmentAssetIds ?? [];
  const video = input.videoAssetId ?? null;

  assertMediaShape(images, attachments, video !== null);

  // D-53's discriminator, derived from the input — never sent by the client. The parent's single
  // `media_kind` is what `feed_post_media_kind_fk` then constrains every media row against.
  const mediaKind: 'none' | 'gallery' | 'video' =
    video !== null ? 'video' : images.length > 0 ? 'gallery' : 'none';

  const wanted = wantedMediaFor(images, video, attachments);

  /**
   * MEDIA-04, the CREATE-TIME half. The roadmap's "unfurled server-side at create time" is satisfied
   * here: the URL is chosen, validated and its cache row created inside the post's own transaction.
   * The bytes are fetched by the worker (`server/unfurl/job.ts`) — an outbound fetch to a host the
   * caption named has no business inside a Cloud Run request.
   */
  const linkCandidate = resolveLinkCandidate(input.linkUrl ?? firstUrlIn(input.caption));

  const communityId = input.communityId ?? null;

  // D-473 / D-474 (09-06): a member's post is judged against the tenant's member policy BEFORE the
  // transaction opens (the policy read may use the flags cache, which opens a lane of its own on a
  // miss) and before any community or asset lookup.
  const isMember = ctx.role === 'member';
  if (isMember) {
    memberRules(await memberMediaPolicyFor(ctx), {
      images,
      video,
      attachments,
      existingVideoId: null,
    });
  }

  const created = await withTenantTx(ctx, async (tx) => {
    // BEFORE the assets and before the preview: a refused destination must cost neither an asset
    // validation nor an outbound-fetch cache row, and it must be the first thing the caller is told.
    const targetAudience =
      communityId !== null ? await resolveCommunityTarget(ctx, tx, communityId) : null;
    await validateAssets(tx, wanted, isMember ? ctx.userId : undefined);
    const previewId = await upsertLinkPreview(tx, ctx, linkCandidate);

    const [inserted] = await tx
      .insert(feedPosts)
      .values({
        tenantId: ctx.tenantId,
        authorUserId: ctx.userId,
        communityId,
        caption: input.caption,
        mediaKind,
        linkPreviewId: previewId,
        // 09-03 (D-473, T-09-08): the audience is DERIVED, never read from `input` (the body schema is
        // `.strict()` and has no such key). 10-05 (D-709): with a community it comes from the BRANCH
        // that permitted the write (`'community'` for a member community, `'tenant'` for the
        // organization's voice in an organization community); with none, a member's post is a
        // followers post and any other author speaks for the organization.
        // `feed_posts_social_insert_gate` refuses a mismatch at the database, so a forged claim cannot
        // widen it.
        visibility:
          targetAudience ?? (ctx.role === 'member' ? ('followers' as const) : ('tenant' as const)),
      })
      .returning();
    if (!inserted) throw new ApiError(500, 'INTERNAL');

    await insertPostMedia(tx, ctx, inserted.id, mediaKind, wanted);

    // The author's own membership + profile, in the SAME transaction: the created post is returned
    // in exactly the shape the list returns, so the composer can prepend it without a re-read.
    const rows = await tx.execute<FeedRow>(sql`
      ${postProjection(ctx.userId)}
       where p.id = ${inserted.id}::uuid
       limit 1`);
    const row = rows[0];
    if (!row) throw new ApiError(500, 'INTERNAL');
    return row;
  }).catch((error: unknown) => {
    // The DATABASE's own refusal of D-53, translated. Named constraints only: an unrelated
    // integrity error must still surface as a 500 rather than a 400 the client would act on.
    if (isMediaShapeViolation(error)) {
      throw new ApiError(400, 'VALIDATION_FAILED', { media: 'gallery_and_video' });
    }
    // EP-08 (D-482, SOCIAL-02): `social` was switched off while this instance's flags cache still
    // held the old answer, so the permission guard let a member through and the insert policy
    // (`app.social_enabled()` in SQL) refused the row. That is a permission refusal, not an internal
    // error. MEMBERS ONLY: any other 42501 stays a 500 so a real policy bug is never masked as a
    // user-facing refusal.
    if (isMember && isInsufficientPrivilege(error)) throw new ApiError(403, 'FORBIDDEN');
    throw error;
  });

  emit(ctx, 'post.published', {
    tenantId: ctx.tenantId,
    postId: created.id,
    authorUserId: ctx.userId,
    communityId: created.community_id,
    // 04-04 closed 04-01's stub (WINDOWS #17). "Has media" is "carries any asset at all" — a
    // PDF-only announcement is a media post for Phase 7's purposes even though its `media_kind` is
    // `'none'`, which is why this reads the projected collection rather than the discriminator.
    hasMedia: created.media.length > 0,
    occurredAt: created.created_at,
  });

  log.info(
    {
      event: 'feed.post.created',
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId: ctx.requestId,
      postId: created.id,
      captionLength: input.caption.length,
      // The SHAPE of the media, never an id or a filename (T-04-05): a filename is member content.
      mediaKind,
      mediaCount: created.media.length,
      // The destination as an ID (COMM-04). A community NAME is member-facing content and never
      // reaches a log line, exactly as a caption does not (T-05-06).
      communityId,
    },
    'post created',
  );

  return toPost(created, ctx.userId, false, ctx.role === 'member');
}

/**
 * The constraint names that mean "you tried to build a post the renderer could not draw", and
 * nothing else:
 *   - `feed_post_media_kind_fk`  — 23503, a media row naming a `(post_id, media_kind)` pair the
 *     parent does not have (an image row on a video post, or the reverse);
 *   - `feed_post_media_kind_chk` — 23514, a row lying about its own `kind`/`post_media_kind` pair;
 *   - `feed_post_media_video_uq` — 23505, a second video on one post.
 *
 * All three answer `400 { media: 'gallery_and_video' }`: from the caller's side they are one rule.
 * The cause chain is walked exactly as `isReplyDepthViolation` walks it, `seen` set included.
 */
const MEDIA_SHAPE_CONSTRAINTS = new Set([
  'feed_post_media_kind_fk',
  'feed_post_media_kind_chk',
  'feed_post_media_video_uq',
]);

function isMediaShapeViolation(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const e = current as {
      code?: unknown;
      constraint_name?: unknown;
      constraint?: unknown;
      cause?: unknown;
    };
    if (e.code === '23503' || e.code === '23505' || e.code === '23514') {
      const name =
        typeof e.constraint_name === 'string'
          ? e.constraint_name
          : typeof e.constraint === 'string'
            ? e.constraint
            : '';
      return MEDIA_SHAPE_CONSTRAINTS.has(name);
    }
    current = e.cause;
  }
  return false;
}

/* ── FEED-03: the edit and the soft delete (04-09) ─────────────────────────────────────────────── */

/**
 * The shape the update needs before it can decide anything: the post's current caption, its
 * `media_kind`, its preview and HOW MANY media rows it carries — read in ONE statement behind the
 * SAME two predicates the update itself carries.
 */
type EditableRow = {
  caption: string;
  media_kind: 'none' | 'gallery' | 'video';
  link_preview_id: string | null;
  media_count: number;
  /** 09-06: the post's current video asset, so an edit re-sending it is not read as a new upload. */
  video_asset_id: string | null;
};

/**
 * `PATCH /v1/feed/posts/{postId}` (FEED-03).
 *
 * **TWO PREDICATES, AND NEITHER IS A ROLE CHECK — do not "simplify" either away.**
 *
 *  - `author_user_id = ctx.userId` is the AUTHORISATION, and it lives in the statement rather than
 *    in a branch above it. The route's `requirePermission('feed.post.manage')` says "this role may
 *    manage posts"; this says "this one is yours". V1 needs both, because a second `admin_tenant`
 *    of the same tenant holds the permission and must still not touch a colleague's post (T-04-54).
 *    Replacing it with a role comparison would silently widen the route to every admin.
 *  - `deleted_at is null` is what makes DELETE WIN a concurrent edit: an edit applied to a post that
 *    was soft-deleted in between touches zero rows and answers the same bare 404 an unknown id gets,
 *    rather than resurrecting or half-updating it (T-04-57).
 *
 * Zero rows is ONE bare 404 for all of it — someone else's post, an unknown id, another tenant's,
 * already removed — so a second admin cannot even probe existence (D-23).
 *
 * **`edited_at` is set on ANY persisted change, media included** (UI-D-15), and a re-save of
 * byte-identical content still advances it: "edited" here means "the author saved this post again",
 * not "the bytes differ". A diff-gated marker would need a canonical comparison of caption, media
 * order and preview, and would quietly tell the reader nothing happened when the author reordered
 * two photos back and forth.
 *
 * **`community_id` IS NOT IN THIS STATEMENT, and adding it would be a product change** (D-72,
 * T-05-17). A post's placement is fixed at publication: `updatePostSchema` has no `communityId` key
 * and is `.strict()`, so an edit body carrying one is REFUSED rather than ignored, and the `set`
 * list below never names the column even for a caller that assembled its own input. A "Mover para…"
 * would have to decide what happens to the likes, comments and share links the post already
 * accumulated in its old placement; a mis-placed post is deleted and reposted instead.
 *
 * **The media triple is a REPLACEMENT** (see `updatePostSchema`): present any of the three keys and
 * the post's whole media set becomes what they describe. The rows are deleted BEFORE the parent's
 * `media_kind` moves, because `feed_post_media_kind_fk` points at `(id, media_kind)` and would
 * refuse the update while a row still named the old pair.
 */
export async function updatePost(
  ctx: RequestContext,
  postId: string,
  input: UpdatePost,
): Promise<FeedPost> {
  const mediaReplaced =
    input.imageAssetIds !== undefined ||
    input.videoAssetId !== undefined ||
    input.attachmentAssetIds !== undefined;

  const images = input.imageAssetIds ?? [];
  const attachments = input.attachmentAssetIds ?? [];
  const video = input.videoAssetId ?? null;
  if (mediaReplaced) assertMediaShape(images, attachments, video !== null);
  const wanted = mediaReplaced ? wantedMediaFor(images, video, attachments) : [];
  const nextMediaKind: 'none' | 'gallery' | 'video' =
    video !== null ? 'video' : images.length > 0 ? 'gallery' : 'none';

  // 09-06 (D-473): a member's media edit is judged against the tenant's policy, read before the
  // transaction opens. A caption-only edit touches no media and is not judged: limits apply to NEW
  // uploads, and nothing already published is hidden by a later change.
  const isMember = ctx.role === 'member';
  const memberPolicy = isMember && mediaReplaced ? await memberMediaPolicyFor(ctx) : null;

  const updated = await withTenantTx(ctx, async (tx) => {
    // The author + live-row pair, read first so the resulting state can be judged before anything
    // is written. `for update` holds the row for the rest of the transaction, so a delete that
    // arrives mid-edit queues behind it instead of interleaving with the media rewrite.
    const current = await tx.execute<EditableRow>(sql`
      select p.caption,
             p.media_kind,
             p.link_preview_id,
             (select count(*) from feed_post_media m where m.post_id = p.id)::int as media_count,
             (select m.media_asset_id from feed_post_media m
               where m.post_id = p.id and m.kind = 'video' limit 1) as video_asset_id
        from feed_posts p
       where p.id = ${postId}::uuid
         and p.author_user_id = ${ctx.userId}::uuid
         and p.deleted_at is null
       for update`);
    const row = current[0];
    if (!row) throw new ApiError(404, 'NOT_FOUND');

    const caption = input.caption ?? row.caption;
    const mediaKind = mediaReplaced ? nextMediaKind : row.media_kind;
    const mediaCount = mediaReplaced ? wanted.length : row.media_count;

    // The publishable rule, judged against the RESULTING row rather than against the body: an edit
    // that only clears the caption is refused exactly when the post keeps no media (FEED-01/empty).
    // Same `empty_post` code `createPostSchema` raises, so both paths read as one rule.
    if (caption.length === 0 && mediaCount === 0) {
      throw new ApiError(400, 'VALIDATION_FAILED', {
        issues: [{ path: 'caption', message: 'empty_post' }],
      });
    }

    if (mediaReplaced) {
      if (isMember) {
        memberRules(memberPolicy, {
          images,
          video,
          attachments,
          existingVideoId: row.video_asset_id,
        });
      }
      await validateAssets(tx, wanted, isMember ? ctx.userId : undefined);
      // BEFORE the parent's `media_kind` moves — see the docblock.
      await tx.execute(sql`delete from feed_post_media where post_id = ${postId}::uuid`);
    }

    /**
     * The preview, in three mutually exclusive branches:
     *  - `linkPreviewId` present (the composer's "Remover prévia", which only ever sends `null`):
     *    that value wins. A uuid is re-read in the TENANT LANE first, so a crafted id belonging to
     *    another tenant cannot be stamped onto this post — referential checks run as the referenced
     *    table's owner and would not see RLS at all;
     *  - otherwise a caption or an explicit `linkUrl` in the body re-resolves the candidate exactly
     *    as `createPost` does, so an edited caption that drops its URL also drops the card;
     *  - otherwise (a media-only edit) the post keeps whatever preview it had.
     */
    let previewId = row.link_preview_id;
    if (input.linkPreviewId !== undefined) {
      if (input.linkPreviewId === null) {
        previewId = null;
      } else {
        const visible = await tx.execute<{ id: string }>(
          sql`select id from feed_link_previews where id = ${input.linkPreviewId}::uuid limit 1`,
        );
        if (!visible[0])
          throw new ApiError(400, 'VALIDATION_FAILED', { media: 'asset_not_usable' });
        previewId = input.linkPreviewId;
      }
    } else if (input.caption !== undefined || input.linkUrl !== undefined) {
      previewId = await upsertLinkPreview(
        tx,
        ctx,
        resolveLinkCandidate(input.linkUrl ?? firstUrlIn(caption)),
      );
    }

    const written = await tx.execute<{ id: string }>(sql`
      update feed_posts
         set caption = ${caption},
             media_kind = ${mediaKind},
             link_preview_id = ${previewId}::uuid,
             edited_at = now()
       where id = ${postId}::uuid
         and author_user_id = ${ctx.userId}::uuid
         and deleted_at is null
      returning id`);
    if (!written[0]) throw new ApiError(404, 'NOT_FOUND');

    if (mediaReplaced) await insertPostMedia(tx, ctx, postId, mediaKind, wanted);

    const rows = await tx.execute<FeedRow>(sql`
      ${postProjection(ctx.userId)}
       where p.id = ${postId}::uuid
       limit 1`);
    const projected = rows[0];
    if (!projected) throw new ApiError(500, 'INTERNAL');
    return projected;
  }).catch((error: unknown) => {
    if (isMediaShapeViolation(error)) {
      throw new ApiError(400, 'VALIDATION_FAILED', { media: 'gallery_and_video' });
    }
    throw error;
  });

  emit(ctx, 'post.edited', {
    tenantId: ctx.tenantId,
    postId: updated.id,
    authorUserId: updated.author_user_id,
    actorUserId: ctx.userId,
    occurredAt: updated.edited_at ?? updated.created_at,
  });

  log.info(
    {
      event: 'feed.post.edited',
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId: ctx.requestId,
      postId: updated.id,
      // Shape only, never a caption or a filename (T-04-05).
      captionLength: updated.caption.length,
      mediaKind: updated.media_kind,
      mediaCount: updated.media.length,
    },
    'post edited',
  );

  return toPost(updated, ctx.userId, false, ctx.role === 'member');
}

/**
 * `DELETE /v1/feed/posts/{postId}` (FEED-03, widened by 09-07 for SOCIAL-07 / D-475) — a SOFT delete,
 * by the author or, for a MEMBER's post, by a holder of `moderation.manage`.
 *
 * **NOTHING IS DELETED.** The row keeps its `deleted_at` stamp, its `feed_post_media` rows, its
 * comments and its media assets: Phase 8's MODER-01 has to be able to SEE a removed post through
 * the tenant lane, and the Phase 3 sweeper collects orphaned bytes on its own schedule rather than
 * inline on a request that a member is waiting on. A `delete from` here would also take the
 * comments with it by cascade, which is a moderation decision this route does not get to make.
 *
 * ONE transaction, the `deleteComment` shape (RESEARCH Pattern 7):
 *  1. `select … for update` locks the live post the caller may remove. Two simultaneous moderator
 *     removals are serialised here: the second re-reads the row as deleted and takes the bare 404, so
 *     exactly ONE log row exists. An author edit racing a removal loses the same way: its
 *     `deleted_at is null` predicate touches zero rows (EP-12).
 *  2. THE TWO PREDICATES ARE STILL NOT ROLE CHECKS; do not "simplify" either into one. `author_user_id`
 *     is the authorisation for an organization post (a second admin holding `feed.post.manage` still
 *     cannot remove a colleague's post, T-04-54 / T-09-22). The moderator branch adds a MEMBER's post
 *     (`visibility = 'followers'`, or 10-06 `'community'`: a post inside a member community) whose author is a LIVE member (the plan-04 default, flagged: a
 *     blocked or removed author's post is not moderated until unblocked, exactly like the reads), and
 *     only when `opts.canModerate` is true. `canModerate` is read by the ROUTE through
 *     `permissionsForRequest(ctx)` BEFORE this function opens its transaction (T-08-08).
 *  3. ONE statement soft-deletes and stamps `deleted_by_user_id` with the actor.
 *  4. When the actor is NOT the author it is a moderation action: the kernel writes the log row in THIS
 *     transaction (`recordModerationAction(tx, …)`), the excerpt cut from the caption read under the
 *     lock. A failed log insert rolls the removal back (T-09-23). The author deleting their own post
 *     writes no log row.
 *
 * After the transaction resolves, the existing `post.deleted` event, unchanged: its retraction blanks
 * every notice about the post (D-335). Nothing else is sent, nobody is told, and the response names no
 * one. `social` off is the bare 404 for everyone: the restrictive select policy hides the row from the
 * lock read.
 */
export async function softDeletePost(
  ctx: RequestContext,
  postId: string,
  opts: { canModerate: boolean } = { canModerate: false },
): Promise<void> {
  const { authorUserId, moderated } = await withTenantTx(ctx, (tx) =>
    softDeletePostInTx(tx, ctx, postId, opts),
  );
  announcePostRemoved(ctx, postId, authorUserId, moderated);
}

/**
 * The body of `softDeletePost`, run in the CALLER's tenant transaction (13-14, D-616): a report's `remove_content`
 * resolution runs this in the SAME transaction as the report's resolution, so the removal, its `post_removed` log
 * row and the report's new state commit together or not at all. Everything the docblock above says about the lock,
 * the predicates and the log row holds unchanged; the only difference is who owns the transaction. The after-commit
 * half (`announcePostRemoved`: the `post.deleted` event and the log line) is the caller's to run once the
 * transaction has committed.
 */
export async function softDeletePostInTx(
  tx: Tx,
  ctx: RequestContext,
  postId: string,
  opts: { canModerate: boolean },
): Promise<{ authorUserId: string; moderated: boolean }> {
  // 10-06 (A3, MCOMM-11): the moderator branch takes a member's post in BOTH member audiences: `'followers'`
  // (09-07) and `'community'` (a post inside a member community), so one bad post inside a member community
  // is removable without archiving the community. An organization post (`'tenant'`) stays author-only. The
  // author must still be live; a blocked or departed creator's post is hidden by RLS (the community gate) and
  // answers the bare 404 here, for the moderator too.
  const moderatorBranch = opts.canModerate
    ? sql`or (p.visibility in ('followers', 'community')
             and exists (
               select 1
                 from memberships am
                where am.tenant_id = p.tenant_id
                  and am.user_id = p.author_user_id
                  and am.status = 'active'
                  and am.blocked_at is null
                  and am.deleted_at is null))`
    : sql``;
  const locked = await tx.execute<{ author_user_id: string; caption: string }>(sql`
    select p.author_user_id, p.caption
      from feed_posts p
     where p.id = ${postId}::uuid
       and p.deleted_at is null
       and (p.author_user_id = ${ctx.userId}::uuid ${moderatorBranch})
     for update of p`);
  const target = locked[0];
  if (!target) throw new ApiError(404, 'NOT_FOUND');

  await tx.execute(sql`
    update feed_posts
       set deleted_at = now(),
           deleted_by_user_id = ${ctx.userId}::uuid
     where id = ${postId}::uuid
       and deleted_at is null`);

  const isAuthor = target.author_user_id === ctx.userId;
  if (!isAuthor) {
    await recordModerationAction(tx, ctx, {
      action: 'post_removed',
      targetUserId: target.author_user_id,
      subjectType: 'feed_post',
      subjectId: postId,
      excerptSource: target.caption,
      reason: null,
    });
  }
  return { authorUserId: target.author_user_id, moderated: !isAuthor };
}

/** The after-commit half of a post removal: the retraction event and the ids-only log line (T-04-05). */
export function announcePostRemoved(
  ctx: RequestContext,
  postId: string,
  authorUserId: string,
  moderated: boolean,
): void {
  emit(ctx, 'post.deleted', {
    tenantId: ctx.tenantId,
    postId,
    authorUserId,
    actorUserId: ctx.userId,
    occurredAt: new Date().toISOString(),
  });

  // Ids and a flag only — never the caption (T-04-05, the MODER-03 privacy prohibition).
  log.info(
    {
      event: 'feed.post.deleted',
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId: ctx.requestId,
      postId,
      moderated,
    },
    'post soft-deleted',
  );
}

/**
 * `PUT` and `DELETE /v1/feed/posts/{postId}/pin` (12.7, PIN-04 to PIN-10, PIN-17; D-911 to D-917, D-924) — pin a post
 * of the CALLER'S OWN at the top of their profile grid, or take it down again. Idempotent in both directions: asking
 * for the state the post is already in answers 200 `{ pinned }` and writes nothing, so a repeat never moves the
 * stored pin moment.
 *
 * **TWO PREDICATES, AND NEITHER IS A ROLE CHECK — the `updatePost` warning, restated.** `author_user_id = ctx.userId`
 * and `deleted_at is null` sit in the locked select AND in the write. The route's `requirePermission('feed.post.manage')`
 * only says "this role may manage posts"; a second `admin_tenant` holds it and must still not pin a colleague's post,
 * and a moderator holds `moderation.manage` and must not pin a member's. Zero rows is ONE bare 404 with no `details`
 * for every miss (someone else's post, unknown, another tenant's by RLS, deleted, not on the author's grid), so
 * nobody can probe existence.
 *
 * **Lock, then count, then write, in ONE transaction** (the `assertWithinMemberLimit` shape of the communities
 * module). `pg_advisory_xact_lock` is TRANSACTION-scoped on purpose: it is released at commit or rollback, so it is
 * safe through the Supavisor transaction pooler and under `set local role authenticated`; a session-level lock would
 * survive on a pooled connection and is forbidden. The key is tenant plus author, so two authors never block each
 * other and N+1 parallel pins by one author leave exactly three.
 *
 * Order inside the transaction matters. (1) The lock. (2) The target, `for update of p`, returning whether it is
 * pinned and whether it is pinnable. (3) The already-in-state answer, BEFORE the limit, so re-pinning at the limit
 * still answers 200. (4) A NEW pin must be pinnable, else the same bare 404. (5) A NEW pin must fit under
 * `FEED_MAX_PINNED_POSTS`, counted over what THE AUTHOR'S grid lists (D-917): a deleted post frees its slot with no
 * job. The limit refusal is reached only after the target proved to be the caller's own pinnable post, so it is no
 * existence oracle. (6) The write.
 *
 * A-UI-14, decided: a pinned post in a community later locked for its author is NOT pinnable, does NOT count (the count
 * lists only what the author's grid lists), is not shown in the grid, and is never counted. The unpin is answered only
 * for the one post of a locked community that the restrictive `feed_posts_community_gate` SELECT policy keeps visible
 * (the community's newest post, the "sample"); every other post of a locked community is hidden from its author too,
 * so the `for update` read finds nothing and the unpin is the bare 404 until the lock lifts (it is not listed and holds
 * no slot meanwhile). A fourth listed pin may briefly exist when access returns; the grid does not clamp the pinned
 * branch, so none vanishes.
 *
 * The write names the pin column ONLY: the edit marker is never touched (pinning must not show "editado"), no event
 * is emitted (nothing consumes one) and no moderation row is written.
 */
export async function setPostPinned(
  ctx: RequestContext,
  postId: string,
  pin: boolean,
): Promise<FeedPinResult> {
  // Read before the transaction opens (the one-connection rule). The route already answers 403 for a member while
  // `social` is off, because the permission is not composed then; this is the defensive twin.
  if (ctx.role === 'member' && !(await moduleFlags.isEnabled(ctx, 'social'))) {
    throw new ApiError(404, 'MODULE_DISABLED');
  }
  const communitiesEnabled = await moduleFlags.isEnabled(ctx, 'communities');

  const result = await withTenantTx(ctx, async (tx) => {
    await tx.execute(sql`
      select pg_advisory_xact_lock(
        hashtextextended('feed:pin:' || ${ctx.tenantId}::text || ':' || ${ctx.userId}::text, 0))`);

    const locked = await tx.execute<{ pinned: boolean; pinnable: boolean }>(sql`
      select (p.pinned_at is not null) as pinned,
             ((c.deleted_at is null) and ${pinnableAsAuthor({
               authorUserId: ctx.userId,
               communitiesEnabled,
             })}) as pinnable
        from feed_posts p
        join memberships ms on ms.user_id = p.author_user_id
        left join public.communities c
               on c.id = p.community_id and c.tenant_id = p.tenant_id
       where p.id = ${postId}::uuid
         and p.author_user_id = ${ctx.userId}::uuid
         and p.deleted_at is null
       limit 1
         for update of p`);
    const target = locked[0];
    if (!target) throw new ApiError(404, 'NOT_FOUND');

    if (target.pinned === pin) return { pinned: pin };

    if (pin) {
      if (target.pinnable !== true) throw new ApiError(404, 'NOT_FOUND');

      const held = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n
          from feed_posts p
          join memberships ms on ms.user_id = p.author_user_id
          left join public.communities c
                 on c.id = p.community_id and c.tenant_id = p.tenant_id
         where p.pinned_at is not null and p.deleted_at is null and c.deleted_at is null
           ${NOT_BLOCKED_AUTHOR}
           ${authorGridPredicate({
             authorUserId: ctx.userId,
             viewerIsAuthor: true,
             canModerate: false,
             communitiesEnabled,
           })}`);
      if ((held[0]?.n ?? 0) >= FEED_MAX_PINNED_POSTS) {
        throw new ApiError(400, 'VALIDATION_FAILED', {
          pin: FEED_PIN_LIMIT_REACHED,
          limit: FEED_MAX_PINNED_POSTS,
        });
      }
    }

    const written = await tx.execute<{ id: string }>(sql`
      update feed_posts
         set pinned_at = ${pin ? sql`clock_timestamp()` : sql`null`}
       where id = ${postId}::uuid
         and author_user_id = ${ctx.userId}::uuid
         and deleted_at is null
      returning id`);
    if (!written[0]) throw new ApiError(404, 'NOT_FOUND');
    return { pinned: pin };
  });

  // Ids and a boolean only, never a caption (T-12.7-12).
  log.info(
    {
      event: pin ? 'feed.post.pinned' : 'feed.post.unpinned',
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId: ctx.requestId,
      postId,
      pinned: result.pinned,
    },
    pin ? 'post pinned' : 'post unpinned',
  );

  return result;
}

/* ── Interactions: likes, comments, replies (FEED-04, FEED-05, FEED-06) ────────────────────────── */

/**
 * COUNTERS ARE NOT WRITTEN HERE. `feed_posts.like_count`, `feed_posts.comment_count` and
 * `feed_comments.like_count` are owned exclusively by the triggers in `*_feed_counters.sql`; every
 * function below READS them back inside the same transaction that wrote the row. If a reviewer ever
 * finds an assignment to one of those columns in this file, it is a bug: two statements that must
 * both succeed will eventually not, and the counter drifts from the rows it summarises.
 */

/** One hydrated row of the comment projection — the `FeedRow` discipline, restated for comments. */
type CommentRow = {
  id: string;
  created_at: string;
  body: string;
  like_count: number;
  viewer_liked: boolean;
  reply_count: number;
  depth: number;
  author_user_id: string;
  /** UI-D-24 — true when the author's membership is gone or soft-deleted. See `commentProjection`. */
  author_removed: boolean;
  /** All three are NULL exactly when `author_removed` is true, and never otherwise. */
  membership_id: string | null;
  display_name: string | null;
  avatar_asset_id: string | null;
  /** 13-14 (D-616): the author's role, NULL exactly when `author_removed`; feeds `canBlock`, never sent as is. */
  author_role: string | null;
};

/**
 * THE comment projection, shared by the root list, the reply list and the create read-back.
 *
 * `viewer_liked` is a LEFT JOIN in this same statement (bounded to one row by
 * `feed_likes_comment_uq`) and `reply_count` is a correlated count over the LIVE replies — both
 * hydrated rather than fetched per row, so a comment page is ONE statement however long it is.
 * Ends without a `where`, so each caller appends its own predicate and ordering.
 *
 * THE AUTHOR JOIN IS A LEFT JOIN, AND THAT IS LOAD-BEARING (UI-D-24). An INNER join here would
 * DROP the whole row the moment the author's membership is soft-deleted — which would orphan every
 * reply written under that root (they hang off `parent_id`, not off the author) and would leave the
 * trigger-maintained `feed_posts.comment_count` describing a comment nobody can see. The row
 * therefore survives the person: the body, the timestamp, the like count and the replies are all
 * still returned, and `author_removed` is the flag the client turns into the "Membro removido"
 * label from the catalog — the copy stays in ONE place, never in this file.
 *
 * The membership lifecycle predicate rides the JOIN condition (`ms.deleted_at is null`, the same
 * rule `membershipOfRecord` applies and the same one the members directory applies), so a removed
 * author yields `ms.id is null` and therefore a null `membership_id`, `display_name` AND
 * `avatar_asset_id` in one step: there is no code path that can hand the client a removed member's
 * name, and none that can reconstruct a profile link for them (T-04-45).
 */
const commentProjection = (viewerUserId: string) => sql`
    select c.id,
           to_char(c.created_at at time zone 'utc', ${ISO_MICROSECONDS}) as created_at,
           c.body,
           c.like_count,
           (cl.id is not null) as viewer_liked,
           (
             select count(*)::int from feed_comments r
              where r.parent_id = c.id and r.deleted_at is null
           ) as reply_count,
           c.depth,
           c.author_user_id,
           (ms.id is null) as author_removed,
           ms.id as membership_id,
           mp.display_name,
           mp.avatar_asset_id,
           ms.role as author_role
      from feed_comments c
      left join memberships ms on ms.user_id = c.author_user_id and ms.deleted_at is null
      left join member_profiles mp on mp.membership_id = ms.id
      left join feed_likes cl on cl.comment_id = c.id and cl.user_id = ${viewerUserId}::uuid`;

/**
 * What one viewer may do with the removal control (08-01, UI-D-276, T-04-44) — derived HERE, on the
 * server, so the web never compares ids: the author's own row is `'own'`; someone else's row is
 * `'moderation'` exactly when the caller holds `moderation.manage` (read by the ROUTE before the
 * service opens its transaction); anything else is `null`. The delete itself re-decides the same
 * question under a row lock, so this value is a convenience, never the authority.
 */
/** 13-14 (D-616): the comment reads' form of `NOT_BLOCKED_AUTHOR` (the alias there is `p`, here it is `c`). */
const NOT_BLOCKED_COMMENT_AUTHOR = sql`and not app.is_blocked_by_viewer(c.author_user_id)`;

const removalFor = (
  row: CommentRow,
  viewerUserId: string,
  canModerate: boolean,
): 'own' | 'moderation' | null =>
  row.author_user_id === viewerUserId ? 'own' : canModerate ? 'moderation' : null;

/**
 * Row → published contract. `isReply` is `depth = 1` — the RENDERED half of the one-level cap
 * (D-60: a reply shows no "Responder" and no replies toggle), read from the same column the
 * database enforces the cap with, so the UI and the constraint can never disagree.
 */
const toComment = (
  row: CommentRow,
  viewerUserId: string,
  canModerate: boolean,
  viewerIsMember = false,
): FeedComment => ({
  id: row.id,
  createdAt: row.created_at,
  body: row.body,
  // UI-D-24: `authorRemoved` and the three nulls move together, because the projection's LEFT JOIN
  // produces them together. The client reads the flag and substitutes the catalog's fixed label —
  // nothing here invents a display name, so a removed member cannot be named by any response.
  authorRemoved: row.author_removed,
  author: {
    membershipId: row.membership_id,
    displayName: row.display_name,
    avatarAssetId: row.avatar_asset_id,
  },
  likeCount: row.like_count,
  viewerLiked: row.viewer_liked,
  replyCount: row.reply_count,
  isReply: row.depth === 1,
  canDelete: removalFor(row, viewerUserId, canModerate) !== null,
  removal: removalFor(row, viewerUserId, canModerate),
  ...reportRiders(row.author_user_id, row.author_role, viewerUserId, viewerIsMember),
});

/**
 * The two constraint names that mean "you tried to build a second reply level", and nothing else.
 *
 * Naming them individually is the point: an unrelated integrity error must still surface as a 500
 * rather than being mistranslated into a 400 the client would act on. `feed_comments_parent_fk`
 * raises `23503` (the parent is a reply, so `(id, 0)` does not exist); the shape check raises
 * `23514` (a row lying about `depth`/`parent_depth`).
 */
const REPLY_DEPTH_CONSTRAINTS = new Set([
  'feed_comments_parent_fk',
  'feed_comments_parent_shape_chk',
]);

/**
 * The two constraint names that mean "you tried to like a STORY comment" (STORY-05, 05-07), and
 * nothing else. Same discipline as above: naming them individually is what keeps an unrelated
 * integrity error a 500 instead of a 400 the client would act on.
 *
 * `feed_likes_comment_kind_chk` raises `23514` when the row names the target honestly; the composite
 * `feed_likes_comment_fk` raises `23503` when it lies, because `(comment, 'post')` does not exist
 * for a comment whose generated `target_kind` is `'story'`. Both are the DATABASE refusing — this
 * file never reads the parent comment's target to decide.
 */
const STORY_COMMENT_LIKE_CONSTRAINTS = new Set([
  'feed_likes_comment_kind_chk',
  'feed_likes_comment_fk',
]);

/**
 * Postgres `23503`/`23514` on one of a named set of constraints, possibly wrapped by drizzle's
 * `DrizzleQueryError` — the cause chain is walked exactly as `isUniqueViolation` does for 02-05's
 * duplicate-slug mapping (`packages/core/server/platform/tenants.ts`), with a `seen` set so a
 * self-referential `cause` cannot loop.
 */
function isConstraintViolation(error: unknown, constraints: ReadonlySet<string>): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const e = current as { code?: unknown; constraint_name?: unknown; cause?: unknown };
    if (e.code === '23503' || e.code === '23514') {
      const name = typeof e.constraint_name === 'string' ? e.constraint_name : '';
      return constraints.has(name);
    }
    current = e.cause;
  }
  return false;
}

/** A reply that tried to become a second level — the Phase 4 rule, unchanged by 05-07. */
function isReplyDepthViolation(error: unknown): boolean {
  return isConstraintViolation(error, REPLY_DEPTH_CONSTRAINTS);
}

/** A like that named a STORY comment — refused by the CHECK if honest, by the FK if lying. */
function isStoryCommentLikeViolation(error: unknown): boolean {
  return isConstraintViolation(error, STORY_COMMENT_LIKE_CONSTRAINTS);
}

/**
 * 08.2 (D-356, STORE-15; RESEARCH Pattern 3) + 09-05 (D-469) — the interaction guard, inside the
 * caller's own `withTenantTx`, run BEFORE any read or write of the route (P58). ONE statement on the
 * hot path, for an organization post and for a member post alike (the detail budget stays at three):
 *
 *  1. a row in a community locked for the caller (only the SAMPLE can be one, RLS hides the rest) →
 *     403 `FORBIDDEN { access: 'community_locked' }`: the post is readable, never interactive;
 *  2. no row → the miss is told apart by two definers, each asked ONLY on a miss:
 *     a. `app.feed_locked_post_community` (the `getPost` definer): a live post of this tenant HIDDEN by
 *        the store gate → the same 403 `community_locked` (08.2 review WR-02), so a member who lost
 *        access mid-session gets the lock reaction and the refresh, not a generic error;
 *     b. `app.feed_social_locked_author` (09-05, D-469): a live followers-only post of a live author
 *        the caller does not follow, asked by a `member` → 403 `FORBIDDEN { access: 'follow_required' }`
 *        with NO author (a refusal mid-session is a reaction, not a screen: UI-D-500).
 *     Only `{ access }` is answered, less than `getPost`'s accepted same-tenant disclosure (T-08.2-09,
 *     T-09-15). Every other miss (unknown, foreign, removed, blocked author, `social` off, a real
 *     support user) stays the bare 404 (D-23).
 *
 * The same member predicate as the detail read (`memberPostVisible`) rides the `where`, so the guard
 * agrees with `getPost` for a moderator: `canModerate` (read by the ROUTE before the transaction,
 * T-08-08) adds the author's live membership to this ONE statement as a `left join`, and nothing at
 * all for everyone else.
 *
 * 11.1-08 (D-888, D-891): the optional `action` (`'like'` for a like, an unlike and a comment heart, `'comment'` for a
 * comment or a reply) adds ONE more test, AFTER the locked one and only for a post the lane reads: the post's community in
 * `app.community_action_denied_ids(action)` is a BARE `403 FORBIDDEN` with no `details`, so a screen that forgot the
 * `community.actions` fact still cannot write. The fixed order is `community_locked`, then the hidden-post 404 or
 * `follow_required`, then this bare 403: a request failing two ways answers deterministically, and a foreign or missing
 * post is a 404, never a 403. `listComments` passes no action, so reading is never reduced (UI-D-890).
 *
 * The restrictive `feed_likes_community_gate` insert check, `feed_comments_community_gate` and the
 * social gate's inheritance (`feed_posts_social_gate` through the inner `exists` of comments and
 * likes) are the structural backstop for a route that forgot this call, and for a link that commits
 * between this statement and the write (P60).
 */
async function assertPostInteractive(
  tx: Tx,
  postId: string,
  opts: { canModerate: boolean },
  action?: 'like' | 'comment',
): Promise<void> {
  // 11.1-08 (D-888): with an `action`, the SAME statement also answers whether this caller's product grants lack it in the
  // post's community (`app.community_action_denied_ids`, the list the database gates read: ONE definition). Without an
  // action the column is a constant false, so reading (`listComments`) is never reduced (UI-D-890).
  const deniedColumn =
    action === undefined
      ? sql`false`
      : sql`(p.community_id is not null and p.community_id = any (${deniedCommunityIds(action)}))`;
  const rows = await tx.execute<{ locked: boolean; denied: boolean }>(sql`
    select (p.community_id is not null and p.community_id = any (${LOCKED_COMMUNITY_IDS})) as locked,
           ${deniedColumn} as denied
      from feed_posts p
      ${
        opts.canModerate
          ? sql`left join memberships ms on ms.user_id = p.author_user_id and ms.tenant_id = p.tenant_id`
          : sql``
      }
     where p.id = ${postId}::uuid and p.deleted_at is null
       and ${memberPostVisible(opts.canModerate, true)}`);
  const row = rows[0];
  if (row?.locked) throw new ApiError(403, 'FORBIDDEN', { access: COMMUNITY_LOCKED });
  // D-888: AFTER the locked test (a locked member keeps its own code) and only for a post the lane reads (a foreign or
  // missing one falls through to the 404 below, so the refusal is never an existence oracle). BARE: no `details`, nothing
  // that names a product, a flag or a community, and the same bytes for a missing flag and a revoked entitlement.
  if (row?.denied) throw new ApiError(403, 'FORBIDDEN');
  if (row) return;
  const hidden = await tx.execute<{ community_id: string | null }>(sql`
    select app.feed_locked_post_community(${postId}::uuid) as community_id`);
  if (hidden[0]?.community_id) throw new ApiError(403, 'FORBIDDEN', { access: COMMUNITY_LOCKED });
  const social = await tx.execute<{ author_user_id: string | null }>(sql`
    select app.feed_social_locked_author(${postId}::uuid) as author_user_id`);
  if (social[0]?.author_user_id) throw new ApiError(403, 'FORBIDDEN', { access: FOLLOW_REQUIRED });
  throw new ApiError(404, 'NOT_FOUND');
}

/**
 * 11.1-08 (D-888, D-891): the comment-id routes' version of the denied test. A comment heart follows the SAME `like` flag as
 * a post like, but the comment routes have no post guard, so ONE pre-read of the comment's post community asks the same
 * list (`app.community_action_denied_ids('like')`). The inner join to `feed_posts` is the point: a STORY comment has no
 * post, so it yields no row, skips the test and reaches the database constraint's own 400 `story_comment_not_likeable`; a
 * comment the lane cannot read yields no row either and keeps the 404 or `follow_required` of the existing read-back. The
 * refusal is the bare 403, never a body that names a product, a flag or a community.
 */
async function assertCommentLikeAllowed(tx: Tx, commentId: string): Promise<void> {
  const rows = await tx.execute<{ denied: boolean }>(sql`
    select (p.community_id is not null and p.community_id = any (${deniedCommunityIds('like')})) as denied
      from feed_comments c
      join feed_posts p on p.id = c.post_id
     where c.id = ${commentId}::uuid and c.deleted_at is null`);
  if (rows[0]?.denied) throw new ApiError(403, 'FORBIDDEN');
}

/**
 * 09-05 (D-469, UI-D-500) — the comment-id routes' version of the same miss: the comment is not
 * visible to the caller, so ask `app.feed_social_locked_comment` whether it belongs to a followers-only
 * post the caller may not read. True is the 403 `follow_required` (no author); false is the bare 404.
 * Called ONLY after the route's own lookup found nothing, so the hit path costs no extra statement.
 */
async function refuseHiddenComment(tx: Tx, commentId: string): Promise<never> {
  const hidden = await tx.execute<{ locked: boolean }>(sql`
    select app.feed_social_locked_comment(${commentId}::uuid) as locked`);
  if (hidden[0]?.locked) throw new ApiError(403, 'FORBIDDEN', { access: FOLLOW_REQUIRED });
  throw new ApiError(404, 'NOT_FOUND');
}

/** The post's counter and its author, read back inside the writing transaction. */
type PostCounterRow = { like_count: number; author_user_id: string };
/** The comment's counter and its author, read back inside the writing transaction. */
type CommentCounterRow = { like_count: number; author_user_id: string };

/**
 * `POST /v1/feed/posts/{postId}/like` (FEED-04) — an IDEMPOTENT toggle, not a create.
 *
 * The partial unique index `feed_likes_post_uq` is the arbiter: `on conflict … do nothing` means a
 * double-tap, a retried request and five concurrent requests all leave exactly ONE row, fire the
 * counter trigger exactly ONCE and change no counter thereafter. There is no read-then-write window
 * in this function, so there is nothing to lose a race with.
 *
 * It answers 200 with the CURRENT `{ liked, likeCount }` every time — **never 409**. A conflict
 * status would surface as an error toast on every double-tap gesture, which is exactly what the
 * requirement's "idempotent toggle" forbids.
 *
 * An unknown id, another tenant's id and a removed post are ONE branch: a bare 404 (T-04-21).
 */
export async function likePost(
  ctx: RequestContext,
  postId: string,
  opts: { canModerate: boolean } = { canModerate: false },
) {
  const { likeCount, authorUserId } = await withTenantTx(ctx, async (tx) => {
    // 08.2: 403 community_locked on the sample or a hidden post, 404 on any other miss, before
    // the insert (P58, WR-02).
    await assertPostInteractive(tx, postId, opts, 'like');
    // The insert SELECTS the post rather than trusting the path parameter, so a like can only ever
    // name a row this lane can see and that is not soft-deleted.
    await tx.execute(sql`
      insert into feed_likes (tenant_id, user_id, post_id)
      select ${ctx.tenantId}::uuid, ${ctx.userId}::uuid, p.id
        from feed_posts p
       where p.id = ${postId}::uuid and p.deleted_at is null
      on conflict (user_id, post_id) where post_id is not null do nothing`);

    const rows = await tx.execute<PostCounterRow>(sql`
      select p.like_count, p.author_user_id
        from feed_posts p
       where p.id = ${postId}::uuid and p.deleted_at is null`);
    const row = rows[0];
    if (!row) throw new ApiError(404, 'NOT_FOUND');
    return { likeCount: row.like_count, authorUserId: row.author_user_id };
  }).catch(refuseMemberPrivilege(ctx));

  emit(ctx, 'post.liked', {
    tenantId: ctx.tenantId,
    postId,
    postAuthorUserId: authorUserId,
    actorUserId: ctx.userId,
  });

  return { liked: true, likeCount } satisfies LikeResult;
}

/**
 * `DELETE /v1/feed/posts/{postId}/like` — the other half of the toggle, equally idempotent.
 *
 * Unliking something never liked is a successful NO-OP: 200 with the current count, and **no
 * event**, because nothing happened. Only a delete that actually removed a row is worth telling
 * Phase 7 about.
 */
export async function unlikePost(
  ctx: RequestContext,
  postId: string,
  opts: { canModerate: boolean } = { canModerate: false },
) {
  const { likeCount, authorUserId, removed } = await withTenantTx(ctx, async (tx) => {
    // 08.2: refused BEFORE the delete (P58, P59): a like the member placed before the community was
    // locked stays exactly as it was, and the counter does not move.
    await assertPostInteractive(tx, postId, opts, 'like');
    const deleted = await tx.execute<{ id: string }>(sql`
      delete from feed_likes
       where user_id = ${ctx.userId}::uuid and post_id = ${postId}::uuid
      returning id`);

    const rows = await tx.execute<PostCounterRow>(sql`
      select p.like_count, p.author_user_id
        from feed_posts p
       where p.id = ${postId}::uuid and p.deleted_at is null`);
    const row = rows[0];
    if (!row) throw new ApiError(404, 'NOT_FOUND');
    return {
      likeCount: row.like_count,
      authorUserId: row.author_user_id,
      removed: deleted.length > 0,
    };
  });

  if (removed) {
    emit(ctx, 'post.unliked', {
      tenantId: ctx.tenantId,
      postId,
      postAuthorUserId: authorUserId,
      actorUserId: ctx.userId,
    });
  }

  return { liked: false, likeCount } satisfies LikeResult;
}

/**
 * `POST /v1/feed/comments/{commentId}/like` (FEED-06) — the SAME table and the SAME toggle as a
 * post, arbitrated by `feed_likes_comment_uq`. A reply is a comment, so liking one takes this exact
 * path with no special case.
 *
 * **STORY-05's second half is refused HERE, by the database, on this exact statement (05-07).**
 * `comment_target_kind` is the LITERAL `'post'`, never `c.target_kind`: a like that names a STORY
 * comment therefore asks `feed_likes_comment_fk` for a `(comment, 'post')` pair that does not exist
 * and gets `23503`, which this function turns into `400 VALIDATION_FAILED
 * { like: 'story_comment_not_likeable' }`. There is no `if (comment.storyId) throw` anywhere in
 * this file, and adding one would be the bug — it would keep the suite green with the constraint
 * missing, and it would be a read-then-write two concurrent requests could both pass.
 */
export async function likeComment(ctx: RequestContext, commentId: string) {
  const { likeCount, authorUserId } = await withTenantTx(ctx, async (tx) => {
    // 08.2 (D-356): no LOCKED guard needed. A comment of a locked community's post is invisible under the
    // restrictive `feed_comments_community_gate`, so the insert selects nothing and the read-back
    // below answers the bare 404; `feed_likes_community_gate` refuses the row even if it got here.
    // 11.1-08 (D-888): the DENIED test needs its own pre-read, before the write.
    await assertCommentLikeAllowed(tx, commentId);
    try {
      await tx.execute(sql`
        insert into feed_likes (tenant_id, user_id, comment_id, comment_target_kind)
        select ${ctx.tenantId}::uuid, ${ctx.userId}::uuid, c.id, 'post'
          from feed_comments c
         where c.id = ${commentId}::uuid and c.deleted_at is null
        on conflict (user_id, comment_id) where comment_id is not null do nothing`);
    } catch (error) {
      if (isStoryCommentLikeViolation(error)) {
        throw new ApiError(400, 'VALIDATION_FAILED', { like: 'story_comment_not_likeable' });
      }
      throw error;
    }

    const rows = await tx.execute<CommentCounterRow>(sql`
      select c.like_count, c.author_user_id
        from feed_comments c
       where c.id = ${commentId}::uuid and c.deleted_at is null`);
    const row = rows[0];
    // 09-05 (D-469): a comment the lane cannot see is the 403 `follow_required` when it belongs to a
    // followers-only post the caller may not read, else the bare 404. The throw rolls the insert back.
    if (!row) return refuseHiddenComment(tx, commentId);
    return { likeCount: row.like_count, authorUserId: row.author_user_id };
  }).catch(refuseMemberPrivilege(ctx));

  emit(ctx, 'comment.liked', {
    tenantId: ctx.tenantId,
    commentId,
    commentAuthorUserId: authorUserId,
    actorUserId: ctx.userId,
  });

  return { liked: true, likeCount } satisfies LikeResult;
}

/** `DELETE /v1/feed/comments/{commentId}/like` — `unlikePost`'s shape against `comment_id`. */
export async function unlikeComment(ctx: RequestContext, commentId: string) {
  const { likeCount, authorUserId, removed } = await withTenantTx(ctx, async (tx) => {
    // 08.2 (D-356): a comment of a locked community's post is invisible under
    // `feed_comments_community_gate`, so the read-back below answers the bare 404 and the transaction
    // rolls the delete back with it. 11.1-08 (D-888): a buyer who lost `like` is refused first, the heart stays.
    await assertCommentLikeAllowed(tx, commentId);
    const deleted = await tx.execute<{ id: string }>(sql`
      delete from feed_likes
       where user_id = ${ctx.userId}::uuid and comment_id = ${commentId}::uuid
      returning id`);

    const rows = await tx.execute<CommentCounterRow>(sql`
      select c.like_count, c.author_user_id
        from feed_comments c
       where c.id = ${commentId}::uuid and c.deleted_at is null`);
    const row = rows[0];
    // 09-05 (D-469): the same refusal as `likeComment`; the throw rolls the delete back.
    if (!row) return refuseHiddenComment(tx, commentId);
    return {
      likeCount: row.like_count,
      authorUserId: row.author_user_id,
      removed: deleted.length > 0,
    };
  });

  if (removed) {
    emit(ctx, 'comment.unliked', {
      tenantId: ctx.tenantId,
      commentId,
      commentAuthorUserId: authorUserId,
      actorUserId: ctx.userId,
    });
  }

  return { liked: false, likeCount } satisfies LikeResult;
}

/**
 * `POST /v1/feed/posts/{postId}/comments` (FEED-05).
 *
 * **The one-level cap is the DATABASE's answer, translated — never pre-empted.** There is no
 * `if (parent.parentId) throw` anywhere in this file: an application check is a read-then-write
 * that two concurrent inserts can both pass, and it would keep a test suite green while the
 * constraint was missing. A reply is inserted with `depth 1, parent_depth 0` and the composite
 * foreign key decides whether a row with that `(id, depth)` pair exists. When it does not — because
 * the named parent is itself a reply — Postgres raises `23503` and this function turns it into
 * `400 VALIDATION_FAILED { comment: 'reply_depth_exceeded' }`.
 *
 * The reply insert SELECTS its parent through the post (`c.post_id = p.id`), so a `parentId` that
 * names a live comment on a DIFFERENT post selects nothing and takes the same bare 404 as an
 * unknown post — never a created row hanging under a parent from another thread.
 */
export async function createComment(
  ctx: RequestContext,
  postId: string,
  input: CreateComment,
  opts: { canModerate: boolean } = { canModerate: false },
): Promise<FeedComment> {
  const parentId = input.parentId ?? null;

  const created = await withTenantTx(ctx, async (tx) => {
    // 08.2: 403 community_locked on the sample or a hidden post, 404 on any other miss, before
    // the insert (P58, WR-02).
    await assertPostInteractive(tx, postId, opts, 'comment');
    let inserted: { id: string }[];
    try {
      inserted =
        parentId === null
          ? await tx.execute<{ id: string }>(sql`
              insert into feed_comments (tenant_id, post_id, author_user_id, body, depth, parent_id, parent_depth, parent_target_kind)
              select ${ctx.tenantId}::uuid, p.id, ${ctx.userId}::uuid, ${input.body}, 0, null, null, null
                from feed_posts p
               where p.id = ${postId}::uuid and p.deleted_at is null
              returning id`)
          : // `parent_depth` is the LITERAL 0, not `c.depth`, and `parent_target_kind` is the
            // LITERAL 'post', not `c.target_kind`: naming a reply — or a STORY comment (05-07) — as
            // the parent must be refused by the foreign key rather than quietly recorded.
            await tx.execute<{ id: string }>(sql`
              insert into feed_comments (tenant_id, post_id, author_user_id, body, depth, parent_id, parent_depth, parent_target_kind)
              select ${ctx.tenantId}::uuid, p.id, ${ctx.userId}::uuid, ${input.body}, 1, c.id, 0, 'post'
                from feed_posts p
                join feed_comments c on c.post_id = p.id and c.deleted_at is null
               where p.id = ${postId}::uuid and p.deleted_at is null
                 and c.id = ${parentId}::uuid
              returning id`);
    } catch (error) {
      if (isReplyDepthViolation(error)) {
        throw new ApiError(400, 'VALIDATION_FAILED', { comment: 'reply_depth_exceeded' });
      }
      throw error;
    }

    const id = inserted[0]?.id;
    // Zero rows: the post is unknown / another tenant's / removed, or the named parent is not a
    // live comment on THIS post. One bare 404, no `details` to read (T-04-21).
    if (!id) throw new ApiError(404, 'NOT_FOUND');

    // The created comment in exactly the shape the list returns, plus the two recipient ids the
    // event needs — read here so Phase 7 never re-reads the post or the parent.
    const rows = await tx.execute<
      CommentRow & { post_author_user_id: string; parent_author_user_id: string | null }
    >(sql`
      select hydrated.*,
             p.author_user_id as post_author_user_id,
             pc.author_user_id as parent_author_user_id
        from (${commentProjection(ctx.userId)} where c.id = ${id}::uuid) hydrated
        join feed_posts p on p.id = ${postId}::uuid
        left join feed_comments pc on pc.id = ${parentId}::uuid`);
    const row = rows[0];
    if (!row) throw new ApiError(500, 'INTERNAL');
    return row;
  }).catch(refuseMemberPrivilege(ctx));

  emit(ctx, 'comment.created', {
    tenantId: ctx.tenantId,
    postId,
    commentId: created.id,
    parentCommentId: parentId,
    postAuthorUserId: created.post_author_user_id,
    parentAuthorUserId: created.parent_author_user_id,
    actorUserId: ctx.userId,
  });

  log.info(
    {
      event: 'feed.comment.created',
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId: ctx.requestId,
      postId,
      commentId: created.id,
      isReply: parentId !== null,
      bodyLength: input.body.length,
    },
    'comment created',
  );

  // The caller wrote this row, so its removal is `'own'` whatever they hold: no permission read here.
  return toComment(created, ctx.userId, false, ctx.role === 'member');
}

/**
 * `DELETE /v1/feed/comments/{commentId}` (D-61, widened by 08-01 for MODER-01) — the author removes
 * their OWN comment or reply, or a holder of `moderation.manage` removes ANYONE's.
 *
 * ONE transaction (RESEARCH Pattern 1, T-08-05):
 *  1. `select … for update` locks the live POST comment. Two moderators removing the same comment
 *     at once are serialised here: the second re-reads the row as deleted and takes the 404.
 *  2. Missing, or neither the author nor `canModerate`, is the ONE bare 404 shared with unknown,
 *     another tenant's and already-removed ids (T-04-16, T-04-21): nobody can probe existence.
 *  3. ONE statement soft-deletes the comment AND, for a root, its live replies (D-334, Pitfall 1),
 *     stamping `deleted_by_user_id` with the actor. `app.feed_comment_count()` drops the post's count
 *     by 1 + N on the `deleted_at` transition. An author deleting their own root cascades identically.
 *  4. When the actor is NOT the author it is a moderation action: the kernel writes the log row in
 *     THIS transaction (`recordModerationAction(tx, …)`), with the excerpt cut from the body read
 *     under the lock. A failed log insert rolls the removal back. A moderator removing their OWN
 *     comment is an author delete and writes no log row (Pitfall 2, MODER-03 adjacency).
 *
 * After the transaction resolves, ONE `comment.deleted` per removed id, so the existing retraction
 * takes down the "X respondeu" rows of the cascaded replies too. D-335: nothing else is sent — no
 * notification of any kind to the author, and the response does not name who removed it.
 *
 * `canModerate` is read by the ROUTE through `permissionsForRequest(ctx)` BEFORE this function opens
 * its transaction (T-08-08: on a flags-cache miss that read opens its own, and the pool is max 5).
 *
 * **Post comments only** (`post_id is not null`, 07 review B-WR-03): story comments share
 * `feed_comments`, but they are deleted through `DELETE /v1/stories/{id}/comments/{commentId}`, which
 * emits `story.comment_deleted` and so retracts the story author's `stories.story_commented` row. Here
 * a story comment id is the same bare 404 as any other miss; otherwise this route would delete it and
 * emit `comment.deleted`, whose retraction names object type `comment`, leaving the excerpt in the bell.
 *
 * Comments are NOT editable in V1 (D-61): there is no update-body path here and none in the routes.
 */
export async function deleteComment(
  ctx: RequestContext,
  commentId: string,
  opts: { canModerate: boolean },
): Promise<void> {
  const { removedIds, moderated } = await withTenantTx(ctx, (tx) =>
    deleteCommentInTx(tx, ctx, commentId, opts),
  );
  announceCommentRemoved(ctx, commentId, removedIds, moderated);
}

/**
 * The body of `deleteComment`, run in the CALLER's tenant transaction (13-14, D-616): a report's `remove_content`
 * resolution runs this in the SAME transaction as the report's resolution, so the removal, its `comment_removed`
 * log row and the report's new state commit together or not at all. Every rule of the docblock above holds
 * unchanged; the only difference is who owns the transaction. The after-commit half (`announceCommentRemoved`) is
 * the caller's to run once the transaction has committed.
 */
export async function deleteCommentInTx(
  tx: Tx,
  ctx: RequestContext,
  commentId: string,
  opts: { canModerate: boolean },
): Promise<{ removedIds: string[]; moderated: boolean }> {
  // 08.2 (D-356): a non-staff caller's comment on a locked community's post is invisible under
  // `feed_comments_community_gate`, so this lock read misses and answers the bare 404; staff read
  // every comment (the locked set is '{}' for their claims) and moderate as before.
  const locked = await tx.execute<{ id: string; author_user_id: string; body: string }>(sql`
    select id, author_user_id, body
      from feed_comments
     where id = ${commentId}::uuid
       and post_id is not null
       and deleted_at is null
     for update`);
  const target = locked[0];
  const isAuthor = target?.author_user_id === ctx.userId;
  if (!target || (!isAuthor && !opts.canModerate)) throw new ApiError(404, 'NOT_FOUND');

  // D-334: the root and its live replies in ONE statement (a reply has none, so this is a no-op
  // widening for it). `deleted_by_user_id` names the actor on every row it took down.
  const removed = await tx.execute<{ id: string }>(sql`
    update feed_comments
       set deleted_at = now(),
           deleted_by_user_id = ${ctx.userId}::uuid
     where (id = ${commentId}::uuid or parent_id = ${commentId}::uuid)
       and post_id is not null
       and deleted_at is null
    returning id`);

  if (!isAuthor) {
    await recordModerationAction(tx, ctx, {
      action: 'comment_removed',
      targetUserId: target.author_user_id,
      subjectType: 'post_comment',
      subjectId: commentId,
      excerptSource: target.body,
      reason: null,
    });
  }
  return { removedIds: removed.map((row) => row.id), moderated: !isAuthor };
}

/** The after-commit half of a comment removal: one `comment.deleted` per removed id and the ids-only log line. */
export function announceCommentRemoved(
  ctx: RequestContext,
  commentId: string,
  removedIds: string[],
  moderated: boolean,
): void {
  for (const id of removedIds) {
    emit(ctx, 'comment.deleted', {
      tenantId: ctx.tenantId,
      commentId: id,
      actorUserId: ctx.userId,
    });
  }

  // Ids and counts only — never the body (T-04-19, the MODER-03 privacy prohibition).
  log.info(
    {
      event: 'feed.comment.deleted',
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId: ctx.requestId,
      commentId,
      removed: removedIds.length,
      moderated,
    },
    'comment soft-deleted',
  );
}

/**
 * What a report's `remove_content` resolution did (13-14, D-616):
 *  - `removed`: the post or comment was live and a holder of `moderation.manage` took it down through the SAME
 *    function the moderation routes call, with its `post_removed` / `comment_removed` log row in the caller's
 *    transaction (an administrator removing their own content is an author delete and logs nothing, as always);
 *  - `already_gone`: it was removed since the report was filed (by its author, or by another moderator), so there is
 *    nothing to take down and no second log row; the report still reads "conteúdo removido";
 *  - `not_removable`: it is live but the moderation path may not take it (an organization post written by another
 *    administrator), so the resolution is refused and the caller's transaction rolls back.
 * `afterCommit` is the event and log line half; the caller runs it once the transaction has committed.
 */
export type ReportedRemoval = {
  outcome: 'removed' | 'already_gone' | 'not_removable';
  afterCommit: () => void;
};

const NOTHING_AFTER_COMMIT = () => undefined;

/**
 * Removes the post or comment a report points at, in the CALLER's tenant transaction (13-14, D-616, T-13-33). The
 * kernel's report resolution cannot import this module, so the API tier hands it this function.
 */
export async function removeReportedContentInTx(
  tx: Tx,
  ctx: RequestContext,
  subject: { type: ReportSubjectType; id: string },
): Promise<ReportedRemoval> {
  const live =
    subject.type === 'feed_post'
      ? await tx.execute<{ one: number }>(sql`
          select 1 as one from feed_posts
           where id = ${subject.id}::uuid and deleted_at is null`)
      : await tx.execute<{ one: number }>(sql`
          select 1 as one from feed_comments
           where id = ${subject.id}::uuid and post_id is not null and deleted_at is null`);
  if (live.length === 0) return { outcome: 'already_gone', afterCommit: NOTHING_AFTER_COMMIT };

  try {
    if (subject.type === 'feed_post') {
      const done = await softDeletePostInTx(tx, ctx, subject.id, { canModerate: true });
      return {
        outcome: 'removed',
        afterCommit: () => announcePostRemoved(ctx, subject.id, done.authorUserId, done.moderated),
      };
    }
    const done = await deleteCommentInTx(tx, ctx, subject.id, { canModerate: true });
    return {
      outcome: 'removed',
      afterCommit: () => announceCommentRemoved(ctx, subject.id, done.removedIds, done.moderated),
    };
  } catch (error) {
    // The bare 404 of a live subject the moderation path may not take (nothing was written before it).
    if (error instanceof ApiError && error.status === 404) {
      return { outcome: 'not_removable', afterCommit: NOTHING_AFTER_COMMIT };
    }
    throw error;
  }
}

/**
 * `GET /v1/feed/posts/{postId}/comments` (D-62) — ROOT comments, newest first.
 *
 * Two statements, both bounded: one that decides whether this lane may see the post at all (so a
 * foreign-tenant post answers the same bare 404 the detail read gives, rather than an empty list
 * that would confirm nothing), and ONE hydrated keyset page. Replies are NOT fanned out here —
 * `reply_count` tells the UI how many there are and `listReplies` fetches them when the member taps
 * "Ver N respostas" (D-60). N roots therefore cost 1 statement, never N.
 *
 * The order is `(created_at desc, id desc)` — the exact expression
 * `feed_comments_tenant_post_root_idx` carries, tie-breaker included, so it is TOTAL.
 *
 * UI-D-24: because the shared projection reaches the author through a `left join` on `memberships`,
 * a root whose author has since been removed from the tenant STAYS on this page — with
 * `authorRemoved: true` and a null name — rather than vanishing and taking its replies with it.
 */
export async function listComments(
  ctx: RequestContext,
  postId: string,
  query: CommentsQuery,
  opts: { canModerate: boolean },
): Promise<FeedCommentPage> {
  const limit = query.limit;
  const after = decodeCursor(query.cursor);
  const afterAt = after?.n ?? null;
  const afterId = after?.id ?? null;

  const rows = await withTenantTx(ctx, async (tx) => {
    // The visibility check IS the 08.2 guard (one statement on a visible post, so the detail budget
    // stays at three): the bare 404 for an unknown, foreign or removed post; 403 community_locked on
    // the sample, whose comments are not readable (D-356) although its comment COUNT stays visible,
    // and on a post the store gate hides (WR-02).
    await assertPostInteractive(tx, postId, opts);

    // The projection's author relation is a `left join` (UI-D-24): a root whose author has since
    // been removed from the tenant is still ON this page, nameless — never silently absent from it.
    return tx.execute<CommentRow>(sql`
      ${commentProjection(ctx.userId)}
       where c.post_id = ${postId}::uuid
         and c.parent_id is null
         and c.deleted_at is null
         ${NOT_BLOCKED_COMMENT_AUTHOR}
         and (
           ${afterAt}::timestamptz is null
           or (c.created_at, c.id) < (${afterAt}::timestamptz, ${afterId}::uuid)
         )
       order by c.created_at desc, c.id desc
       limit ${limit + 1}`);
  });

  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor =
    rows.length > limit && last ? encodeCursor({ n: last.created_at, id: last.id }) : null;

  // The SHAPE only — a comment body is member content and never reaches a log line (T-04-19).
  log.info(
    {
      event: 'feed.comments.list',
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId: ctx.requestId,
      postId,
      limit,
      returned: page.length,
      hasNext: nextCursor !== null,
    },
    'comments listed',
  );

  return {
    items: page.map((row) => toComment(row, ctx.userId, opts.canModerate, ctx.role === 'member')),
    nextCursor,
  };
}

/**
 * `GET /v1/feed/comments/{commentId}/replies` (D-60, D-62) — one root's replies, OLDEST first.
 *
 * The opposite direction from the roots, which is why it is its own keyset (`>` and an ascending
 * order) over its own index, `feed_comments_tenant_parent_idx`. The two cursors are therefore NOT
 * interchangeable; feeding one to the other degrades to page 1, exactly as a tampered cursor does.
 *
 * ONE statement. Since 08.2 (D-356, T-08.2-01) a root the lane cannot SEE — unknown, foreign-tenant,
 * or a comment of a locked community's post — is ONE bare 404, so the three stay indistinguishable
 * and there is nothing here to probe with; a removed root (still visible to the root check) yields
 * the same empty page a real root with no replies yields. Before 08.2 the unknown and foreign cases
 * answered that empty page too; a locked root needed a distinct refusal that is not an empty thread.
 *
 * UI-D-24: the same `left join` on `memberships` applies to replies AND to the root they hang off,
 * which is the half that matters — a removed root author must not take live members' replies down
 * with them, and a removed replier must not take their own reply out of a thread that counts it.
 */
export async function listReplies(
  ctx: RequestContext,
  commentId: string,
  query: RepliesQuery,
  opts: { canModerate: boolean },
): Promise<FeedCommentPage> {
  const limit = query.limit;
  const after = decodeCursor(query.cursor);
  const afterAt = after?.n ?? null;
  const afterId = after?.id ?? null;

  const rows = await withTenantTx(ctx, async (tx) => {
    // 08.2 (D-356, T-08.2-01; RESEARCH Consumer Map C9): the ROOT is resolved with its post in the
    // SAME statement as the page (so a tap still costs ONE statement, FEED_REPLIES_STATEMENT_BUDGET).
    // A root the lane cannot see — unknown, foreign, or a comment of a locked community's post, which
    // `feed_comments_community_gate` hides — is the bare 404; the explicit lock test on its post is
    // the service half of the same rule. A removed root stays visible to this check (its page is
    // simply empty), as before.
    //
    // Same `left join` (UI-D-24), and it matters on BOTH ends of a thread: a removed root author
    // must not take live members' replies down with them, and a removed replier must not take their
    // own reply out of a thread whose `reply_count` still counts the row.
    const found = await tx.execute<{ root_visible: boolean } & ({ id: null } | CommentRow)>(sql`
      select exists (
               select 1
                 from feed_comments r
                 left join feed_posts rp on rp.id = r.post_id
                where r.id = ${commentId}::uuid
                  and not (rp.community_id is not null
                           and rp.community_id = any (${LOCKED_COMMUNITY_IDS}))
             ) as root_visible,
             page.*
        from (values (1)) as one (x)
        left join lateral (
          ${commentProjection(ctx.userId)}
           where c.parent_id = ${commentId}::uuid
             and c.deleted_at is null
             ${NOT_BLOCKED_COMMENT_AUTHOR}
             and (
               ${afterAt}::timestamptz is null
               or (c.created_at, c.id) > (${afterAt}::timestamptz, ${afterId}::uuid)
             )
           order by c.created_at asc, c.id asc
           limit ${limit + 1}
        ) page on true
       order by page.created_at collate "C" asc, page.id asc`);
    // 09-05 (D-469): a root the lane cannot see is the 403 `follow_required` when it hangs off a
    // followers-only post the caller may not read; the extra statement is paid on the miss only.
    if (!found[0]?.root_visible) return refuseHiddenComment(tx, commentId);
    return found.filter((row): row is { root_visible: boolean } & CommentRow => row.id !== null);
  });

  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor =
    rows.length > limit && last ? encodeCursor({ n: last.created_at, id: last.id }) : null;

  log.info(
    {
      event: 'feed.replies.list',
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId: ctx.requestId,
      commentId,
      limit,
      returned: page.length,
      hasNext: nextCursor !== null,
    },
    'replies listed',
  );

  return {
    items: page.map((row) => toComment(row, ctx.userId, opts.canModerate, ctx.role === 'member')),
    nextCursor,
  };
}

/**
 * `GET /v1/feed/comments/{commentId}/thread` (07-04, UI-D-254, D-232) — the ROOT thread holding one
 * live comment, for the post page's `?comentario=` highlight.
 *
 * ONE transaction, in the member's lane (RLS) with the tenant stated explicitly as well (T-07-22):
 *  1. the target must be a live POST comment (never a story comment) on a live post, else a bare
 *     404 — unknown, foreign, deleted, story and removed-post ids are indistinguishable;
 *  2. its root (itself, or `parent_id`) must be live too: a reply under a deleted root is not on the
 *     post's list either, so pinning it would show something the page otherwise hides;
 *  3. the root's live replies, oldest first (D-62), up to `COMMENT_THREAD_REPLIES_CAP`, over the same
 *     projection the lists use (UI-D-24's left join included);
 *  4. the target itself, APPENDED, when it is a reply beyond that cap — so a comment deep in a long
 *     thread is still in the answer (UI E08 long-text).
 *
 * `repliesCursor` continues the SAME replies keyset `listReplies` walks, after the last in-order
 * reply, so the list's "Ver mais respostas" pages on normally.
 */
export async function getCommentThread(
  ctx: RequestContext,
  commentId: string,
  opts: { canModerate: boolean },
): Promise<FeedCommentThread> {
  const cap = COMMENT_THREAD_REPLIES_CAP;
  const { postId, root, replies, extra } = await withTenantTx(ctx, async (tx) => {
    // 08.2 (D-356): a comment of a locked community's post is invisible under
    // `feed_comments_community_gate`, and a hidden post under `feed_posts_community_gate`, so this
    // read misses and answers the bare 404 with no new code.
    const targets = await tx.execute<{ post_id: string; root_id: string }>(sql`
      select c.post_id, coalesce(c.parent_id, c.id) as root_id
        from feed_comments c
        join feed_posts p on p.id = c.post_id and p.deleted_at is null
       where c.id = ${commentId}::uuid
         and c.tenant_id = ${ctx.tenantId}::uuid
         and c.post_id is not null
         and c.deleted_at is null
         ${NOT_BLOCKED_COMMENT_AUTHOR}`);
    const target = targets[0];
    if (!target) return refuseHiddenComment(tx, commentId);

    const roots = await tx.execute<CommentRow>(sql`
      ${commentProjection(ctx.userId)}
       where c.id = ${target.root_id}::uuid
         and c.tenant_id = ${ctx.tenantId}::uuid
         and c.deleted_at is null
         ${NOT_BLOCKED_COMMENT_AUTHOR}`);
    const rootRow = roots[0];
    if (!rootRow) throw new ApiError(404, 'NOT_FOUND');

    const replyRows = await tx.execute<CommentRow>(sql`
      ${commentProjection(ctx.userId)}
       where c.parent_id = ${target.root_id}::uuid
         and c.tenant_id = ${ctx.tenantId}::uuid
         and c.deleted_at is null
         ${NOT_BLOCKED_COMMENT_AUTHOR}
       order by c.created_at asc, c.id asc
       limit ${cap + 1}`);

    const inOrder = replyRows.slice(0, cap);
    let extraRow: CommentRow | null = null;
    if (target.root_id !== commentId && !inOrder.some((row) => row.id === commentId)) {
      const rows = await tx.execute<CommentRow>(sql`
        ${commentProjection(ctx.userId)}
         where c.id = ${commentId}::uuid
           and c.tenant_id = ${ctx.tenantId}::uuid
           and c.deleted_at is null`);
      extraRow = rows[0] ?? null;
    }
    return {
      postId: target.post_id,
      root: rootRow,
      replies: { rows: inOrder, hasMore: replyRows.length > cap },
      extra: extraRow,
    };
  });

  const last = replies.rows[replies.rows.length - 1];
  const repliesCursor =
    replies.hasMore && last ? encodeCursor({ n: last.created_at, id: last.id }) : null;

  // Shape only: a comment body is member content and never reaches a log line (T-04-19).
  log.info(
    {
      event: 'feed.comment.thread',
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId: ctx.requestId,
      commentId,
      replies: replies.rows.length,
      targetBeyondCap: extra !== null,
    },
    'comment thread read',
  );

  return {
    postId,
    root: toComment(root, ctx.userId, opts.canModerate, ctx.role === 'member'),
    replies: [...replies.rows, ...(extra ? [extra] : [])].map((row) =>
      toComment(row, ctx.userId, opts.canModerate, ctx.role === 'member'),
    ),
    repliesCursor,
    targetId: commentId,
  };
}

/**
 * The post-edit path's REMOVE affordance (MEDIA-04, UI-D-11), called by 04-09's edit route.
 *
 * Nulling `link_preview_id` is the WHOLE affordance: an admin may drop a resolved preview and may
 * not override it. There is no title, image or description parameter here and there must never be
 * one — letting an admin hand-write the card would turn a post into an arbitrary banner that looks
 * like it came from the linked site.
 *
 * Runs in the tenant lane, so a post id from another tenant simply updates zero rows and answers
 * the same 404 an unknown id gets — there is nothing here that compares tenant ids (FEED-07).
 */
export async function setPostLinkPreview(
  ctx: RequestContext,
  postId: string,
  linkPreviewId: string | null,
): Promise<void> {
  const rows = await withTenantTx(ctx, (tx) =>
    tx.execute<{ id: string }>(sql`
      update feed_posts
         set link_preview_id = ${linkPreviewId}::uuid,
             edited_at = now()
       where id = ${postId}::uuid
         and deleted_at is null
     returning id`),
  );
  if (rows.length === 0) throw new ApiError(404, 'NOT_FOUND');

  log.info(
    {
      event: 'feed.post.link_preview_set',
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId: ctx.requestId,
      postId,
      cleared: linkPreviewId === null,
    },
    'post link preview set',
  );
}
