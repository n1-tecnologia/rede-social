import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import type { AppEnv } from '@rede-social/core/server/auth/context';
import { requireAuth } from '@rede-social/core/server/auth/require-auth';
import { ApiError } from '@rede-social/core/server/http/api-error';
import { moduleFlags } from '@rede-social/core/server/modules/flags-cache';
import { requireModule } from '@rede-social/core/server/modules/require-module';
import {
  permissionsForRequest,
  requirePermission,
} from '@rede-social/core/server/rbac/permissions';
import {
  commentPageSchema,
  commentSchema,
  commentsQuerySchema,
  commentThreadSchema,
  createCommentSchema,
  createPostSchema,
  FEED_COMMUNITY_ISSUES,
  FEED_MEDIA_ISSUES,
  feedAuthorCountSchema,
  feedAuthorParamsSchema,
  feedPageSchema,
  feedPinResultSchema,
  feedPostSchema,
  feedQuerySchema,
  likeResultSchema,
  repliesQuerySchema,
  updatePostSchema,
  videoCommunitiesSchema,
} from '../contracts/index';
import {
  countAuthorPosts,
  createComment,
  createPost,
  deleteComment,
  getCommentThread,
  getPost,
  likeComment,
  likePost,
  listAuthorFeed,
  listComments,
  listCommunityFeed,
  listFeed,
  listReplies,
  listSearch,
  listVideoCommunities,
  setPostPinned,
  softDeletePost,
  unlikeComment,
  unlikePost,
  updatePost,
} from './service';

/**
 * The module owns its guard chain: the mount in `apps/api/src/app.ts` is a plain
 * `.route('/v1/feed', feedRoutes)` and cannot forget a guard, because they live here.
 *
 * Order is the ROLE-06 order extended by one, and it matters: `requireAuth` (401 without a session)
 * -> `requireModule` (404 when the tenant does not have the feed — never 403, so a member cannot
 * tell "not allowed" from "not here") -> `requirePermission` on the write route only (403).
 *
 * The write guard is a PERMISSION, never `requireRole` (FEED-08, T-04-03): a role comparison would
 * hard-code V1's "only the admin publishes" into the route, and flipping
 * `tenant_modules['feed'].settings.postingPolicy` to `'members'` would then still need a code change.
 */
/**
 * The media refusals `createPostSchema`'s refinement raises, as a lookup. The refinement carries the
 * MACHINE CODE as its issue `message` (there is nowhere else on a Zod issue to put one), and this
 * hook lifts it to `details.media` so the web switches on the same closed vocabulary the service
 * uses when it refuses the same shape — one code per rule, whichever layer caught it.
 */
const MEDIA_ISSUE_SET: ReadonlySet<string> = new Set(FEED_MEDIA_ISSUES);

/**
 * The same lift for COMM-04's destination vocabulary. It is a SECOND set rather than one merged
 * bag because the two land on different `details` KEYS (`details.media` vs `details.community`), and
 * the web switches on each exhaustively: merging them would let a media code surface as a community
 * refusal the day someone reuses a word.
 */
const COMMUNITY_ISSUE_SET: ReadonlySet<string> = new Set(FEED_COMMUNITY_ISSUES);

const feed = new OpenAPIHono<AppEnv>({
  defaultHook: (result) => {
    if (!result.success) {
      const messages = result.error.issues.map((issue) => issue.message);
      const media = messages.find((message) => MEDIA_ISSUE_SET.has(message));
      if (media) throw new ApiError(400, 'VALIDATION_FAILED', { media });
      const community = messages.find((message) => COMMUNITY_ISSUE_SET.has(message));
      if (community) throw new ApiError(400, 'VALIDATION_FAILED', { community });
      throw new ApiError(400, 'VALIDATION_FAILED', {
        issues: result.error.issues.map((issue) => ({
          path: issue.path.map(String).join('.'),
          message: issue.message,
        })),
      });
    }
  },
});

feed.use('*', requireAuth, requireModule('feed'));

const listRoute = createRoute({
  method: 'get',
  path: '/',
  request: { query: feedQuerySchema },
  responses: {
    200: {
      description:
        "One keyset page of the tenant's feed, newest first. `nextCursor` is non-null exactly when another post exists; it is OPAQUE and must be passed back untouched.\n\nWithout `communityId` this is the MERGED feed (D-73): tenant-wide posts and community posts interleaved by `created_at desc, id desc`, with no per-source cap and no ranking. Every item carries `community` — `null` for a tenant-wide post, `{ id, name, slug }` for a community post (D-71). When the tenant does not have the `communities` module the same endpoint returns only tenant-wide posts and the community rows are untouched (D-74).\n\nWith `communityId` it is that community's own posts, same ordering and same cursor envelope (COMM-03).\n\nWith `media=video` either page is narrowed to posts whose `mediaKind` is `video` and whose video asset is `ready` — same ordering, same cursor envelope (REELS-03); a video still transcoding is absent here while the unfiltered feed lists it. Any other `media` value is a 400.\n\nWith `scope=explorar` (09-03, EXPL-02) the page is the member posts of the people the caller follows plus the caller's own, newest first; a holder of `moderation.manage` reads every live member's. It is chronological and following-only, never ranked. The ordinary feed never lists a member post, even for a follower. `scope` cannot be combined with `communityId` or `media` (400 `VALIDATION_FAILED`, `scope_conflict`). A member post carries `audience: 'followers'`; an organization post carries no `audience` key. An EMPTY first Explorar page of a non-moderator also carries `followsAnyone` (true when the caller follows at least one live member, false otherwise); the key is absent on a page with items, on a cursor page and for a moderator (09-04, UI-D-494). With `media=video` the page is Reels 'Todos': the organization's videos plus the videos of the people the caller follows and their own (D-480); a moderator sees member videos in Explorar, not here.\n\nWith `authorId` (12.6, D-898) — the `author.membershipId` every post carries — the page is that member's posts the caller may open, newest first, on the same projection, ordering expression and cursor envelope (24 per page when the web asks for it); a holder of `moderation.manage` and the author themself pass the gate, an organization post is open to every member. It is a filter, never an authorisation, and cannot be combined with `communityId`, `media` or `scope` (400 `VALIDATION_FAILED`, `author_conflict`).\n\nOrder of the author's grid (12.7, D-918, D-921): the FIRST page (no cursor) lists the author's pinned posts first, the most recently pinned first, then every other post newest first; the pinned items alone carry `pinned: true` (the pin moment is never sent), for every viewer the gate opens, and a pinned post the viewer cannot open is absent without a gap. Every later page continues the same opaque cursor over the rest. The first page holds `limit` items whenever it can; a `limit` smaller than the number of listed pinned posts returns every pinned post plus one other post (more than `limit` items), and the pages after it honour `limit` exactly. Início, Explorar, Reels and a community's page are unchanged and never carry `pinned`.\n\nWith `q` (12.8, SRCH-01) the page is the posts whose legend contains the term as a literal substring, ignoring case and accents, 3 to 80 characters after trimming, newest first on the same opaque cursor and in the same page shape (no total, no score, no match position). It is a filter and never an authorisation, and cannot be combined with `communityId`, `media`, `scope` or `authorId` (400 `VALIDATION_FAILED`, `search_conflict`). The rows are exactly the posts `GET /v1/feed/posts/{postId}` serves the same viewer, except another person's unfinished video and, while the `communities` module is off, community posts, which the search does not list. Every role that sees the feed can search.",
      content: { 'application/json': { schema: feedPageSchema } },
    },
    400: {
      description:
        "The `q` term is shorter than 3 characters after the accents are folded away (`q_too_short`, an empty `q=` and a term of combining marks included), longer than 80 characters after trimming (`q_too_long`), or combined with `communityId`, `media`, `scope` or `authorId` (`search_conflict`): `VALIDATION_FAILED` with `details.issues` exactly `[{ path: 'q', message }]`, raised before any post is read and never echoing the term.",
    },
    403: {
      description:
        "`scope=explorar`, or `authorId` for a membership that is not the caller's own, for a caller who holds neither `social.participate` nor `moderation.manage` (a support user, D-475). `authorId` for a member the caller does not follow (and who is not the caller, and the caller is no moderator): `details` are EXACTLY `{ access: 'follow_required' }` (D-902), with no author, post, count or name, and the same answer whether or not the member has posts.",
    },
    404: {
      description:
        "`communityId` names no community visible to this tenant — unknown, another tenant's, removed, or the tenant does not have the `communities` module. One bare code, no details (D-23). `scope=explorar` answers 404 `MODULE_DISABLED` while the tenant does not have the `social` module. `authorId` answers the same bare 404 for an unknown id, another tenant's, a blocked or removed member and an `admin_tenant` or `support_tenant` membership that is not the caller's own (D-897, D-467), and 404 `MODULE_DISABLED` for a member target (the caller's own included) while `social` is off (D-900).",
    },
  },
});

/**
 * REELS-04's lanes read (D-119). A sibling path rather than a `listRoute` parameter because it is
 * not a page of posts: no cursor, a different item shape, and a different empty answer (200 `[]`
 * with communities off, where the community page answers 404). It inherits the file's
 * `requireAuth, requireModule('feed')` guard, so with feed off it is the same 404 as every feed route.
 */
const videoCommunitiesRoute = createRoute({
  method: 'get',
  path: '/video-communities',
  responses: {
    200: {
      description:
        "The communities worth a Reels lane (D-117, D-119): this tenant's ACTIVE, not-removed communities holding at least one post whose video is `ready` — the same predicate `GET /v1/feed?media=video&communityId=` pages on, so every lane opens with at least one item. Ordered `position asc, last_activity_at desc, id desc` (D-76 and 2026-10-03, the Comunidades list's own order: the admin's order, then the activity), at most 50 rows. Takes no parameter.\n\nWhen the tenant does not have the `communities` module the answer is `{ items: [] }` — 200, never 404 — so the lane row simply hides (D-120).",
      content: { 'application/json': { schema: videoCommunitiesSchema } },
    },
  },
});

/**
 * 12.6 (GRID-14, GRID-15, D-902, D-910): the posts count of a profile, a SIBLING of the author list so the list request
 * keeps its one feed statement. It runs the list's own decision table first, so the refusals are the list's byte for byte.
 */
const authorCountRoute = createRoute({
  method: 'get',
  path: '/authors/{membershipId}/count',
  request: { params: feedAuthorParamsSchema, query: z.object({}).strict() },
  responses: {
    200: {
      description:
        "How many posts the caller would walk on that member's grid (`GET /v1/feed?authorId=`): a LIVE exact count taken at read time over the same predicate as the grid, never a stored counter and never an estimate. For a given caller it equals the number of tiles a full walk returns, in a quiescent state; a post created between the two reads can make them differ by one for that instant only. It depends on who asks (follows, locked communities, video readiness, blocks), so two viewers can read different numbers for the same member. An author with no visible post answers `{ count: 0 }`, never 404. The route takes no query key (any key is a 400).",
      content: { 'application/json': { schema: feedAuthorCountSchema } },
    },
    403: {
      description:
        "The same refusals as the grid, in the same order: a caller who holds neither `social.participate` nor `moderation.manage` (a support user, D-475) is a bare 403; a member the caller does not follow (and who is not the caller, and the caller is no moderator) is 403 with `details` EXACTLY `{ access: 'follow_required' }` (D-902), and no number appears in any refused answer.",
    },
    404: {
      description:
        'The same bare 404 as the grid for an unknown id, another tenant’s, a blocked or removed member and an `admin_tenant` or `support_tenant` membership that is not the caller’s own; 404 `MODULE_DISABLED` for a member target while `social` is off.',
    },
  },
});

const getPostRoute = createRoute({
  method: 'get',
  path: '/posts/{postId}',
  request: { params: z.object({ postId: z.uuid() }) },
  responses: {
    200: {
      description:
        "One post. 12.7 (D-912, D-913, PIN-15, PIN-16): the post's AUTHOR's own read carries two optional keys, each present only as `true` and absent otherwise (never `false`, never `null`): `canPin` is the pin write's own predicate computed in the post's own statement (the author's own post that `PUT /v1/feed/posts/{postId}/pin` would accept, or one that is already pinned, so unpinning stays offered; never `canManage`, never a role) and `pinned` says the post is pinned. No other viewer's read gains a key, and the pin moment never leaves the server.",
      content: { 'application/json': { schema: feedPostSchema } },
    },
    403: {
      description:
        "`FORBIDDEN` with a closed `details.access`. 08.2 (STORE-17): `community_locked`, with `details = { access, communityId }` — a live post of this tenant in a community locked for the caller; the web routes to the community's buy section; the community's free sample answers 200 with `access: 'sample'`. 09-05 (D-469): `follow_required`, with `details = { access, author: { membershipId, displayName, avatarAssetId } }` — a member's followers-only post asked by a member who does not follow its author. The author is ALL it names: no caption, media, counts, comments or timestamps leave the server.",
    },
    404: {
      description:
        'No post with that id is visible to this caller — unknown, another tenant’s, removed, a blocked or removed author’s, `social` off (D-483, the author’s own link included), or a member post asked by a caller who is not a `member` and holds no `moderation.manage` (a real support user cannot follow, so a locked answer would be a dead end). One bare code, no details (D-23, D-469).',
    },
  },
});

const createPostRoute = createRoute({
  method: 'post',
  path: '/posts',
  // The literal, not `FEED_PERMISSIONS.create`: this string is the one thing a reviewer greps for
  // when asking "what guards publishing?", and an indirection here is the kind that hides a change.
  middleware: [requirePermission('feed.post.create')] as const,
  request: {
    body: { content: { 'application/json': { schema: createPostSchema } }, required: true },
  },
  responses: {
    201: {
      description: 'The created post, in the same shape the feed list returns',
      content: { 'application/json': { schema: feedPostSchema } },
    },
    400: {
      description:
        "`VALIDATION_FAILED` with `details.media` carrying exactly one machine code: `gallery_and_video` (D-53 — photos and a video on one post, refused by the schema AND by `feed_post_media_kind_fk`), `too_many_images`, `too_many_attachments`, or `asset_not_usable` (an asset that is not this tenant's, not the right kind/purpose, or not in a usable status — ONE code for all of them, and no id echoed back).\n\nOr `details.community = 'archived'` (COMM-04): the named community exists in this tenant but has been archived, so it accepts no new posts. That is the ONLY distinguishable community refusal — see the 404.",
    },
    403: {
      description: "The tenant's posting policy does not grant this caller `feed.post.create`",
    },
    404: {
      description:
        "`communityId` names no community visible to this tenant — unknown, another tenant's, or removed. One BARE code with no `details` for all three (D-23, T-05-13), so the composer cannot enumerate another organisation's containers.",
    },
  },
});

/** The post id every post-scoped route takes; a miss is a bare 404 (D-23). */
const postIdParam = z.object({ postId: z.uuid() });

/**
 * FEED-03's two write routes.
 *
 * **The permission is on the route; the AUTHORSHIP is in the statement.** `feed.post.manage` says
 * "this role may manage posts" and is what a tenant grants (never `requireRole`, FEED-08/T-04-03);
 * `updatePost`/`softDeletePost` additionally carry `author_user_id = ctx.userId` in their own `where`
 * clause, which is what stops a SECOND `admin_tenant` of the same tenant from editing or removing a
 * colleague's post in V1 (T-04-54). 09-07 (D-475) relaxes that predicate for the removal ONLY and
 * deliberately: `softDeletePost` also lets a holder of `moderation.manage` remove a MEMBER's post
 * (`visibility = 'followers'`, a live author), with a log row in the same transaction. An
 * organization post stays author-only, and the edit route is untouched.
 */
const updatePostRoute = createRoute({
  method: 'patch',
  path: '/posts/{postId}',
  // The literal, not `FEED_PERMISSIONS.manage`: this string is the one thing a reviewer greps for.
  middleware: [requirePermission('feed.post.manage')] as const,
  request: {
    params: postIdParam,
    body: { content: { 'application/json': { schema: updatePostSchema } }, required: true },
  },
  responses: {
    200: {
      description:
        'The updated post, in the same shape the feed list returns. `editedAt` is set on ANY persisted change, media included (UI-D-15) — re-saving identical content still advances it.',
      content: { 'application/json': { schema: feedPostSchema } },
    },
    400: {
      description:
        "`VALIDATION_FAILED`. `details.media` carries one of the create path's machine codes; an edit that would leave the post with neither a caption nor any media answers `details.issues` with `empty_post`, exactly as the create path does.",
    },
    403: { description: 'The caller does not hold `feed.post.manage` in this tenant' },
    404: {
      description:
        "Not this author's post, unknown, another tenant's, or soft-deleted — ONE bare code for all four, with no `details` (D-23). A soft delete therefore WINS a concurrent edit: the update's predicate carries `deleted_at is null`, so the edit touches zero rows.",
    },
  },
});

const deletePostRoute = createRoute({
  method: 'delete',
  path: '/posts/{postId}',
  middleware: [requirePermission('feed.post.manage')] as const,
  request: { params: postIdParam },
  responses: {
    200: {
      description:
        "The post was SOFT-deleted (FEED-03). The row keeps its `deleted_at` stamp, and its media rows, comments and assets are left for Phase 8 moderation and the Phase 3 sweeper. A holder of `moderation.manage` removing a MEMBER's post (09-07, D-475) is logged in the same transaction and the author is not told; the body never names who removed it.",
      content: { 'application/json': { schema: z.object({ deleted: z.literal(true) }).strict() } },
    },
    403: { description: 'The caller does not hold `feed.post.manage` in this tenant' },
    404: {
      description:
        "Not this author's post (an organization post stays author-only, even for a second admin), a member post of a blocked or removed author, unknown, another tenant's, `social` off, or ALREADY removed — one bare code for all of them, which is what makes a repeat delete a no-op with no second event and no second log row.",
    },
  },
});

/**
 * 12.7 (PIN-04..PIN-10, D-912, D-914, D-924): pin and unpin ONE post of the caller's own on their profile grid.
 * Same guard chain as the edit and delete routes: the permission says "this role may manage posts" (a `member` holds
 * it only while `social` is effective), the AUTHORSHIP is in the service's statement. Idempotent both ways: a repeat
 * answers 200 and moves nothing. No body is read, and there is no conflict status in this file.
 */
const pinResponses = (verb: string) =>
  ({
    200: {
      description: `The state the post is in after ${verb}, \`{ pinned }\`. Idempotent: asking for the state the post is already in answers 200 and writes nothing, so a repeat never moves the stored pin moment (that moment never leaves the server).`,
      content: { 'application/json': { schema: feedPinResultSchema } },
    },
    400: {
      description:
        "`VALIDATION_FAILED`, a NEW pin when the author already holds the limit (3, `FEED_MAX_PINNED_POSTS`): `details` is exactly `{ pin: 'limit_reached', limit: 3 }`, nothing changes and nothing is unpinned. Reached only after the target proved to be the caller's own pinnable post, so it is no existence oracle. Only a pin can answer it.",
    },
    403: {
      description:
        'The caller does not hold `feed.post.manage` in this tenant: a support user, or a member while `social` is off.',
    },
    404: {
      description:
        "ONE bare code with no `details` for every other miss: not this author's post (a second admin, an admin or a moderator on a member's post, a follower), unknown, another tenant's, deleted, not on the author's own grid, or, for a NEW pin only, not pinnable (a video still processing or failed, a post of a community locked for the author, a community post while `communities` is off). An unpin is allowed whenever the post is pinned.",
    },
  }) as const;

const pinDescription = (verb: string) =>
  `${verb} ONE post of the caller's OWN on their profile grid. The permission is \`feed.post.manage\` (a member holds it only while \`social\` is effective); the AUTHORSHIP is a predicate in the statement (\`author_user_id\` and \`deleted_at is null\`), never a role check, so a second admin cannot touch a colleague's post. The limit is 3 per author, enforced atomically under a per-author transaction lock. No request body is read, and nothing is emitted or logged for moderation.`;

const pinPostRoute = createRoute({
  method: 'put',
  path: '/posts/{postId}/pin',
  description: pinDescription('Pins'),
  middleware: [requirePermission('feed.post.manage')] as const,
  request: { params: postIdParam },
  responses: pinResponses('the pin'),
});

const unpinPostRoute = createRoute({
  method: 'delete',
  path: '/posts/{postId}/pin',
  description: pinDescription('Unpins'),
  middleware: [requirePermission('feed.post.manage')] as const,
  request: { params: postIdParam },
  responses: pinResponses('the unpin'),
});

/* ── Interactions (FEED-04, FEED-05, FEED-06) ─────────────────────────────────────────────────── */

/**
 * Every route below is MEMBER-REACHABLE: `requireAuth` + `requireModule('feed')` and nothing else.
 * There is deliberately no per-route permission — the posting policy gates AUTHORING a post, not
 * interacting with one, and every member of the tenant may like and comment (FEED-04/05/06).
 *
 * Two response facts a reader should not have to dig for:
 *  - a like or unlike ALWAYS answers 200 with the current `{ liked, likeCount }`. A repeat is a
 *    no-op, not a conflict — there is no conflict status anywhere in this file, on purpose;
 *  - a miss is a BARE 404 with no `details` (unknown id, another tenant's, removed, or — for a
 *    delete — someone else's). Only the reply-depth refusal carries a machine code.
 */
const commentIdParam = z.object({ commentId: z.uuid() });

const likeResponses = {
  200: {
    description:
      'The CURRENT state after the toggle, read back in the same transaction. Idempotent: a repeat returns the identical body.',
    content: { 'application/json': { schema: likeResultSchema } },
  },
  404: {
    description: 'No such post/comment is visible to this tenant — unknown, foreign, or removed.',
  },
} as const;

/**
 * 08.2 (D-356, STORE-15): the ONE distinguishable refusal on a post-targeted interaction. The sample
 * of a community locked for the caller is readable but never interactive, and a HIDDEN post of that
 * community answers the same refusal (08.2 review WR-02), so a member who lost access mid-session
 * gets the lock reaction instead of a generic error. Any other miss stays the bare 404 above.
 */
const communityLockedResponse = {
  403: {
    description:
      "`FORBIDDEN` with a closed `details.access`. `community_locked` (08.2, D-356): the post is in a community locked for the caller, either its free sample or a post the gate hides. `follow_required` (09-05, D-469): the post is a member's followers-only post and the caller, a member, does not follow its author - no `author` here, the refusal mid-session is a reaction, not a screen (UI-D-500). Nothing was written.",
  },
} as const;

/**
 * 09-05 (D-469, UI-D-500): what a COMMENT-id route adds. A comment of a followers-only post the caller
 * may not read answers the same closed `follow_required` as the post routes, with no `author`; every
 * other miss is the bare 404 (a comment of a locked community's post still is, as since 08.2).
 */
const followRequiredResponse = {
  403: {
    description:
      "`FORBIDDEN` with `details.access = 'follow_required'`: the comment belongs to a member's followers-only post and the caller does not follow its author (09-05, D-469). No `author` is named. Nothing was written.",
  },
} as const;

const postLikeResponses = { ...likeResponses, ...communityLockedResponse } as const;
const commentLikeResponses = { ...likeResponses, ...followRequiredResponse } as const;

const likePostRoute = createRoute({
  method: 'post',
  path: '/posts/{postId}/like',
  request: { params: postIdParam },
  responses: postLikeResponses,
});

const unlikePostRoute = createRoute({
  method: 'delete',
  path: '/posts/{postId}/like',
  request: { params: postIdParam },
  responses: postLikeResponses,
});

const likeCommentRoute = createRoute({
  method: 'post',
  path: '/comments/{commentId}/like',
  request: { params: commentIdParam },
  responses: commentLikeResponses,
});

const unlikeCommentRoute = createRoute({
  method: 'delete',
  path: '/comments/{commentId}/like',
  request: { params: commentIdParam },
  responses: commentLikeResponses,
});

const listCommentsRoute = createRoute({
  method: 'get',
  path: '/posts/{postId}/comments',
  request: { params: postIdParam, query: commentsQuerySchema },
  responses: {
    200: {
      description:
        "One keyset page of the post's ROOT comments, newest first (D-62). Replies are not included — `replyCount` says how many there are and `/comments/{commentId}/replies` fetches them.",
      content: { 'application/json': { schema: commentPageSchema } },
    },
    ...communityLockedResponse,
    404: { description: 'No such post is visible to this tenant.' },
  },
});

const createCommentRoute = createRoute({
  method: 'post',
  path: '/posts/{postId}/comments',
  request: {
    params: postIdParam,
    body: { content: { 'application/json': { schema: createCommentSchema } }, required: true },
  },
  responses: {
    201: {
      description: 'The created comment or reply, in the same shape the comment list returns',
      content: { 'application/json': { schema: commentSchema } },
    },
    400: {
      description:
        "`VALIDATION_FAILED` with `details.comment = 'reply_depth_exceeded'` when `parentId` names a reply: the DATABASE refused the second reply level (SQLSTATE 23503/23514) and this is its translation.",
    },
    ...communityLockedResponse,
    404: {
      description:
        'No such post is visible to this tenant, or `parentId` is not a live comment on this post.',
    },
  },
});

const deleteCommentRoute = createRoute({
  method: 'delete',
  path: '/comments/{commentId}',
  request: { params: commentIdParam },
  responses: {
    200: {
      description:
        "The comment was soft-deleted (D-61) — by its author, or by a holder of `moderation.manage` (08-01, MODER-01), who may remove ANY comment or reply on a feed post, community post or reel. A root takes its live replies with it (D-334). A moderator's removal of someone else's comment is written to the moderation log in the same transaction; the author is not told (D-335). The response is identical in every case and never names who removed it.",
      content: { 'application/json': { schema: z.object({ deleted: z.literal(true) }).strict() } },
    },
    404: {
      description:
        "One bare code for every miss: unknown, another tenant's, already removed, a story comment, or someone else's comment for a caller without `moderation.manage`.",
    },
  },
});

/**
 * 08-01 (D-338, T-08-08): whether this caller may remove OTHER people's comments. Read through the
 * composed permission set BEFORE the service opens its transaction — on a flags-cache miss
 * `permissionsForRequest` opens its own tenant transaction, and holding two of the pool's five
 * connections per request is the starvation the stories `readPlaceGate` rule exists to avoid. Every
 * comment READ uses it too, so `removal` on each row (UI-D-276) and the delete agree.
 */
const canModerate = async (ctx: AppEnv['Variables']['ctx']) =>
  (await permissionsForRequest(ctx)).includes('moderation.manage');

const listRepliesRoute = createRoute({
  method: 'get',
  path: '/comments/{commentId}/replies',
  request: { params: commentIdParam, query: repliesQuerySchema },
  responses: {
    200: {
      description:
        "One keyset page of a root comment's replies, OLDEST first (D-62). Its cursor is not interchangeable with the root list's.",
      content: { 'application/json': { schema: commentPageSchema } },
    },
    ...followRequiredResponse,
    404: {
      description:
        "08.2 (D-356): the root is not visible to this caller — unknown, another tenant's, or a comment of a locked community's post. One bare code for all. A removed root answers an empty page.",
    },
  },
});

const commentThreadRoute = createRoute({
  method: 'get',
  path: '/comments/{commentId}/thread',
  request: { params: commentIdParam },
  responses: {
    200: {
      description:
        "07-04 (UI-D-254): the ROOT thread holding this live post comment — the root, its replies oldest first up to the replies page cap, and the target appended when it lies beyond that cap. What the post page's `?comentario=` highlight pins first.",
      content: { 'application/json': { schema: commentThreadSchema } },
    },
    ...followRequiredResponse,
    404: {
      description:
        'No such live post comment is visible to this tenant — unknown, foreign, deleted, a story comment, or on a removed post. One bare code for all.',
    },
  },
});

export const feedRoutes = feed
  // ONE route, two predicates (D-73/COMM-03): the parameter chooses which page this is, and both
  // are built by the same projection, the same ordering expression and the same cursor envelope.
  .openapi(listRoute, async (c) => {
    const query = c.req.valid('query');
    const ctx = c.get('ctx');
    if (query.q !== undefined) {
      // 12.8 (SRCH-02, D-927): the term is a FILTER, never an authorisation, and it names no community, no Reels narrowing,
      // no Explorar audience and no author: the pair is a client bug, answered at the boundary with the closed code before
      // any feed table is read. This is the FIRST branch, so a combined request is refused identically wherever the other
      // key points. The check keys on the PRESENCE of the other key, never on its value.
      if (
        query.communityId !== undefined ||
        query.media !== undefined ||
        query.scope !== undefined ||
        query.authorId !== undefined
      ) {
        throw new ApiError(400, 'VALIDATION_FAILED', {
          issues: [{ path: 'q', message: 'search_conflict' }],
        });
      }
      // Read once, BEFORE the service opens its transaction (T-08-08). No `social.participate` is asked (D-940): every
      // role that sees the feed can search, a support user included.
      const granted = await permissionsForRequest(ctx);
      return c.json(
        await listSearch(ctx, query, { canModerate: granted.includes('moderation.manage') }),
        200,
      );
    }
    if (query.authorId !== undefined) {
      // 12.6 (GRID-02, D-898): the author filter is a FILTER, never an authorisation, and it names no community,
      // no Reels narrowing and no Explorar audience: the pair is a client bug, answered at the boundary with the
      // closed code before anything is read (the `scope_conflict` shape).
      if (
        query.communityId !== undefined ||
        query.media !== undefined ||
        query.scope !== undefined
      ) {
        throw new ApiError(400, 'VALIDATION_FAILED', {
          issues: [{ path: 'authorId', message: 'author_conflict' }],
        });
      }
      // Read once, BEFORE the service opens its transaction (the comment-removal rule, T-08-08). The literal
      // `social.participate` is the published permission value composed for the role `member` only, so a
      // moderator is let through by `moderation.manage`; feed cannot import the social module (MOD-02).
      const granted = await permissionsForRequest(ctx);
      return c.json(
        await listAuthorFeed(ctx, query, {
          canModerate: granted.includes('moderation.manage'),
          canParticipate: granted.includes('social.participate'),
        }),
        200,
      );
    }
    if (query.scope !== undefined) {
      // 09-03 (EXPL-02): a member post has no community and Reels' member lane has its own predicate,
      // so the pair is a client bug, answered at the boundary with the closed code.
      if (query.communityId !== undefined || query.media !== undefined) {
        throw new ApiError(400, 'VALIDATION_FAILED', {
          issues: [{ path: 'scope', message: 'scope_conflict' }],
        });
      }
      // ROLE-06 order for the scope: the module answer first (404, never 403, so a tenant without
      // `social` cannot be told apart from a route that does not exist), then the permission.
      if (!(await moduleFlags.isEnabled(ctx, 'social'))) throw new ApiError(404, 'MODULE_DISABLED');
      // Read once, BEFORE the service opens its transaction (the comment-removal rule). The literal
      // `social.participate` is the published permission value composed for the role `member`; feed
      // cannot import the social module (MOD-02).
      const granted = await permissionsForRequest(ctx);
      const moderator = granted.includes('moderation.manage');
      if (!moderator && !granted.includes('social.participate'))
        throw new ApiError(403, 'FORBIDDEN');
      return c.json(await listFeed(ctx, query, { canModerate: moderator }), 200);
    }
    // 10 review WR-01: a community page carries `removal` for a holder of `moderation.manage`, read
    // once BEFORE the service opens its transaction (the comment-removal rule).
    const page = query.communityId
      ? await listCommunityFeed(ctx, query.communityId, query, {
          canModerate: await canModerate(ctx),
        })
      : await listFeed(ctx, query);
    return c.json(page, 200);
  })
  .openapi(videoCommunitiesRoute, async (c) =>
    c.json(await listVideoCommunities(c.get('ctx')), 200),
  )
  .openapi(authorCountRoute, async (c) => {
    const { membershipId } = c.req.valid('param');
    const ctx = c.get('ctx');
    // Read once, BEFORE the service opens its transaction (the comment-removal rule, T-08-08), exactly as the
    // author branch of the list does.
    const granted = await permissionsForRequest(ctx);
    return c.json(
      await countAuthorPosts(ctx, membershipId, {
        canModerate: granted.includes('moderation.manage'),
        canParticipate: granted.includes('social.participate'),
      }),
      200,
    );
  })
  .openapi(getPostRoute, async (c) => {
    const { postId } = c.req.valid('param');
    const ctx = c.get('ctx');
    // Read before the service opens its transaction (the comment-removal rule, T-08-08): a moderator
    // reads a live author's member post through the same predicate as Explorar (09-05, D-475).
    return c.json(await getPost(ctx, postId, { canModerate: await canModerate(ctx) }), 200);
  })
  .openapi(createPostRoute, async (c) =>
    c.json(await createPost(c.get('ctx'), c.req.valid('json')), 201),
  )
  .openapi(updatePostRoute, async (c) => {
    const { postId } = c.req.valid('param');
    return c.json(await updatePost(c.get('ctx'), postId, c.req.valid('json')), 200);
  })
  .openapi(deletePostRoute, async (c) => {
    const { postId } = c.req.valid('param');
    const ctx = c.get('ctx');
    // 09-07 (D-475, T-08-08): read BEFORE the service opens its transaction. The permission guard says
    // "this role may manage posts"; whether the caller may take down somebody else's MEMBER post is
    // `moderation.manage`, and which posts is the service's statement (T-04-54 stays for organization posts).
    await softDeletePost(ctx, postId, { canModerate: await canModerate(ctx) });
    return c.json({ deleted: true } as const, 200);
  })
  // 12.7 (D-924): no body, no `canModerate` read: the author predicate is in the statement, not a permission.
  .openapi(pinPostRoute, async (c) => {
    const { postId } = c.req.valid('param');
    return c.json(await setPostPinned(c.get('ctx'), postId, true), 200);
  })
  .openapi(unpinPostRoute, async (c) => {
    const { postId } = c.req.valid('param');
    return c.json(await setPostPinned(c.get('ctx'), postId, false), 200);
  })
  // 09-05 (D-469, T-08-08): `canModerate` is read BEFORE each service opens its transaction, so a
  // moderator passes the same member-post predicate here as on the detail read and in Explorar.
  .openapi(likePostRoute, async (c) => {
    const { postId } = c.req.valid('param');
    const ctx = c.get('ctx');
    return c.json(await likePost(ctx, postId, { canModerate: await canModerate(ctx) }), 200);
  })
  .openapi(unlikePostRoute, async (c) => {
    const { postId } = c.req.valid('param');
    const ctx = c.get('ctx');
    return c.json(await unlikePost(ctx, postId, { canModerate: await canModerate(ctx) }), 200);
  })
  .openapi(listCommentsRoute, async (c) => {
    const { postId } = c.req.valid('param');
    const ctx = c.get('ctx');
    const opts = { canModerate: await canModerate(ctx) };
    return c.json(await listComments(ctx, postId, c.req.valid('query'), opts), 200);
  })
  .openapi(createCommentRoute, async (c) => {
    const { postId } = c.req.valid('param');
    const ctx = c.get('ctx');
    const opts = { canModerate: await canModerate(ctx) };
    return c.json(await createComment(ctx, postId, c.req.valid('json'), opts), 201);
  })
  .openapi(deleteCommentRoute, async (c) => {
    const { commentId } = c.req.valid('param');
    const ctx = c.get('ctx');
    await deleteComment(ctx, commentId, { canModerate: await canModerate(ctx) });
    return c.json({ deleted: true } as const, 200);
  })
  .openapi(likeCommentRoute, async (c) => {
    const { commentId } = c.req.valid('param');
    return c.json(await likeComment(c.get('ctx'), commentId), 200);
  })
  .openapi(unlikeCommentRoute, async (c) => {
    const { commentId } = c.req.valid('param');
    return c.json(await unlikeComment(c.get('ctx'), commentId), 200);
  })
  .openapi(listRepliesRoute, async (c) => {
    const { commentId } = c.req.valid('param');
    const ctx = c.get('ctx');
    const opts = { canModerate: await canModerate(ctx) };
    return c.json(await listReplies(ctx, commentId, c.req.valid('query'), opts), 200);
  })
  .openapi(commentThreadRoute, async (c) => {
    const { commentId } = c.req.valid('param');
    const ctx = c.get('ctx');
    return c.json(
      await getCommentThread(ctx, commentId, { canModerate: await canModerate(ctx) }),
      200,
    );
  });
