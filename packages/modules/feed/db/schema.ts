import { deniedCommunityIds, LOCKED_COMMUNITY_IDS } from '@rede-social/core/db/community-gate';
import { tenantIsolationPolicy } from '@rede-social/core/db/rls';
import { mediaAssets, tenants, users } from '@rede-social/core/db/schema';
import {
  SOCIAL_ENABLED,
  SOCIAL_STAFF_EXEMPT,
  SOCIAL_VISIBLE_AUTHOR_IDS,
} from '@rede-social/core/db/social-gate';
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { authenticatedRole } from 'drizzle-orm/supabase';

/**
 * 08.2 (D-354, D-356): the ids of the ONE post a member still sees in each community locked for
 * them, its newest live post (`app.feed_sample_post_ids()`, a feed SECURITY DEFINER function in
 * `*_feed_community_sample.sql`). The coalesce wrapper keeps it an InitPlan (RESEARCH Pitfall 1).
 */
export const SAMPLE_POST_IDS = sql`coalesce((select app.feed_sample_post_ids()), '{}'::uuid[])`;

/**
 * 11.1-03 (D-888, D-891, D-892): the communities where the caller's product grants lack `like` / `comment` (the
 * scope definition of 11.1-02, `app.community_action_denied_ids`). Built once per action, an InitPlan like the
 * locked ids: `community_id <> all (${DENIED_LIKE_COMMUNITY_IDS})`.
 */
const DENIED_LIKE_COMMUNITY_IDS = deniedCommunityIds('like');
const DENIED_COMMENT_COMMUNITY_IDS = deniedCommunityIds('comment');

/**
 * 09.3-06 (D-555): the ids of this tenant's SOFT-DELETED communities (`app.community_deleted_ids()`, a
 * feed-owned SECURITY DEFINER function in `*_community_soft_delete_gate.sql`, EARLIER than the
 * generated policy file that calls it). The coalesce wrapper keeps it an InitPlan, evaluated once per
 * statement and never once per row (RESEARCH Pitfall 1).
 */
export const DELETED_COMMUNITY_IDS = sql`coalesce((select app.community_deleted_ids()), '{}'::uuid[])`;

/**
 * The feed's post table (FEED-02, FEED-08) and the module's first table.
 *
 * FOUR THINGS A REVIEWER MUST NOT "FIX":
 *
 * 1. **There is no `title` column and no post-kind / classification column** (D-51). One post model, one
 *    `PostCard`, everywhere — feed, post page and (Phase 5) inside a community. A nullable `title`
 *    would be additive if the decision is ever revisited; a type chip is the expensive half (a
 *    per-tenant vocabulary and a brand-derived colour) and is rejected now rather than smuggled into
 *    the schema.
 *
 * 2. **`deleted_at` is deliberately absent from the RLS policy.** Phase 8 moderation must be able to
 *    SEE removed rows through the tenant lane, so the filter lives in the read queries
 *    (`where p.deleted_at is null`), not in `tenantIsolationPolicy`. Moving it into the policy would
 *    silently blind the moderation surface that has not been written yet.
 *
 * 3. **`community_id` participates in the list index on purpose.** Phase 5 (05-03) made the column
 *    real: it now carries `feed_posts_community_fk -> public.communities(id)`, and the merged feed
 *    reads it with NO predicate at all (D-73). See the third index below for why that needed a
 *    third index rather than the two Phase 4 built. The FOREIGN KEY is declared in
 *    `supabase/migrations/*_feed_communities.sql` as hand-written SQL rather than as a drizzle
 *    `.references(() => communities.id)`: `communities` belongs to `@rede-social/module-communities`, and
 *    a `module -> module` package dependency is denied by `turbo.json`'s boundary allowlist
 *    (MOD-02). The constraint is real either way — the database enforces it, `090-feed.sql` and the
 *    integration suite assert it — and drizzle never diffs it away, because the constraint is not
 *    in the TS schema and therefore not in the snapshot `drizzle-kit generate` compares against.
 *
 * 4. **`like_count` and `comment_count` are TRIGGER-OWNED** (04-03 adds the triggers). No application
 *    code may update them; a service that does will drift from the rows it is supposed to summarise.
 *    They default to 0 and are declared now so the wire contract never changes.
 *
 * Authorship is the generic `author_user_id -> users.id` (SCHEMA-CONVENTIONS §(c).1, FEED-08): there
 * is no admin-flavoured author column and no admin-only foreign key anywhere. Since 09-03 the AUDIENCE
 * is a stamped column too (`visibility`, D-473): `'tenant'` is the organization's voice and
 * `'followers'` is a member post, written by the service from the author's role at publish time and
 * backed by `feed_posts_social_insert_gate`. The old `postingPolicy` setting is no longer consulted
 * (D-482); who may publish is the composed permission, who may READ a member post is
 * `feed_posts_social_gate` below.
 *
 * Owned by `packages/modules/feed` and picked up by `apps/api/drizzle.config.ts`'s
 * `packages/modules/*​/db/schema.ts` glob.
 */
export const feedPosts = pgTable(
  'feed_posts',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    /** Generic authorship (FEED-08). Never a role-specific column name, never a role-flavoured boolean. */
    authorUserId: uuid('author_user_id')
      .notNull()
      .references(() => users.id),
    /**
     * The post's container (COMM-04). Null is the tenant-wide feed; a uuid is a community.
     *
     * `feed_posts_community_fk -> public.communities(id)` lands in
     * `supabase/migrations/*_feed_communities.sql` (05-03) with NO `on delete` clause, so the
     * default `no action` stands: a community can never silently take its posts with it. ARCHIVE is
     * the supported disappearance (05-RESEARCH §Pattern 7) and COMM-01 offers no deletion at all.
     */
    communityId: uuid('community_id'),
    /** Plain text with newlines preserved (D-54). URLs are auto-linked at RENDER time, never stored as HTML. */
    caption: text().notNull().default(''),
    /** 'none' | 'gallery' | 'video' — the discriminator 04-04 writes when `feed_post_media` lands. */
    mediaKind: text('media_kind').notNull().default('none'),
    /** Trigger-owned (04-03). Application code never writes these. */
    likeCount: integer('like_count').notNull().default(0),
    commentCount: integer('comment_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * At most ONE preview per post, BY CONSTRUCTION (MEDIA-04): a single nullable foreign key, not a
     * collection — so there is no multi-preview layout that could degrade (UI-SPEC E06
     * zero-one-many). `on delete set null` is what lets a preview row be dropped (a cache purge, a
     * re-unfurl) without taking the post with it; the post then renders the bare auto-linked URL.
     * Nulling this column is ALSO the admin's entire remove affordance — there is no override path.
     */
    linkPreviewId: uuid('link_preview_id').references(() => feedLinkPreviews.id, {
      onDelete: 'set null',
    }),
    /** Set on ANY persisted change, media included (FEED-03 / UI-D-15). Renders as "editado". */
    editedAt: timestamp('edited_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /**
     * The STAMPED audience (09-03, D-473; RESEARCH finding 1). `'tenant'` is the organization's
     * voice, written for any non-member author (and the default, so every post that existed before
     * Phase 9 backfills as the organization's voice); `'followers'` is a member post, shown only to
     * its author, the author's followers and the moderator, in Explorar and never in Início.
     *
     * The THIRD value (10-03, D-702, D-718): `'community'` is a post in a MEMBER-created community,
     * written for its creator and always with a `community_id`. It is readable by whoever reads that
     * community (the community gates, with NO follower test and NO `social` term, so member
     * communities stay readable with `social` off) and it is never in Início, Explorar or Reels
     * "Todos": those reads name `'tenant'` or `'followers'` literally. It is never the organization's
     * voice: no member claim can write `'tenant'`.
     *
     * It is written by the service from `ctx.role`, NEVER from the request body, and backed by
     * `feed_posts_social_insert_gate`. It is stamped rather than derived from the author's role at
     * read time because ADMIN-02 can promote and demote: a read-time role would move old posts
     * between Início and Explorar. `updatePost` never names the column, so an edit cannot move it.
     */
    visibility: text().notNull().default('tenant'),
    /**
     * Who removed the post when it was not the author (09-07, a moderator). Nullable and WITHOUT a
     * foreign key, for the same reason as the moderation log: a deleted account must not block the
     * evidence of who removed what. Nothing writes it before plan 07.
     */
    deletedByUserId: uuid('deleted_by_user_id'),
    /**
     * 12.7 (PIN-01, D-918, D-923): the moment the author pinned the post to their own profile.
     * A timestamp rather than a boolean so the grid can list the pinned posts most recently pinned
     * first; null means not pinned. Written ONLY by the pin service of Phase 12.7, never by
     * `updatePost` (so an edit never unpins) and never together with `edited_at` (so pinning never
     * shows "editado"). Nullable, no default, no constraint (expand-only). The member update guard's
     * allow-list carries it (migration `feed_member_update_allowlist_pinned`), otherwise a member
     * author's own pin would raise 42501 while an admin's would work.
     */
    pinnedAt: timestamp('pinned_at', { withTimezone: true }),
  },
  (t) => [
    // FEED-02's list query verbatim, tie-breaker included, so `(created_at, id)` is a TOTAL order the
    // index carries: a page boundary can neither duplicate nor skip a row.
    //
    // `.nullsFirst()` is NOT decoration (04-03, caught by `090-feed.sql`'s EXPLAIN assertion):
    // drizzle's `.desc()` alone emits `DESC NULLS LAST`, while SQL's `order by x desc` means
    // `desc NULLS FIRST`. The two do not match, so the planner cannot use the index to DELIVER the
    // ordering and falls back to a full sort of the tenant's posts on every page. Both columns are
    // NOT NULL, so this changes no result — only whether the index is usable at all.
    index('feed_posts_tenant_community_created_idx').on(
      t.tenantId,
      t.communityId,
      t.createdAt.desc().nullsFirst(),
      t.id.desc().nullsFirst(),
    ),
    // V1's main feed is `community_id is null`, and a NULL TEST on a key column does NOT pin that
    // column the way an equality does — so the composite index above can serve Phase 5's
    // `community_id = <id>` page but can never deliver the ordering for this one. The predicate
    // therefore moves into the index, which drops `community_id` out of the key entirely. Both
    // indexes are justified: this one for the tenant feed, the one above for a community feed.
    index('feed_posts_tenant_created_idx')
      .on(t.tenantId, t.createdAt.desc().nullsFirst(), t.id.desc().nullsFirst())
      .where(sql`community_id is null`),
    // ── The MERGED feed (D-73, 05-03). THREE INDEXES, NONE REDUNDANT — read this before "cleaning
    // up what looks like two indexes on the same columns".
    //
    // D-73 claimed the merged feed was "served by the index Phase 4 already built for exactly this
    // moment". It is NOT, and the claim was falsified by measurement, not by argument
    // (05-RESEARCH §Pattern 3: a 500-post fixture, `analyze`, four EXPLAIN probes on PG 17.6):
    //
    //   query                                                        plan observed
    //   ------------------------------------------------------------ ---------------------------
    //   tenant + order by created_at desc, id desc  (the merged feed) Sort + SEQ SCAN
    //   …and `community_id is null`                 (the D-74 fallback) Index Scan, *_tenant_created_idx
    //   …and `community_id = $1`                    (a community page)  Index Scan, *_tenant_community_created_idx
    //   …and `community_id is null or community_id in (…)` (an archive filter) Sort + SEQ SCAN
    //
    // The reason is the one the partial index above already gives: a key column that is neither
    // pinned by an equality nor dropped from the key CANNOT BE SKIPPED, so the composite index can
    // serve a single community's page but can deliver the ordering for neither of the other two.
    // The merged feed has no predicate on `community_id` at all, so the column has to leave the key
    // entirely — which is this index, non-partial because every post of the tenant is in the list.
    //
    // Which query each index serves, so the answer is in the file rather than in a commit message:
    //   *_tenant_created_all_idx       -> the merged feed, communities module ON (D-73)
    //   *_tenant_created_idx (partial) -> the same feed with the module OFF (D-74)
    //   *_tenant_community_created_idx -> one community's own page (COMM-03)
    //   *_tenant_video_created_idx (partial, 05.3) -> Reels' 'Todos' list (`media=video`), in BOTH
    //                                     communities-module states; pinned by name in 130-reels.sql
    //
    // `.desc().nullsFirst()` on both key columns for the reason stated above, and because
    // `supabase/tests/090-feed.sql`'s fourth EXPLAIN assertion is written against this idiom: it
    // pins the plan on a volume fixture, so dropping this index turns the pgTAP suite red instead
    // of turning the pilot's feed into a sequential scan nobody notices at 40 posts.
    index('feed_posts_tenant_created_all_idx').on(
      t.tenantId,
      t.createdAt.desc().nullsFirst(),
      t.id.desc().nullsFirst(),
    ),
    // REELS-03 (05.3): the 'Todos' list is the merged feed plus `media_kind = 'video'` (and the ready
    // `exists`). On `*_tenant_created_all_idx` that is "walk the newest posts and discard every
    // non-video", a cost that grows with the text and gallery posts between videos; this partial
    // index holds the video posts only. The predicate is the LITERAL `'video'` the service writes
    // (`READY_VIDEO_POST`), which is what lets the planner prove it. A rolled-back probe on 600 posts
    // chose it for both the communities-on and the `community_id is null` statements, and
    // `supabase/tests/130-reels.sql` pins both plans by this name on a volume fixture.
    index('feed_posts_tenant_video_created_idx')
      .on(t.tenantId, t.createdAt.desc().nullsFirst(), t.id.desc().nullsFirst())
      .where(sql`media_kind = 'video'`),
    // "this member's posts" (a profile tab, Phase 8 moderation) without a sequential scan.
    index('feed_posts_tenant_author_idx').on(t.tenantId, t.authorUserId),
    // 12.6 (GRID-05, D-898, D-909): serves the author-filtered read of `GET /v1/feed` (the profile
    // grid) in the feed's ONE ordering expression `created_at desc, id desc`. The old index above
    // carries no order, so `order by created_at desc, id desc limit 25` would sort every post of a
    // prolific author; this one delivers the order, so a page of 24 reads 25 index entries.
    //
    // Partial on live rows because every read adds `p.deleted_at is null`; the predicate is the
    // LITERAL the statement writes, since only a literal lets the planner prove a partial index.
    // `.desc().nullsFirst()` on both key columns for the reason stated on the first index of this
    // list. The old non-ordered index STAYS (expand-only, GRID-27).
    index('feed_posts_tenant_author_created_idx')
      .on(t.tenantId, t.authorUserId, t.createdAt.desc().nullsFirst(), t.id.desc().nullsFirst())
      .where(sql`deleted_at is null`),
    // 12.7 (PIN-02, D-918, D-923): serves the pinned branch of the author grid
    // (`pinned_at desc, id desc`) and the limit count of the pin write. It holds only live pinned
    // rows (a few per author), so it costs nothing to maintain; the 12.6 index above serves the rest
    // of the grid and stays. The predicate is the LITERAL the statements write (only a literal lets
    // the planner prove a partial index) and `.desc().nullsFirst()` on both key columns for the
    // reason stated on the first index of this list.
    index('feed_posts_tenant_author_pinned_idx')
      .on(t.tenantId, t.authorUserId, t.pinnedAt.desc().nullsFirst(), t.id.desc().nullsFirst())
      .where(sql`pinned_at is not null and deleted_at is null`),
    // ── 09-04 (SOCIAL-04, SOCIAL-10, EXPL-02): the THREE AUDIENCES get their own partial indexes. The
    // member timeline is far denser than the organization's (the spike's fixture: 20000 member posts
    // against 2400 organization posts), so an index that holds both makes Início walk and discard the
    // member rows it must not list, and Explorar walk and discard the organization's. They were chosen
    // by measurement (`09-03-SPIKE.md`, CHOSEN_FORM ANY_SET), not by argument, and the old non-partial
    // siblings above STAY (expand-contract: dropping them is a later release's contract migration).
    //
    // The predicates are the LITERALS the service writes (`p.visibility = 'followers'`,
    // `p.visibility = 'tenant'`, `p.community_id is null`), never bound parameters: only a literal lets
    // the planner PROVE a partial index's predicate. `.desc().nullsFirst()` on both key columns for the
    // reason stated on the first index of this list.
    //
    //   *_tenant_followers_created_idx        -> Explorar (a member's followees and own posts, and the
    //                                            moderator's all-members read): holds member posts only
    //   *_tenant_org_created_idx              -> Início with `communities` ON (the merged feed)
    //   *_tenant_org_nocommunity_created_idx  -> Início with `communities` OFF (D-74's fallback)
    //
    // Reels' 'Todos' needs no sibling: it rides `feed_posts_tenant_video_created_idx` (214 shared hits
    // for the shared member fragment, measured). Pinned by name in 201, 090 and 130.
    index('feed_posts_tenant_followers_created_idx')
      .on(t.tenantId, t.createdAt.desc().nullsFirst(), t.id.desc().nullsFirst())
      .where(sql`visibility = 'followers'`),
    index('feed_posts_tenant_org_created_idx')
      .on(t.tenantId, t.createdAt.desc().nullsFirst(), t.id.desc().nullsFirst())
      .where(sql`visibility = 'tenant'`),
    index('feed_posts_tenant_org_nocommunity_created_idx')
      .on(t.tenantId, t.createdAt.desc().nullsFirst(), t.id.desc().nullsFirst())
      .where(sql`visibility = 'tenant' and community_id is null`),
    check('feed_posts_media_kind_chk', sql`${t.mediaKind} in ('none','gallery','video')`),
    // 09-03 (D-473): the closed vocabulary of the stamped audience, and the SHAPE rule that makes "a
    // followers post has no community" a fact of the database rather than a convention of the API.
    check('feed_posts_visibility_chk', sql`${t.visibility} in ('tenant','followers','community')`),
    // 10-03 (D-702): the shape rule with the third audience. A `'followers'` post has no community, a
    // `'community'` post ALWAYS has one, and an organization post may be in a community or not.
    check(
      'feed_posts_visibility_shape_chk',
      sql`${t.visibility} = 'tenant' or (${t.visibility} = 'followers' and ${t.communityId} is null) or (${t.visibility} = 'community' and ${t.communityId} is not null)`,
    ),
    // The target of `feed_post_media_kind_fk` (04-04). `id` is already the primary key; this pair is
    // what lets a media row name "(this post) AND (that post's media_kind)" in ONE referential check,
    // which is how D-53's gallery-XOR-video rule becomes a constraint rather than a convention.
    unique('feed_posts_id_media_kind_uq').on(t.id, t.mediaKind),
    tenantIsolationPolicy('feed_posts_tenant_isolation'),
    // 08.2 (D-354, D-356, STORE-11; RESEARCH Pattern 2): the community gate. RESTRICTIVE, so it ANDs
    // with `feed_posts_tenant_isolation`; a permissive one would OR with it and WIDEN access. A post
    // outside any community, or in a community not locked for the caller, passes; in a locked one only
    // the newest live post (the sample) does, so the other posts' text, media ids and comments never
    // reach a member lane. The lock set comes from the kernel seam (`app.community_locked_ids()`),
    // '{}' for staff claims and while the store is off.
    pgPolicy('feed_posts_community_gate', {
      as: 'restrictive',
      for: 'select',
      to: authenticatedRole,
      using: sql`community_id is null or community_id <> all (${LOCKED_COMMUNITY_IDS}) or id = any (${SAMPLE_POST_IDS})`,
    }),
    // 09.3-06 (D-555, PEND-05; assumption A3, the structural backstop the owner chose): the DELETED
    // community gate. RESTRICTIVE, so it ANDs with the isolation and every gate above and can only
    // NARROW. It hides a deleted community's posts from every tenant lane, so a route that finds a post
    // by id alone, or a comment-id route that relies on RLS alone, answers the bare 404 without a
    // per-route patch. Comments and likes inherit it through the inner `exists (select 1 from
    // feed_posts)` of their own gates, exactly like the social gate below. The precise form is the
    // `c.deleted_at is null` predicate in the WHERE of `feedPage` and `getPost` (server/service.ts); the
    // two are written side by side. The rows are never touched (D-556): clearing `deleted_at` on the
    // community shows everything again.
    pgPolicy('feed_posts_deleted_community_gate', {
      as: 'restrictive',
      for: 'select',
      to: authenticatedRole,
      using: sql`community_id is null or community_id <> all (${DELETED_COMMUNITY_IDS})`,
    }),
    // 10-03 (D-708, MCOMM-07; T-10-07): the HIDDEN-CREATOR gate. RESTRICTIVE, so it ANDs with every gate
    // above and can only NARROW. The posts of a member community whose creator is blocked, removed or not
    // active leave every read of every lane (the moderator included), and come back when the creator does;
    // no row is touched. The ids come from `app.member_community_hidden_ids()`
    // (`*_member_communities_functions.sql`), a definer that returns ids only and is read once per
    // statement as an InitPlan (`coalesce((select ...), '{}'::uuid[])`, never `<> all (subquery)`). It is
    // NOT folded into the deleted-community gate above (pgTAP 112 pins that meaning). Comments and likes
    // inherit it through the inner `exists (select 1 from feed_posts)` of their own gates.
    pgPolicy('feed_posts_member_hidden_community_gate', {
      as: 'restrictive',
      for: 'select',
      to: authenticatedRole,
      using: sql`community_id is null or community_id <> all (coalesce((select app.member_community_hidden_ids()), '{}'::uuid[]))`,
    }),
    // 09-03 (SOCIAL-06, D-483, D-484; RESEARCH Pattern 2): the social gate. RESTRICTIVE again, so it
    // ANDs with the tenant isolation and the community gate and can only NARROW what they allow.
    // An organization post passes for everyone. A member post passes only while `social` is on (a SQL
    // read, never the 30-second flags cache: turning it off hides every member post at once, the
    // rows untouched) and only for the moderator or a system lane (`SOCIAL_STAFF_EXEMPT`: admin_tenant
    // and the zero user, NEVER a real support_tenant session, D-475) or for a reader whose
    // `app.social_visible_author_ids()` holds the author: the reader themself plus the LIVE followees,
    // so a blocked or removed author drops out of every follower's lane (D-484).
    //
    // Comments and likes need NO policy of their own: `feed_comments_community_gate` and
    // `feed_likes_community_gate` test the post through an inner `exists (select 1 from feed_posts)`
    // that runs under THIS policy, so a hidden post hides its comments and refuses likes (42501).
    //
    // 10-03 (D-701, D-718): the `'community'` branch deliberately carries NO `social` term and NO follow
    // test. A member community stays readable with `social` off, and a `'community'` post is read by
    // whoever reads its community: the community gates (`feed_posts_community_gate`,
    // `feed_posts_deleted_community_gate`, `feed_posts_member_hidden_community_gate`) do the narrowing.
    //
    // The service form of the same rule is `memberPostVisible` in `server/service.ts`; the two are
    // written side by side so a reviewer can see them agree. This policy is the backstop that makes a
    // route that forgets its guard fail closed.
    pgPolicy('feed_posts_social_gate', {
      as: 'restrictive',
      for: 'select',
      to: authenticatedRole,
      using: sql`visibility = 'tenant' or visibility = 'community' or (${SOCIAL_ENABLED} and (${SOCIAL_STAFF_EXEMPT} or author_user_id = any (${SOCIAL_VISIBLE_AUTHOR_IDS})))`,
    }),
    // 09-03 (D-473, T-09-08): the write half. A `member` claim may insert ONLY a followers post, with
    // no community, while `social` is on; every other claim may insert ONLY an organization post. A
    // forged `visibility = 'tenant'` from a member lane, a followers post from a staff lane and a
    // member post in a community are all refused with 42501, whatever the service believed. A null
    // role makes every branch false-or-null, so it fails closed.
    //
    // 10-03 (D-702, MPUB-04) added TWO member branches for the third audience. (a) The OWNER branch: a
    // `'community'` post with a community id, while `social` is on, in an ACTIVE, live MEMBER community the
    // caller created. (b) The BUYER branch (the ESCOPO seam of Phase 10, live since 11.1-02: D-880, D-881, D-882).
    // It carries its OWN terms and relies on nothing the service checked: the stamped `'community'` audience
    // (never `'tenant'`, so no buyer's post can ever be an organization post), `social` on, an ORGANIZATION
    // community of the caller's tenant that is `'active'` and not soft-deleted, and the product grant
    // `app.community_action_allowed(community_id, 'post')` (`*_buyer_permissions_functions.sql`, the union over the
    // caller's ACTIVE entitlements; it replaced the constant-false stub with `create or replace`, same OID). A
    // member still cannot insert `'followers'` with a community, and the staff branch stays `visibility = 'tenant'`.
    //
    // quick 261112-kuk (WR-04, MPUB-04, D-706; T-kuk-04) gave the STAFF branch a community-kind term: it admits
    // a `'tenant'` post only with no community or in an ORGANIZATION community of the caller's tenant, so an
    // admin_tenant or system lane can no longer put an organization post into a member community. The three
    // member branches are unchanged.
    pgPolicy('feed_posts_social_insert_gate', {
      as: 'restrictive',
      for: 'insert',
      to: authenticatedRole,
      withCheck: sql`(app.tenant_role() = 'member' and visibility = 'followers' and community_id is null and ${SOCIAL_ENABLED}) or (app.tenant_role() <> 'member' and visibility = 'tenant' and (community_id is null or exists (select 1 from public.communities c where c.id = community_id and c.tenant_id = app.tenant_id() and c.kind = 'organization'))) or (app.tenant_role() = 'member' and visibility = 'community' and community_id is not null and ${SOCIAL_ENABLED} and exists (select 1 from public.communities c where c.id = community_id and c.tenant_id = app.tenant_id() and c.kind = 'member' and c.created_by_user_id = app.user_id() and c.status = 'active' and c.deleted_at is null)) or (app.tenant_role() = 'member' and visibility = 'community' and community_id is not null and ${SOCIAL_ENABLED} and exists (select 1 from public.communities c where c.id = community_id and c.tenant_id = app.tenant_id() and c.kind = 'organization' and c.status = 'active' and c.deleted_at is null) and app.community_action_allowed(community_id, 'post'))`,
    }),
    // 09-14 (WR-07, SOCIAL-03, T-04-54 [informational]; T-09-49): the DELETE backstop. The service never
    // hard-deletes a post (it soft-deletes), so a member lane that issued `delete from feed_posts` would
    // be a regression, and the tenant isolation policy alone would let it remove ANY post of the tenant.
    // RESTRICTIVE, so it ANDs with the isolation policy and can only narrow: a `member` claim may delete
    // only a row it wrote; the admin and the system lanes keep every delete. A null role makes the
    // predicate null, which denies (fail closed). The UPDATE half is not a policy but the BEFORE UPDATE
    // guard `feed_posts_member_update_guard` (`*_feed_member_update_guard.sql`): the counter triggers
    // run as the invoker, and a USING-filtered UPDATE would match zero rows WITHOUT an error.
    pgPolicy('feed_posts_member_delete_gate', {
      as: 'restrictive',
      for: 'delete',
      to: authenticatedRole,
      using: sql`app.tenant_role() <> 'member' or author_user_id = app.user_id()`,
    }),
  ],
).enableRLS();

/**
 * A post's media, as an ORDERED COLLECTION (FEED-01, D-53) — never as columns on `feed_posts`.
 *
 * `feed_posts` deliberately carries NO singular per-asset column ("the post's image", "the post's
 * video", "the post's cover"). A single-image post is the ONE-ROW case of this table, not a special
 * column: two sources of truth for the same fact would make the carousel's ordering ambiguous and
 * would turn D-53's rule into a coordination problem between columns instead of a referential
 * check. A grep gate in 04-04's acceptance criteria pins that absence.
 *
 * **D-53 IS ENFORCED HERE, DECLARATIVELY AND RACE-FREE.** The mechanism is the same composite-foreign-key
 * technique `feed_comments_parent_fk` uses for the one reply level:
 *
 *   1. `feed_posts` carries exactly ONE `media_kind` (`'none' | 'gallery' | 'video'`) and a
 *      `unique (id, media_kind)` so that pair is nameable;
 *   2. every media row carries a REDUNDANT `post_media_kind` and a composite foreign key
 *      `(post_id, post_media_kind) -> feed_posts(id, media_kind)`, so a row can only claim a value
 *      its parent actually has;
 *   3. `feed_post_media_kind_chk` binds `kind = 'image'` to `post_media_kind = 'gallery'` and
 *      `kind = 'video'` to `post_media_kind = 'video'`.
 *
 * Because a post has exactly one `media_kind`, an image row and a video row CANNOT COEXIST: whichever
 * comes second names a `(post_id, post_media_kind)` pair that does not exist and fails with SQLSTATE
 * 23503 (or 23514 if it lies about its own `kind`). A `before insert` trigger that counted sibling
 * rows instead would be a read-then-write with no lock — two concurrent inserts could both observe
 * "no video yet" and both succeed, producing exactly the post no renderer can draw. Do not
 * "simplify" the redundant column away: it is the whole mechanism.
 *
 * A `kind = 'file'` row places NO constraint on the parent (the check accepts all three parent
 * values), so an announcement may be photos plus a PDF, a video plus a PDF, or text plus a PDF.
 *
 * The row stores an ASSET ID and a POSITION. It never stores a URL, a signed token or a byte:
 * images render through the stable `/v1/media/{assetId}/{variant}` redirect on every fetch (R-05,
 * TENANT-04) and the bytes live in the private `media` bucket the Phase 3 broker owns (MEDIA-01).
 */
export const feedPostMedia = pgTable(
  'feed_post_media',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    postId: uuid('post_id')
      .notNull()
      .references(() => feedPosts.id, { onDelete: 'cascade' }),
    /** Redundant on purpose — the second half of `feed_post_media_kind_fk`. See the docblock. */
    postMediaKind: text('post_media_kind').notNull(),
    /** The Phase 3 broker's asset. Never a URL, never a signed token (MEDIA-01, TENANT-04). */
    mediaAssetId: uuid('media_asset_id')
      .notNull()
      .references(() => mediaAssets.id),
    /** 'image' | 'video' | 'file' — the same vocabulary as `media_assets.kind`. */
    kind: text().notNull(),
    /** The array index the composer sent. THE gallery order; a reorder is a reorder of this. */
    position: integer().notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The callback form, not a column-level `.references()`: a composite foreign key has no
    // column-level spelling (the same reason `feed_comments_parent_fk` is written this way).
    foreignKey({
      columns: [t.postId, t.postMediaKind],
      foreignColumns: [feedPosts.id, feedPosts.mediaKind],
      name: 'feed_post_media_kind_fk',
    }).onDelete('cascade'),
    // Half two of the XOR. Paired with the foreign key above and the parent's single `media_kind`,
    // an image row and a video row on one post are mutually exclusive AT THE INDEX.
    check(
      'feed_post_media_kind_chk',
      sql`(kind = 'image' and post_media_kind = 'gallery')
       or (kind = 'video' and post_media_kind = 'video')
       or (kind = 'file' and post_media_kind in ('none','gallery','video'))`,
    ),
    // At most ONE video per post — PARTIAL, so the image and file rows (which may be many) are not
    // caught by it. A second video insert fails 23505 here, not in application code.
    uniqueIndex('feed_post_media_video_uq').on(t.postId).where(sql`kind = 'video'`),
    // Stable, gap-free ordering per kind: two rows cannot claim slide 3, so the carousel's order is
    // a fact of the data rather than of whatever order the rows happened to come back in.
    uniqueIndex('feed_post_media_position_uq').on(t.postId, t.kind, t.position),
    // `tenant_id` first (01-08 convention); `position` last so the projection's ordered read is
    // delivered by the index rather than sorted.
    index('feed_post_media_tenant_post_idx').on(t.tenantId, t.postId, t.position),
    // 08.2 (RESEARCH Pattern 7): "which posts carry this asset", the lookup of the feed body of
    // `app.media_asset_hidden(uuid)` (`*_feed_gate_lookups.sql`), which video playback asks before
    // minting tokens. No other index leads with `media_asset_id`.
    index('feed_post_media_tenant_asset_idx').on(t.tenantId, t.mediaAssetId),
    tenantIsolationPolicy('feed_post_media_tenant_isolation'),
    // 09-14 (WR-07, SOCIAL-03, T-04-54 [informational]; T-09-49): a post's media is written only by the
    // post's author (the service attaches it in the author's own lane, on create and edit) or by staff.
    // Three RESTRICTIVE policies, one per write command, so each ANDs with the tenant isolation policy and
    // can only narrow it: a `member` claim cannot attach, reorder or remove the media of a post it did not
    // write, even if a service statement regresses. The inner `feed_posts` read runs under the post's own
    // RLS and qualifies the outer column with the table name, exactly as `feed_comments_community_gate`
    // does. A null role makes the predicate null, which denies (fail closed).
    pgPolicy('feed_post_media_member_insert_gate', {
      as: 'restrictive',
      for: 'insert',
      to: authenticatedRole,
      withCheck: sql`app.tenant_role() <> 'member' or exists (select 1 from public.feed_posts p where p.id = feed_post_media.post_id and p.author_user_id = app.user_id())`,
    }),
    pgPolicy('feed_post_media_member_update_gate', {
      as: 'restrictive',
      for: 'update',
      to: authenticatedRole,
      using: sql`app.tenant_role() <> 'member' or exists (select 1 from public.feed_posts p where p.id = feed_post_media.post_id and p.author_user_id = app.user_id())`,
      withCheck: sql`app.tenant_role() <> 'member' or exists (select 1 from public.feed_posts p where p.id = feed_post_media.post_id and p.author_user_id = app.user_id())`,
    }),
    pgPolicy('feed_post_media_member_delete_gate', {
      as: 'restrictive',
      for: 'delete',
      to: authenticatedRole,
      using: sql`app.tenant_role() <> 'member' or exists (select 1 from public.feed_posts p where p.id = feed_post_media.post_id and p.author_user_id = app.user_id())`,
    }),
  ],
).enableRLS();

/**
 * The comment thread (FEED-05, FEED-06, D-59..D-62) — and the one place in this phase where a
 * REQUIREMENT is enforced by the database rather than by the API.
 *
 * **The one reply level is DECLARATIVE.** `depth`, the redundant `parent_depth`, the
 * `unique (id, depth)` and the composite self-referencing foreign key
 * `(parent_id, parent_depth) -> (id, depth)` together make a reply-to-a-reply impossible: the only
 * `(id, depth)` pair a reply may name is one whose `depth` is 0, so a reply (depth 1) can never be
 * a parent. A `before insert` trigger that read the parent row instead would be a read-then-write
 * with no lock — two concurrent inserts could both observe `parent.parent_id is null` and both
 * succeed, producing exactly the three-level thread the constraint exists to forbid. The foreign
 * key is enforced by an index and cannot race, needs no `security definer` function and no
 * `search_path` hardening.
 *
 * **STORY-05 rides the SAME mechanism, widened by one column (05-07).** The roadmap says twice that
 * a story comment cannot be replied to or liked. A stored generated `target_kind` makes the row's
 * target visible to a referential check; `unique (id, depth, target_kind)` makes the triple
 * nameable; and the self foreign key below is THREE columns, so the only parent a reply may name is
 * `(parent, 0, 'post')`. A story comment's triple is `(id, 0, 'story')` — unreachable. The
 * `feed_likes` half is the same technique with two columns instead of three.
 *
 * The refusals a caller will actually see (verified against this project's Postgres 17.6):
 *   - reply to a reply                  -> SQLSTATE 23503 on `feed_comments_parent_fk`
 *   - lying about `parent_depth`/`depth`-> SQLSTATE 23514 on `feed_comments_parent_shape_chk`
 *   - reply to a story comment, honest  -> SQLSTATE 23514 on `feed_comments_parent_shape_chk`
 *   - reply to a story comment, lying   -> SQLSTATE 23503 on `feed_comments_parent_fk`
 * `packages/modules/feed/server/service.ts` maps the first two to `400 VALIDATION_FAILED
 * { comment: 'reply_depth_exceeded' }` and `packages/modules/stories/server/service.ts` maps the
 * story pair to `{ comment: 'story_comment_no_reply' }` — two refusals, two codes, because one code
 * would make one of the two pt-BR sentences wrong. There is deliberately NO application-level depth
 * or target check anywhere: one would pass a test suite while the constraint was missing.
 *
 * THREE MORE THINGS A REVIEWER MUST NOT "FIX":
 *
 * 1. **The self-reference uses the `foreignKey({ columns, foreignColumns })` CALLBACK form**, not a
 *    column-level `.references(() => feedComments.id)`. The column-level form on a self-referencing
 *    column is what trips TypeScript's circularity check and forces a widened column-type
 *    annotation to break it.
 * 2. **`story_id` carries its real foreign key since 05-05**, and the constraint is declared in
 *    `*_stories.sql` as HAND-WRITTEN SQL rather than as a `.references(() => stories.id)` here.
 *    That is not a shortcut: a column-level reference would force
 *    `"@rede-social/module-stories": "workspace:*"` into this package, and `turbo boundaries` denies a
 *    `module -> module` package edge (`turbo.json`'s `module.dependencies.allow` is
 *    `["kernel", "contracts", "tooling"]`). The same resolution 05-03 reached for
 *    `feed_posts_community_fk`. `feed_comments_target_chk` still pins "exactly one target", so
 *    Phase 5 added the reference and nothing else.
 * 3. **`deleted_at` stays OUT of the RLS policy** (the `feed_posts` rule, restated): Phase 8's
 *    MODER-01 must see removed rows through the tenant lane, so `deleted_at is null` lives in every
 *    read query instead.
 *
 * `like_count` is TRIGGER-OWNED, exactly like the post counters (see `*_feed_counters.sql`).
 */
export const feedComments = pgTable(
  'feed_comments',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    /** Exactly one of `post_id` / `story_id` is set — see `feed_comments_target_chk`. */
    postId: uuid('post_id').references(() => feedPosts.id, { onDelete: 'cascade' }),
    /** Phase 5's story comments. `feed_comments_story_fk` is hand-written SQL — see fact 2 above. */
    storyId: uuid('story_id'),
    /**
     * STORED GENERATED (05-07). The row's target as a single value a REFERENTIAL CHECK can see —
     * `'post'` when the post target is present, `'story'` otherwise, which `feed_comments_target_chk`
     * makes total. No application statement can lie about it and no trigger has to keep it true.
     */
    targetKind: text('target_kind').generatedAlwaysAs(
      sql`case when post_id is not null then 'post' else 'story' end`,
    ),
    /**
     * Redundant on purpose, exactly as `parent_depth` is: the THIRD column of the composite self
     * foreign key. `feed_comments_parent_shape_chk` pins it to `'post'`, so the only triple a reply
     * may name is `(parent, 0, 'post')` — and a story comment's triple is `(id, 0, 'story')`, which
     * no legal value reaches. STORY-05's first half is that sentence.
     */
    parentTargetKind: text('parent_target_kind'),
    /** Generic authorship, the `feed_posts` rule restated (FEED-08 / SCHEMA-CONVENTIONS §(c).1). */
    authorUserId: uuid('author_user_id')
      .notNull()
      .references(() => users.id),
    /** Plain text with newlines preserved (D-54). URLs are auto-linked at RENDER time, never stored as HTML. */
    body: text().notNull(),
    /** 0 = root, 1 = reply. There is no legal third value — `feed_comments_parent_shape_chk` says so. */
    depth: smallint().notNull().default(0),
    parentId: uuid('parent_id'),
    /**
     * Redundant on purpose: it is the second half of the composite foreign key, which is what makes
     * "a reply may only point at a ROOT" a structural fact rather than an application convention.
     */
    parentDepth: smallint('parent_depth'),
    /** Trigger-owned (`app.feed_like_count()`). Application code never writes this. */
    likeCount: integer('like_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** D-61: a member soft-deletes their OWN comment. The row stays for Phase 8 moderation. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /**
     * Who soft-deleted the row (08-01, D-334, SCHEMA-CONVENTIONS §(d).2): the author, or the
     * moderator who removed it — and, on a root's cascade, the same actor on every reply it took
     * down. Null for legacy rows and for the replies the 08-01 orphan repair soft-deleted, which is
     * what keeps those repaired rows identifiable. NO foreign key, for the `moderation_log` reason: a
     * deleted account must never be blocked by, or cascade into, the evidence of a removal.
     */
    deletedByUserId: uuid('deleted_by_user_id'),
  },
  (t) => [
    // The targets of the two composite foreign keys below. `id` is already the primary key, so
    // both are logically redundant — they exist ONLY so a child row can name "(this id) AND (that
    // id's depth) AND (that id's target)" in a single referential check. The two-column
    // `(id, target_kind)` pair is what `feed_likes_comment_fk` points at.
    unique('feed_comments_id_depth_kind_uq').on(t.id, t.depth, t.targetKind),
    unique('feed_comments_id_kind_uq').on(t.id, t.targetKind),
    foreignKey({
      columns: [t.parentId, t.parentDepth, t.parentTargetKind],
      foreignColumns: [t.id, t.depth, t.targetKind],
      name: 'feed_comments_parent_fk',
    }).onDelete('cascade'),
    // The two — and only two — legal shapes. Anything else is a 23514 before it reaches a row.
    //
    // EVERY EQUALITY IS GUARDED BY AN EXPLICIT `is not null`, AND THAT IS NOT DEFENSIVE STYLING.
    // SQL is three-valued: a CHECK passes unless it evaluates to FALSE, so an unguarded equality
    // against a nullable column evaluates to NULL and the branch — and therefore the whole
    // constraint — is SATISFIED. Phase 4's version of this check had exactly that hole: a row with
    // a `parent_id` and a NULL `parent_depth` made the second branch `true AND NULL AND true` =
    // NULL and INSERTED. The composite foreign key did not catch it either, because MATCH SIMPLE
    // does not enforce a composite key when ANY of its columns is null — so the two must be written
    // together and probed together. Verified against this project's Postgres 17.6 and asserted in
    // `supabase/tests/090-feed.sql` (the Phase 4 file, where the hole was) and in
    // `supabase/tests/110-communities-stories.sql`.
    check(
      'feed_comments_parent_shape_chk',
      sql`(parent_id is null and parent_depth is null and parent_target_kind is null and depth = 0)
       or (parent_id is not null
           and parent_depth is not null and parent_depth = 0
           and parent_target_kind is not null and parent_target_kind = 'post'
           and depth = 1)`,
    ),
    // SCHEMA-CONVENTIONS §(e).3: exactly one target, so Phase 5 reuses the table with no rewrite.
    check('feed_comments_target_chk', sql`num_nonnulls(post_id, story_id) = 1`),
    // D-62's root list verbatim — `order by created_at desc, id desc` over the live roots of one
    // post. `id` is in the index because it is in the order: ties are impossible, so a page
    // boundary can neither duplicate nor skip.
    // `.nullsFirst()` for the same reason the post index carries it: `order by created_at desc`
    // is `desc NULLS FIRST`, and an index built `DESC NULLS LAST` cannot deliver that ordering.
    index('feed_comments_tenant_post_root_idx')
      .on(t.tenantId, t.postId, t.createdAt.desc().nullsFirst(), t.id.desc().nullsFirst())
      .where(sql`parent_id is null`),
    // D-62's reply list verbatim — `order by created_at, id` under one root. The OPPOSITE direction
    // from the roots, which is why it is a second index and not a reuse of the first.
    index('feed_comments_tenant_parent_idx').on(t.tenantId, t.parentId, t.createdAt, t.id),
    // Phase 08.7's dashboard window scans (R-Risk 1): one tenant's comments between two instants.
    index('feed_comments_tenant_created_idx').on(t.tenantId, t.createdAt),
    // D-83's story list — ASCENDING, and it is a THIRD index rather than a reuse of the DESC one
    // above for a reason that is not stylistic. A story's comments are a FLAT conversation, so they
    // run forward in time; a post's ROOT comments run backward because that list is a ranking of
    // threads and a story has no threads. Serving an `asc` order from a `DESC NULLS FIRST` index is
    // a backward scan, and the keyset comparison the cursor envelope carries (`<` for `desc`, `>`
    // for `asc` — `keysetComparison` in `@rede-social/core/server/paging`) cannot page one: page 2 would
    // silently repeat or skip rows. One index, one direction, one comparison (Pitfall 8).
    //
    // `deleted_at is null` is IN the predicate here, unlike the post index: the story list has no
    // second read that wants removed rows, and including it keeps a soft-deleted comment out of the
    // index entirely rather than out of the result by a filter.
    index('feed_comments_tenant_story_root_asc_idx')
      .on(t.tenantId, t.storyId, t.createdAt, t.id)
      .where(sql`parent_id is null and deleted_at is null`),
    tenantIsolationPolicy('feed_comments_tenant_isolation'),
    // 08.2 (D-356, STORE-15; RESEARCH Pattern 2): the community gate on comments. RESTRICTIVE, so it
    // ANDs with the isolation policy. A POST comment (root or reply) is visible only when its post is
    // visible AND the post's community is not locked for the caller, so the sample's comments and a
    // hidden post's comments are invisible: replies, threads, comment likes and deletes by comment id
    // all miss (bare 404) even in a route that forgot its guard. The inner `feed_posts` read is itself
    // RLS-scoped. Pitfall 14: the leading `post_id is null` keeps every STORY comment (`post_id` null,
    // `story_id` set) exactly as visible as before.
    pgPolicy('feed_comments_community_gate', {
      as: 'restrictive',
      for: 'select',
      to: authenticatedRole,
      using: sql`post_id is null or exists (
        select 1 from public.feed_posts p
         where p.id = feed_comments.post_id
           and (p.community_id is null or p.community_id <> all (${LOCKED_COMMUNITY_IDS})))`,
    }),
    // 11.1-03 (D-888, D-892; BPERM-07): the buyer's COMMENT gate. RESTRICTIVE, INSERT only, so READING IS NEVER
    // REDUCED (UI-D-890): `feed_comments_community_gate` above and every select policy stay exactly as they are. A
    // root comment and a reply both name the post, so one check covers both: the post must be readable by the caller
    // (the inner `feed_posts` read is itself RLS-scoped) and its community must not be one where the caller's union of
    // product grants lacks `comment` (`app.community_action_denied_ids`: a community with no linked product is never
    // in it, staff by claim get the empty set, a null role denies). A STORY comment (`post_id` null) passes untouched.
    // The policy evaluates in the INSERT statement's own snapshot, so a flag edit or a revoke committed between the
    // service guard (plan 08, 403 before any write) and this insert is seen (42501); a revoke committed AFTER the
    // insert leaves the comment in place (D-887).
    pgPolicy('feed_comments_community_insert_gate', {
      as: 'restrictive',
      for: 'insert',
      to: authenticatedRole,
      withCheck: sql`post_id is null or exists (
        select 1 from public.feed_posts p
         where p.id = feed_comments.post_id
           and (p.community_id is null or p.community_id <> all (${DENIED_COMMENT_COMMUNITY_IDS})))`,
    }),
    // 09-14 (WR-07, SOCIAL-03, T-04-54 [informational]; T-09-49): the DELETE backstop on comments. The
    // service soft-deletes (an UPDATE of `deleted_at`), so a member lane that hard-deletes a comment is a
    // regression. RESTRICTIVE: a `member` claim may delete only a comment it wrote; staff keep every
    // delete. DELIBERATELY no UPDATE guard on this table: a root author soft-deletes their root together
    // with every live reply in one statement, replies written by OTHER members included (D-334), and the
    // like counter moves `feed_comments.like_count` as the invoker, so a guard would refuse both
    // legitimate paths. The audience of a comment is already enforced through `feed_posts` by
    // `feed_comments_community_gate`. A null role denies (fail closed).
    pgPolicy('feed_comments_member_delete_gate', {
      as: 'restrictive',
      for: 'delete',
      to: authenticatedRole,
      using: sql`app.tenant_role() <> 'member' or author_user_id = app.user_id()`,
    }),
    // 10-04 (D-705, MSTORY-04; T-10-09): the STORY gate on comments. Before this phase a story's comments
    // carried no story gate in RLS (every story was the organization's, so the tenant isolation was the
    // whole rule); a member story is visible to its audience only, so its comments must follow. RESTRICTIVE
    // twice: `for select` hides a member story's comments from a lane that cannot read the story, and `for
    // insert` refuses a comment written on one (42501). The inner `exists (select 1 from public.stories s)`
    // runs under the CALLER's RLS, so it answers by `stories_audience_gate` (`stories` module): the two
    // agree by construction. A post comment (`story_id` null) passes untouched (the post gates above are
    // unchanged).
    pgPolicy('feed_comments_story_gate', {
      as: 'restrictive',
      for: 'select',
      to: authenticatedRole,
      using: sql`story_id is null or exists (select 1 from public.stories s where s.id = feed_comments.story_id)`,
    }),
    pgPolicy('feed_comments_story_insert_gate', {
      as: 'restrictive',
      for: 'insert',
      to: authenticatedRole,
      withCheck: sql`story_id is null or exists (select 1 from public.stories s where s.id = feed_comments.story_id)`,
    }),
  ],
).enableRLS();

/**
 * Likes (FEED-04, FEED-06) — ONE table for the behaviour, with TYPED targets.
 *
 * **This deliberately follows SCHEMA-CONVENTIONS §(e).3, not §(e).1.** §(e).1 sketches a POLYMORPHIC
 * pair — an untyped kind column beside an untyped id column. Such a pair cannot carry a foreign key,
 * so deleting a post would leave orphan like rows and the counter triggers would have nothing to
 * cascade from. §(e).3's nullable-FK form — nullable target columns, a CHECK that exactly one is
 * set, and one PARTIAL unique index per target — keeps referential integrity AND is what the ROADMAP
 * Phase 4 note specifies. The same sentence is repeated in `*_feed_counters.sql` so a future
 * reviewer does not "fix" this back into a polymorphic pair. What §(e).1 actually forbids — a
 * separate like table per content type — is still forbidden here: one behaviour, ONE table.
 *
 * **The partial unique indexes are the IDEMPOTENCY ARBITER, not application code.** A like is
 * `insert … on conflict … do nothing`: a double-tap (or a retried request, or five concurrent
 * requests) inserts zero extra rows, fires no trigger and changes no counter, because the index
 * decides — there is no read-then-write window to lose. A repeat like therefore answers 200 with
 * the CURRENT state and must NEVER answer 409; a 409 would surface as an error toast on every
 * double-tap gesture.
 *
 * `kind` exists so V2's emoji reactions (V2-CONT-06) are new VALUES in this column rather than a
 * new table. `story_id` is Phase 5's target; its foreign key (`feed_likes_story_fk`) is declared in
 * `*_stories.sql` as hand-written SQL for the MOD-02 boundary reason spelled out on `feedComments`
 * above — a `.references(() => stories.id)` here would need a forbidden `module -> module` package
 * dependency.
 */
export const feedLikes = pgTable(
  'feed_likes',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    postId: uuid('post_id').references(() => feedPosts.id, { onDelete: 'cascade' }),
    commentId: uuid('comment_id').references(() => feedComments.id, { onDelete: 'cascade' }),
    /**
     * Redundant on purpose (05-07): the second column of `feed_likes_comment_fk`, which points at
     * `feed_comments (id, target_kind)`. `feed_likes_comment_kind_chk` pins it to `'post'`, so the
     * only pair a like may name is `(comment, 'post')` — and a story comment's pair is
     * `(id, 'story')`. STORY-05's second half: a story comment is not likeable, at the index.
     */
    commentTargetKind: text('comment_target_kind'),
    /** Phase 5's story likes. `feed_likes_story_fk` is hand-written SQL — see the note above. */
    storyId: uuid('story_id'),
    /** V2-CONT-06: emoji reactions are new values here, never a new table. */
    kind: text().notNull().default('like'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('feed_likes_target_chk', sql`num_nonnulls(post_id, comment_id, story_id) = 1`),
    // STORY-05's second half, and — like the comment shape check above — every equality is guarded
    // by an explicit `is not null`. The naive form
    // `(comment_id is null and comment_target_kind is null) or (comment_id is not null and comment_target_kind = 'post')`
    // was PROBED against this project's Postgres and ACCEPTED a row with `comment_id` set and a
    // NULL discriminator; MATCH SIMPLE then skipped `feed_likes_comment_fk` entirely and the story
    // comment was liked. The CHECK and the foreign key are one mechanism: neither closes it alone.
    check(
      'feed_likes_comment_kind_chk',
      sql`(comment_id is null and comment_target_kind is null)
       or (comment_id is not null
           and comment_target_kind is not null and comment_target_kind = 'post')`,
    ),
    // The referential half. The column-level `.references()` on `comment_id` above stays: it is the
    // ordinary "the comment must exist" rule, and this one is the narrower "…and it must be a POST
    // comment". Together they mean a like on a story comment fails 23514 when it names the target
    // honestly and 23503 when it lies, because no legal pair finds a story comment.
    foreignKey({
      columns: [t.commentId, t.commentTargetKind],
      foreignColumns: [feedComments.id, feedComments.targetKind],
      name: 'feed_likes_comment_fk',
    }).onDelete('cascade'),
    // One per target, PARTIAL: a NULL target column would otherwise make every row distinct under a
    // plain unique index (NULLs never conflict), so the constraint would enforce nothing.
    uniqueIndex('feed_likes_post_uq').on(t.userId, t.postId).where(sql`post_id is not null`),
    uniqueIndex('feed_likes_comment_uq')
      .on(t.userId, t.commentId)
      .where(sql`comment_id is not null`),
    uniqueIndex('feed_likes_story_uq').on(t.userId, t.storyId).where(sql`story_id is not null`),
    index('feed_likes_tenant_post_idx').on(t.tenantId, t.postId),
    // Phase 08.7's dashboard window scans (R-Risk 1): one tenant's likes between two instants.
    index('feed_likes_tenant_created_idx').on(t.tenantId, t.createdAt),
    tenantIsolationPolicy('feed_likes_tenant_isolation'),
    // 08.2 (D-356, STORE-15; RESEARCH Pattern 2, P60): a like cannot be WRITTEN on locked content.
    // RESTRICTIVE insert check: the post branch refuses the sample (visible, but in a locked
    // community) and a hidden post; the comment branch refuses a comment that
    // `feed_comments_community_gate` hides. The service refuses first (403 / 404, before any write);
    // this is the structural backstop, so a like that passed the guard just before a link committed
    // still raises 42501. Story likes (`post_id` and `comment_id` null) pass both branches. Existing
    // likes are untouched (no update/delete restriction, P59).
    //
    // 11.1-03 (D-888, D-891, D-892; BPERM-06): the DENIED term. A buyer whose union of product grants lacks
    // `like` in the post's community is refused 42501 too: `p.community_id <> all (DENIED_LIKE)`, beside the
    // locked term (locked answers first in the service; a locked community is also in the denied set, which is
    // consistent and harmless). The heart on a comment is a row of this same table, so it follows the SAME
    // flag: the comment branch reaches the post through a LEFT join, so a STORY comment (no post) has
    // `p.community_id is null` and passes the policy, then reaches the foreign key exactly as before (the
    // 400 `story_comment_not_likeable` stays a 400, never a 500). A community with no linked product is never
    // in the denied set; staff by claim get the empty set. Deleting a like is not an insert: this gate never
    // touches it (the service guard of plan 08 owns the buyer who lost `like`).
    pgPolicy('feed_likes_community_gate', {
      as: 'restrictive',
      for: 'insert',
      to: authenticatedRole,
      withCheck: sql`(post_id is null or exists (
          select 1 from public.feed_posts p
           where p.id = feed_likes.post_id
             and (p.community_id is null
                  or (p.community_id <> all (${LOCKED_COMMUNITY_IDS})
                      and p.community_id <> all (${DENIED_LIKE_COMMUNITY_IDS})))))
        and (comment_id is null or exists (
          select 1 from public.feed_comments c
            left join public.feed_posts p on p.id = c.post_id
           where c.id = feed_likes.comment_id
             and (p.community_id is null
                  or (p.community_id <> all (${LOCKED_COMMUNITY_IDS})
                      and p.community_id <> all (${DENIED_LIKE_COMMUNITY_IDS})))))`,
    }),
    // 10-04 (D-705, MSTORY-04; T-10-09): the STORY gate on likes, the twin of `feed_comments_story_gate`
    // above (same reason, same inner `exists` under the caller's RLS, so a member story's audience is the
    // only lane that reads or writes its likes). A like on a post or a comment (`story_id` null) passes.
    pgPolicy('feed_likes_story_gate', {
      as: 'restrictive',
      for: 'select',
      to: authenticatedRole,
      using: sql`story_id is null or exists (select 1 from public.stories s where s.id = feed_likes.story_id)`,
    }),
    pgPolicy('feed_likes_story_insert_gate', {
      as: 'restrictive',
      for: 'insert',
      to: authenticatedRole,
      withCheck: sql`story_id is null or exists (select 1 from public.stories s where s.id = feed_likes.story_id)`,
    }),
  ],
).enableRLS();

/**
 * The per-tenant link-preview cache (MEDIA-04, T-04-34).
 *
 * **`unique (tenant_id, url_hash)` IS THE PRIVACY BOUNDARY, not a performance detail.** A global
 * cache keyed on the URL alone would be cheaper and would leak: any tenant could probe whether a
 * given link had already been resolved and learn what another organisation had shared. The key is
 * scoped to the tenant, so the same article posted in two communities is two rows and two fetches —
 * that is the price of the isolation the product's core value rests on. `pgTAP` asserts BOTH
 * directions: a second insert of the same hash in ONE tenant collides (23505), and the same hash in
 * two tenants inserts twice.
 *
 * The same uniqueness is also the "no second outbound fetch" mechanism: `createPost` does
 * `insert … on conflict (tenant_id, url_hash) do nothing`, and only a NEWLY created row enqueues an
 * unfurl job. A cache hit reuses the resolved row and issues no request at all.
 *
 * `image_asset_id` is a SLOT, deliberately left null in V1 — see `server/unfurl/job.ts`. Copying a
 * remote thumbnail into Storage is the work that would fill it; until then the card renders
 * body-only rather than hot-linking a remote host into a tenant's branded page.
 *
 * `status` is the whole rendering contract (UI-D-11): the card draws ONLY on `'resolved'`. A
 * `'pending'` or `'failed'` row renders as the bare auto-linked URL already in the caption, because
 * a skeleton that may never resolve is indistinguishable from a broken one.
 */
export const feedLinkPreviews = pgTable(
  'feed_link_previews',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    /** sha256 of the NORMALISED url (`server/unfurl/guard.ts`), so two spellings share one row. */
    urlHash: text('url_hash').notNull(),
    url: text().notNull(),
    /** 'pending' | 'resolved' | 'failed' — see `feed_link_previews_status_chk`. */
    status: text().notNull().default('pending'),
    title: text(),
    description: text(),
    siteName: text('site_name'),
    /** 'youtube' | 'vimeo' when the target resolved through oEmbed; null for an ordinary OG page. */
    provider: text(),
    providerVideoId: text('provider_video_id'),
    /** The V1 null slot — see the docblock. */
    imageAssetId: uuid('image_asset_id').references(() => mediaAssets.id),
    /** A MACHINE code ('blocked' | 'timeout' | 'unreachable' | 'no_metadata'), never a message. */
    failureReason: text('failure_reason'),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('feed_link_previews_tenant_url_uq').on(t.tenantId, t.urlHash),
    check('feed_link_previews_status_chk', sql`${t.status} in ('pending','resolved','failed')`),
    tenantIsolationPolicy('feed_link_previews_tenant_isolation'),
  ],
).enableRLS();
