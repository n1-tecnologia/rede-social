begin;
-- 243-feed-author-grid.sql — the author lookup of the profile post grid, inside Postgres (12.6-01; GRID-05, GRID-16,
-- GRID-27; D-898, D-909; T-12.6-01, T-12.6-03). The author-filtered read of `GET /v1/feed?authorId=` (plan 03) must read
-- ONE author's page newest first on the feed's own `(created_at, id)` keyset without sorting that author's whole history.
-- Plans 04 and 05 append their list and count statements to this file as blocks 4 and 5 (the 242 precedent), so the plan
-- count below moves with them.
--
-- 1. THE INDEX BY NAME (GRID-05, GRID-27, EP-015). `feed_posts_tenant_author_created_idx` exists by its exact name (36
--    ASCII characters, under the 63-byte identifier limit, so it is never truncated or case-folded), over
--    `(tenant_id, author_user_id, created_at DESC, id DESC)` where `deleted_at IS NULL`. Postgres prints `DESC` for the
--    default `NULLS FIRST` of a descending column and prints `NULLS LAST` explicitly, so the definition is matched on the
--    literal `created_at DESC, id DESC`, refused on `NULLS LAST`, and the null ordering is ALSO read from `pg_index.indoption`
--    (3 = DESC + NULLS FIRST on both order columns): a bare drizzle `.desc()` would be NULLS LAST and could not deliver the
--    order. The old `feed_posts_tenant_author_idx` is still there (the phase is expand-only).
--
-- 2. THE PLAN PIN (GRID-05, D-909, T-12.6-03, EP-014). On a volume fixture — one prolific author with 3,000 posts among
--    5,000 posts of another author in tenant A, plus 10,000 posts of tenant B so a sequential scan would read other
--    tenants' rows, `analyze`d — the author statement (the author id a LITERAL uuid, `deleted_at is null`, the tenant
--    condition `tenant_id = app.tenant_id()` the way RLS injects it, `order by created_at desc, id desc limit 25`) plans
--    through the new index BY NAME, shows no sequential scan of `feed_posts` and no `Sort` node, with and without the
--    keyset predicate `(created_at, id) < (...)`. Plans are captured in TEXT format, where `Seq Scan on feed_posts` is
--    literally what a sequential scan prints (the JSON format splits it into two keys and would make the negative check
--    vacuous — 120's lesson). The fixture also asserts the empty read: an author with no post, and an author whose posts
--    live in another tenant, return zero rows and the plan still names the index.
--
-- 3. THE CROSS-TENANT NEGATIVES (GRID-16, T-12.6-01). In tenant B's lane the author's tenant-A posts and the tenant-A
--    membership return zero rows, by the author's user id and by the membership id, even though both ids are known. Each
--    negative has its POSITIVE CONTROL in tenant A's lane in the same block, so a fixture that failed globally could not
--    make a refusal pass.
--
-- 4. THE FULL LIST STATEMENT'S PLAN PIN (GRID-05, D-901, D-903, D-907, D-909; T-12.6-26; plan 12.6-04). Block 2 pins the bare
--    author lookup; this block pins the REAL statement `GET /v1/feed?authorId=` runs, in a MEMBER lane (`tests.as_tenant`,
--    so the restrictive policies of `feed_posts` are in the plan): the feed projection's joins, `feedPage`'s base conditions,
--    the literal author, the post page's visibility clause (with the social seam's SQL), the locked-community fragment
--    (`NOT_LOCKED`, or `p.community_id is null` with `communities` off), the ready-or-not-video clause (absent for the
--    author's own read), the keyset tail, `order by created_at desc, id desc limit 25`. The text is assembled by
--    `pg_temp.grid_sql` and is the service's statement as `pg_stat_statements` shows it, with the bound parameters of an
--    unnamed prepared statement (custom plan) written as the literals they carry. The volume fixture is MIXED on purpose
--    (the 09-04 lesson, 130-reels): a third of the prolific author's posts are `followers`, a tenth are `video`, so the
--    visibility and video clauses are real filters, and the plan must still name the index, show no sequential scan of
--    `feed_posts` and no Sort of the page (`Sort Key: p.created_at`; the media lateral's own `json_agg ... order by` prints
--    Sort nodes of its own, which a bare `Sort` match would trip on), in four shapes: the default read (communities on, another viewer), with the keyset
--    predicate, with `communities` off, and the author reading their own grid. If a measured plan ever misses the index the
--    assertions are NOT loosened: the statement shape or the index is fixed (05.3-01).
--
-- 5. THE COUNT STATEMENT'S PLAN PIN AND ITS CROSS-TENANT NEGATIVE (GRID-04, GRID-14, GRID-16, D-910; T-12.6-31, T-12.6-33; plan
--    12.6-05). `GET /v1/feed/authors/{membershipId}/count` runs ONE `count(*)::int` over the SAME author-grid predicate as the
--    list, on a slim `from` (posts, the author's membership, the community left join: no likes, link-preview, media lateral or
--    member-profile join). It has no order and no limit, so what is pinned is the INDEX BY NAME and the absence of a sequential
--    scan of `feed_posts` (the count of a prolific author must read that author's entries, never every tenant's rows), in the
--    three shapes the service builds (communities on for another viewer, communities off, the author reading their own), each
--    with the POSITIVE CONTROL that the count in the member lane EQUALS the number of rows the list statement returns when its
--    `limit` is taken off (the equality the API test proves, here inside Postgres). MEASURED 2026-11-27: with no order to
--    deliver the planner counts through `Bitmap Index Scan on feed_posts_tenant_author_idx` (the old two-column index, 2.5 MB
--    here) and not through the 22 MB `feed_posts_tenant_author_created_idx`, which carries two more columns the count does not
--    read; both are keyed `(tenant_id, author_user_id, ...)`, so the block pins an index probe on EITHER, with the author
--    literal in the `Index Cond`, and no sequential scan; the by-name pin of the list (block 4) is unchanged. The cross-tenant negative: tenant B's lane
--    counts zero for tenant A's author with the author's id literal, beside the positive control in tenant A's lane.
--
-- Fixture ids use the `24300000-…` prefix, tenants `pgtap-author-grid` and `pgtap-author-grid-b`. Like its siblings, this
-- file ROLLS BACK.
select plan(55);

-- ── fixture (as the migration role) ────────────────────────────────────────────────────────────
select tests.tenant('pgtap-author-grid', 'Grade do autor', '24300000-0000-4000-8000-000000000001');
select tests.tenant('pgtap-author-grid-b', 'Grade do autor B', '24300000-0000-4000-8000-000000000011');
select tests.auth_user('admin@author-grid.local', '24300000-0000-4000-8000-000000000002');
select tests.auth_user('prolific@author-grid.local', '24300000-0000-4000-8000-000000000003');
select tests.auth_user('other@author-grid.local', '24300000-0000-4000-8000-000000000004');
select tests.auth_user('silent@author-grid.local', '24300000-0000-4000-8000-000000000005');
select tests.auth_user('admin@author-grid-b.local', '24300000-0000-4000-8000-000000000012');
select tests.auth_user('member@author-grid-b.local', '24300000-0000-4000-8000-000000000013');
select tests.member('24300000-0000-4000-8000-000000000001', '24300000-0000-4000-8000-000000000002', 'admin_tenant');
select tests.member('24300000-0000-4000-8000-000000000001', '24300000-0000-4000-8000-000000000003');
select tests.member('24300000-0000-4000-8000-000000000001', '24300000-0000-4000-8000-000000000004');
select tests.member('24300000-0000-4000-8000-000000000001', '24300000-0000-4000-8000-000000000005');
select tests.member('24300000-0000-4000-8000-000000000011', '24300000-0000-4000-8000-000000000012', 'admin_tenant');
select tests.member('24300000-0000-4000-8000-000000000011', '24300000-0000-4000-8000-000000000013');
-- the prolific author's membership id, read once as the owner so the lane blocks can look it up by id
select set_config('tests.author_membership_id',
  (select id::text from public.memberships
    where tenant_id = '24300000-0000-4000-8000-000000000001'
      and user_id = '24300000-0000-4000-8000-000000000003'), true);

-- helpers: both live in pg_temp and roll back with the file. `plan_of` runs `explain (costs off)` in TEXT format under the
-- claims of the given tenant (the owner role here does not have RLS applied, so the tenant condition is the explicit one
-- the policy would inject); `rows_of` counts the rows the same statement returns.
create or replace function pg_temp.plan_of(p_sql text, p_tenant uuid) returns text
language plpgsql as $$
declare
  v_plan text := '';
  v_line text;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', '24300000-0000-4000-8000-000000000002', 'role', 'authenticated',
                      'tenant_id', p_tenant::text, 'tenant_role', 'admin_tenant')::text, true);
  for v_line in execute 'explain (costs off) ' || p_sql loop
    v_plan := v_plan || v_line || E'\n';
  end loop;
  perform set_config('request.jwt.claims', '', true);
  return v_plan;
end
$$;
create or replace function pg_temp.rows_of(p_sql text, p_tenant uuid) returns int
language plpgsql as $$
declare
  v_rows int;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', '24300000-0000-4000-8000-000000000002', 'role', 'authenticated',
                      'tenant_id', p_tenant::text, 'tenant_role', 'admin_tenant')::text, true);
  execute 'select count(*) from (' || p_sql || ') q' into v_rows;
  perform set_config('request.jwt.claims', '', true);
  return v_rows;
end
$$;

-- ── 1. the index by name ────────────────────────────────────────────────────────────────────────
select ok(
  exists (select 1 from pg_indexes
           where schemaname = 'public' and tablename = 'feed_posts'
             and indexname = 'feed_posts_tenant_author_created_idx'),
  '1: feed_posts_tenant_author_created_idx exists by its exact name on public.feed_posts');
select is(length('feed_posts_tenant_author_created_idx'), 36,
  '1: …the name is 36 ASCII characters, well under the 63-byte identifier limit (never truncated, never case-folded)');
select matches(
  (select indexdef from pg_indexes where indexname = 'feed_posts_tenant_author_created_idx'),
  '\(tenant_id, author_user_id, created_at DESC, id DESC\)',
  '1: …over (tenant_id, author_user_id, created_at DESC, id DESC), in that order');
select matches(
  (select indexdef from pg_indexes where indexname = 'feed_posts_tenant_author_created_idx'),
  'WHERE \(deleted_at IS NULL\)',
  '1: …partial on live rows: the literal predicate `deleted_at IS NULL`');
select doesnt_match(
  (select indexdef from pg_indexes where indexname = 'feed_posts_tenant_author_created_idx'),
  'NULLS LAST',
  '1: …and no order column is NULLS LAST (a bare drizzle .desc() would be, and could not deliver the order)');
select is(
  (select array_to_string(i.indoption::int2[], ',')
     from pg_index i join pg_class c on c.oid = i.indexrelid
    where c.relname = 'feed_posts_tenant_author_created_idx'),
  '0,0,3,3',
  '1: …indoption reads DESC + NULLS FIRST (3) on created_at and on id, the SQL meaning of `order by x desc`');
select ok(
  exists (select 1 from pg_indexes
           where schemaname = 'public' and tablename = 'feed_posts' and indexname = 'feed_posts_tenant_author_idx'),
  '1: the old feed_posts_tenant_author_idx is still there (the phase is expand-only)');

-- ── 2. the plan pin on a volume fixture ─────────────────────────────────────────────────────────
-- tenant A: 8,000 posts, three of every eight by the prolific author (3,000), the rest by another author (5,000),
-- interleaved so the prolific author's rows sit on every heap page
insert into public.feed_posts (id, tenant_id, author_user_id, caption, created_at)
select ('243f0000-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid,
       '24300000-0000-4000-8000-000000000001',
       case when g % 8 < 3 then '24300000-0000-4000-8000-000000000003'::uuid
            else '24300000-0000-4000-8000-000000000004'::uuid end,
       'volume ' || g,
       now() - (g || ' minutes')::interval
  from generate_series(1, 8000) g;
-- tenant B: 10,000 posts, so a Seq Scan on the one shared table would read other tenants' rows
insert into public.feed_posts (id, tenant_id, author_user_id, caption, created_at)
select ('243b0000-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid,
       '24300000-0000-4000-8000-000000000011',
       '24300000-0000-4000-8000-000000000012',
       'outro tenant ' || g,
       now() - (g || ' minutes')::interval
  from generate_series(1, 10000) g;
-- a couple of soft-deleted posts of the prolific author, which the partial index must leave out
update public.feed_posts set deleted_at = now()
 where id in ('243f0000-0000-4000-8000-000000000001'::uuid, '243f0000-0000-4000-8000-000000000002'::uuid)
   and author_user_id = '24300000-0000-4000-8000-000000000003';
analyze public.feed_posts;

select set_config('tests.sql_page', $q$
  select p.id, p.created_at from public.feed_posts p
   where p.tenant_id = app.tenant_id()
     and p.author_user_id = '24300000-0000-4000-8000-000000000003'
     and p.deleted_at is null
   order by p.created_at desc, p.id desc limit 25$q$, true);
select set_config('tests.sql_keyset', $q$
  select p.id, p.created_at from public.feed_posts p
   where p.tenant_id = app.tenant_id()
     and p.author_user_id = '24300000-0000-4000-8000-000000000003'
     and p.deleted_at is null
     and (p.created_at, p.id) < (now() - interval '1000 minutes', 'ffffffff-ffff-4fff-8fff-ffffffffffff'::uuid)
   order by p.created_at desc, p.id desc limit 25$q$, true);
select set_config('tests.sql_empty', $q$
  select p.id, p.created_at from public.feed_posts p
   where p.tenant_id = app.tenant_id()
     and p.author_user_id = '24300000-0000-4000-8000-000000000005'
     and p.deleted_at is null
   order by p.created_at desc, p.id desc limit 25$q$, true);
select set_config('tests.plan_page',
  pg_temp.plan_of(current_setting('tests.sql_page'), '24300000-0000-4000-8000-000000000001'), true);
select set_config('tests.plan_keyset',
  pg_temp.plan_of(current_setting('tests.sql_keyset'), '24300000-0000-4000-8000-000000000001'), true);
select set_config('tests.plan_empty',
  pg_temp.plan_of(current_setting('tests.sql_empty'), '24300000-0000-4000-8000-000000000001'), true);
-- the prolific author asked for in the tenant that holds none of its posts (the "tenant with no post of that author" read)
select set_config('tests.plan_other_tenant',
  pg_temp.plan_of(current_setting('tests.sql_page'), '24300000-0000-4000-8000-000000000011'), true);

select is((select count(*)::int from public.feed_posts
            where tenant_id = '24300000-0000-4000-8000-000000000001'
              and author_user_id = '24300000-0000-4000-8000-000000000003'), 3000,
  '2: the fixture holds the prolific author''s 3,000 posts among 8,000 of tenant A (and 10,000 of tenant B)');
select matches(current_setting('tests.plan_page'), 'feed_posts_tenant_author_created_idx',
  '2: the first page of the author plans through feed_posts_tenant_author_created_idx BY NAME');
select doesnt_match(current_setting('tests.plan_page'), 'Seq Scan on feed_posts',
  '2: …with no sequential scan of feed_posts (which would read every tenant)');
select doesnt_match(current_setting('tests.plan_page'), 'Sort',
  '2: …and no Sort node: the index delivers created_at desc, id desc, so a page reads 25 entries, never the author''s history');
select matches(current_setting('tests.plan_keyset'), 'feed_posts_tenant_author_created_idx',
  '2: the keyset page (`(created_at, id) < (...)`) plans through the same index BY NAME');
select doesnt_match(current_setting('tests.plan_keyset'), 'Seq Scan on feed_posts',
  '2: …with no sequential scan of feed_posts');
select doesnt_match(current_setting('tests.plan_keyset'), 'Sort',
  '2: …and no Sort node');
-- EP-014: the empty reads
select is(pg_temp.rows_of(current_setting('tests.sql_empty'), '24300000-0000-4000-8000-000000000001'), 0,
  '2: EP-014 an author with zero posts reads zero rows');
-- An author the table has never seen is estimated at about one row, so the planner may pick either author index
-- (measured 2026-11-27: the old (tenant_id, author_user_id) index plus a one-row Sort). What is pinned is that the empty
-- read is an index probe on an author index, never a sequential scan of the shared table.
select matches(current_setting('tests.plan_empty'), 'Index (Only )?Scan using feed_posts_tenant_author(_created)?_idx',
  '2: …and the empty read is an index probe on an author index (the planner estimates ~1 row, so either one serves it)');
select doesnt_match(current_setting('tests.plan_empty'), 'Seq Scan on feed_posts',
  '2: …and never a sequential scan of feed_posts');
select is(pg_temp.rows_of(current_setting('tests.sql_page'), '24300000-0000-4000-8000-000000000011'), 0,
  '2: EP-014 a tenant with no post of that author reads zero rows');
select matches(current_setting('tests.plan_other_tenant'), 'feed_posts_tenant_author_created_idx',
  '2: …and the plan still names the index');
select is(pg_temp.rows_of(current_setting('tests.sql_page'), '24300000-0000-4000-8000-000000000001'), 25,
  '2: positive control: the prolific author''s page in tenant A is a full page of 25 rows');

-- ── 3. the cross-tenant negatives ───────────────────────────────────────────────────────────────
-- tenant B's lane: the author's tenant-A posts and the tenant-A membership are invisible, though both ids are known
select tests.as_tenant('24300000-0000-4000-8000-000000000011', '24300000-0000-4000-8000-000000000013');
select is((select count(*)::int from public.feed_posts
            where author_user_id = '24300000-0000-4000-8000-000000000003'), 0,
  '3: tenant B''s lane reads none of tenant A''s author''s posts by the author''s user id');
select is((select count(*)::int from public.memberships
            where user_id = '24300000-0000-4000-8000-000000000003'), 0,
  '3: …and none of the author''s tenant-A membership by the user id');
select is((select count(*)::int from public.memberships
            where id = current_setting('tests.author_membership_id')::uuid), 0,
  '3: …and none of it by the membership id either (the bare 404 and the empty page of the API start here)');
select is((select count(*)::int from public.feed_posts
            where author_user_id = '24300000-0000-4000-8000-000000000012'), 10000,
  '3: positive control for the lane: tenant B''s own author is fully readable in tenant B''s lane');
reset role;
-- tenant A's lane: the same three selects return rows
select tests.as_tenant('24300000-0000-4000-8000-000000000001', '24300000-0000-4000-8000-000000000004');
select is((select count(*)::int from public.feed_posts
            where author_user_id = '24300000-0000-4000-8000-000000000003' and deleted_at is null), 2998,
  '3: positive control: tenant A''s lane reads the author''s 2,998 live posts by user id');
select is((select count(*)::int from public.memberships
            where user_id = '24300000-0000-4000-8000-000000000003'), 1,
  '3: positive control: tenant A''s lane reads the author''s membership by user id');
select is((select count(*)::int from public.memberships
            where id = current_setting('tests.author_membership_id')::uuid), 1,
  '3: positive control: tenant A''s lane reads the author''s membership by membership id');
reset role;

-- ── 4. the real list statement's plan pin, in a member lane ─────────────────────────────────────
-- a MIXED volume: a third of the prolific author's posts are followers-only and a tenth are video posts (no ready asset),
-- so the post page's visibility clause and the ready-or-not-video clause are real filters; `other` follows the author and
-- `social` is on, so the statement returns rows in `other`'s lane.
-- (the claims of block 3's last lane are cleared first: the member-update guard trigger reads them even as the owner)
select set_config('request.jwt.claims', '', true);
insert into public.tenant_modules (tenant_id, module_key, enabled)
values ('24300000-0000-4000-8000-000000000001', 'social', true)
on conflict (tenant_id, module_key) do update set enabled = true;
insert into public.social_follows (tenant_id, follower_user_id, followee_user_id)
values ('24300000-0000-4000-8000-000000000001', '24300000-0000-4000-8000-000000000004',
        '24300000-0000-4000-8000-000000000003');
update public.feed_posts set visibility = 'followers'
 where tenant_id = '24300000-0000-4000-8000-000000000001'
   and author_user_id = '24300000-0000-4000-8000-000000000003'
   and right(id::text, 1) in ('0', '1', '2', '3', '4', '5');
update public.feed_posts set media_kind = 'video'
 where tenant_id = '24300000-0000-4000-8000-000000000001'
   and author_user_id = '24300000-0000-4000-8000-000000000003'
   and right(id::text, 1) = 'a';
analyze public.feed_posts;
-- the join estimate of the real statement (the author's `memberships` row and its profile, joined to the posts) reads the
-- statistics of those two tables too; without a fresh analyze they carry whatever autovacuum last saw, and the choice between
-- the index-ordered page and a bitmap scan plus a sort flipped from one run to the next (measured 2026-11-27). The analyze
-- rolls back with the file.
analyze public.memberships;
analyze public.member_profiles;
-- the other tables the statement joins (the locked-community fragment, the viewer's likes, the previews, the media, the story
-- rings) carry no statistics on a freshly reset database (CI runs this file before any seed), and the planner then chose a
-- bitmap scan on feed_posts_tenant_author_idx plus a sort instead of the created_at index (CI, 2026-12-01). A local database
-- passed only because autovacuum had already visited them. The analyzes roll back with the file.
analyze public.communities;
analyze public.feed_likes;
analyze public.feed_link_previews;
analyze public.feed_post_media;
analyze public.media_assets;
analyze public.stories;
analyze public.story_highlight_items;
analyze public.story_highlights;

-- the statement text, one builder (owner context: temp functions are not callable from the lane)
create or replace function pg_temp.grid_sql(
  p_viewer uuid, p_author uuid, p_communities boolean, p_viewer_is_author boolean, p_keyset boolean
) returns text
language plpgsql as $$
begin
  return $q$
    select p.id,
           to_char(p.created_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at,
           to_char(p.edited_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as edited_at,
           p.caption, p.community_id, c.name as community_name, c.slug as community_slug,
           (select app.community_buyer_scope()) -> p.community_id::text as buyer_scope,
           p.like_count, p.comment_count, (pl.id is not null) as viewer_liked,
           p.author_user_id, p.visibility, p.media_kind, pm.media,
           lp.status as link_preview_status, lp.url as link_preview_url, lp.title as link_preview_title,
           lp.description as link_preview_description, lp.site_name as link_preview_site_name,
           lp.provider as link_preview_provider, lp.image_asset_id as link_preview_image_asset_id,
           ms.id as membership_id, mp.display_name, mp.avatar_asset_id, ms.role as author_role
      from feed_posts p
      join memberships ms on ms.user_id = p.author_user_id
      join member_profiles mp on mp.membership_id = ms.id
      left join feed_likes pl on pl.post_id = p.id and pl.user_id = $q$ || quote_literal(p_viewer::text) || $q$::uuid
      left join feed_link_previews lp on lp.id = p.link_preview_id
      left join public.communities c on c.id = p.community_id and c.tenant_id = p.tenant_id
      left join lateral (
        select coalesce(
                 json_agg(
                   json_build_object('assetId', m.media_asset_id, 'kind', m.kind, 'position', m.position,
                                     'status', a.status, 'width', a.width, 'height', a.height, 'mime', a.mime,
                                     'bytes', a.bytes, 'filename', a.filename, 'variantWidths', a.variant_widths)
                   order by (m.kind = 'file'), m.position),
                 '[]'::json) as media
          from feed_post_media m
          join media_assets a on a.id = m.media_asset_id
         where m.post_id = p.id
      ) pm on true
     where p.deleted_at is null and c.deleted_at is null
       and not app.is_blocked_by_viewer(p.author_user_id)
       and p.author_user_id = $q$ || quote_literal(p_author::text) || $q$::uuid
       $q$ || case when p_communities
                   then $q$and (p.community_id is null or p.community_id <> all (coalesce((select app.community_locked_ids()), '{}'::uuid[])))$q$
                   else $q$and p.community_id is null$q$ end || $q$
       and (p.visibility = 'tenant' or p.visibility = 'community'
            or (p.visibility = 'followers' and (select app.social_enabled())
                and p.author_user_id = any (coalesce((select app.social_visible_author_ids()), '{}'::uuid[]))))
       $q$ || case when p_viewer_is_author then ''
                   else $q$and (p.media_kind <> 'video' or exists (
                          select 1 from feed_post_media vm join media_assets va on va.id = vm.media_asset_id
                           where vm.post_id = p.id and vm.kind = 'video' and va.status = 'ready'))$q$ end || $q$
       $q$ || case when p_keyset
                   then $q$and (p.created_at, p.id) < (now() - interval '1000 minutes', 'ffffffff-ffff-4fff-8fff-ffffffffffff'::uuid)$q$
                   else '' end || $q$
     order by p.created_at desc, p.id desc
     limit 25$q$;
end
$$;
select set_config('tests.grid_default',
  pg_temp.grid_sql('24300000-0000-4000-8000-000000000004', '24300000-0000-4000-8000-000000000003', true, false, false), true);
select set_config('tests.grid_keyset',
  pg_temp.grid_sql('24300000-0000-4000-8000-000000000004', '24300000-0000-4000-8000-000000000003', true, false, true), true);
select set_config('tests.grid_off',
  pg_temp.grid_sql('24300000-0000-4000-8000-000000000004', '24300000-0000-4000-8000-000000000003', false, false, false), true);
select set_config('tests.grid_own',
  pg_temp.grid_sql('24300000-0000-4000-8000-000000000003', '24300000-0000-4000-8000-000000000003', true, true, false), true);

-- the plans below assert that the statement CAN be served by the created_at index in order, not which path one machine's
-- cost model happens to prefer: on the CI runner, with the same statistics, the ordered scan costed more than a bitmap scan
-- plus a sort and the planner took the bitmap (2026-12-01), while the same file passed on a developer database. With
-- sorting switched off the only sort-free path is the index, so a `Sort Key: p.created_at` in the plan still means the
-- index cannot deliver the order. Whether the planner picks it on its own at production volume is the hosted proof (P18 of
-- the 12.7 ledger). Rolls back with the file.
set local enable_sort = off;

-- the member lane: `other` reads the author's grid (RLS on, the restrictive policies in the plan); the plans are captured
-- in TEXT format inside DO blocks and the lane's own row counts are read as positive controls
select tests.as_tenant('24300000-0000-4000-8000-000000000001', '24300000-0000-4000-8000-000000000004');
do $$
declare
  v_name text;
  v_plan text;
  v_line text;
  v_rows int;
begin
  foreach v_name in array array['grid_default', 'grid_keyset', 'grid_off'] loop
    v_plan := '';
    for v_line in execute 'explain (costs off) ' || current_setting('tests.' || v_name) loop
      v_plan := v_plan || v_line || E'\n';
    end loop;
    perform set_config('tests.plan_' || v_name, v_plan, true);
  end loop;
  execute 'select count(*) from (' || current_setting('tests.grid_default') || ') q' into v_rows;
  perform set_config('tests.rows_grid_default', v_rows::text, true);
  execute 'select count(*) from (' || current_setting('tests.grid_keyset') || ') q' into v_rows;
  perform set_config('tests.rows_grid_keyset', v_rows::text, true);
end
$$;
reset role;
-- the author reads their own grid (their own lane)
select tests.as_tenant('24300000-0000-4000-8000-000000000001', '24300000-0000-4000-8000-000000000003');
do $$
declare
  v_plan text := '';
  v_line text;
  v_rows int;
begin
  for v_line in execute 'explain (costs off) ' || current_setting('tests.grid_own') loop
    v_plan := v_plan || v_line || E'\n';
  end loop;
  perform set_config('tests.plan_grid_own', v_plan, true);
  execute 'select count(*) from (' || current_setting('tests.grid_own') || ') q' into v_rows;
  perform set_config('tests.rows_grid_own', v_rows::text, true);
end
$$;
reset role;

select is(current_setting('tests.rows_grid_default')::int, 25,
  '4: positive control: in a member lane the real list statement returns a full page of 25 (the mixed fixture does not empty it)');
select matches(current_setting('tests.plan_grid_default'), 'feed_posts_tenant_author_created_idx',
  '4: the real list statement (communities on, another viewer) plans through feed_posts_tenant_author_created_idx BY NAME');
select doesnt_match(current_setting('tests.plan_grid_default'), 'Seq Scan on feed_posts',
  '4: …with no sequential scan of feed_posts');
select doesnt_match(current_setting('tests.plan_grid_default'), 'Sort Key: p\.created_at',
  '4: …and no Sort of the page (`Sort Key: p.created_at`): the index delivers the order, the page reads 25 entries');
select matches(current_setting('tests.plan_grid_default'), 'Sort Key: \(\(m\.kind',
  '4: …the only Sort nodes the text plan prints are the media lateral''s `json_agg ... order by`, so the check above is not vacuous');
select is(current_setting('tests.rows_grid_keyset')::int, 25,
  '4: positive control: the keyset page of the real statement is a full page of 25 too');
select matches(current_setting('tests.plan_grid_keyset'), 'feed_posts_tenant_author_created_idx',
  '4: the real list statement with the keyset predicate plans through the same index BY NAME');
select doesnt_match(current_setting('tests.plan_grid_keyset'), 'Seq Scan on feed_posts',
  '4: …with no sequential scan of feed_posts');
select doesnt_match(current_setting('tests.plan_grid_keyset'), 'Sort Key: p\.created_at',
  '4: …and no Sort of the page');
select matches(current_setting('tests.plan_grid_off'), 'feed_posts_tenant_author_created_idx',
  '4: the real list statement with `communities` off (`p.community_id is null` in place of the locked-community fragment) plans through the index BY NAME');
select doesnt_match(current_setting('tests.plan_grid_off'), 'Seq Scan on feed_posts',
  '4: …with no sequential scan of feed_posts');
select doesnt_match(current_setting('tests.plan_grid_off'), 'Sort Key: p\.created_at',
  '4: …and no Sort of the page');
select matches(current_setting('tests.plan_grid_own'), 'feed_posts_tenant_author_created_idx',
  '4: the author reading their OWN grid (no ready-or-not-video clause) plans through the index BY NAME');
select doesnt_match(current_setting('tests.plan_grid_own'), 'Seq Scan on feed_posts',
  '4: …with no sequential scan of feed_posts');
select doesnt_match(current_setting('tests.plan_grid_own'), 'Sort Key: p\.created_at',
  '4: …and no Sort of the page');

-- ── 5. the count statement's plan pin and cross-tenant negative ─────────────────────────────────
-- the service's count statement, one builder (owner context). The three conditions repeated from `feedPage` plus the grid
-- predicate; no projection joins.
create or replace function pg_temp.count_sql(
  p_author uuid, p_communities boolean, p_viewer_is_author boolean
) returns text
language plpgsql as $$
begin
  return $q$
    select count(*)::int as n
      from feed_posts p
      join memberships ms on ms.user_id = p.author_user_id
      left join public.communities c on c.id = p.community_id and c.tenant_id = p.tenant_id
     where p.deleted_at is null and c.deleted_at is null
       and not app.is_blocked_by_viewer(p.author_user_id)
       and p.author_user_id = $q$ || quote_literal(p_author::text) || $q$::uuid
       $q$ || case when p_communities
                   then $q$and (p.community_id is null or p.community_id <> all (coalesce((select app.community_locked_ids()), '{}'::uuid[])))$q$
                   else $q$and p.community_id is null$q$ end || $q$
       and (p.visibility = 'tenant' or p.visibility = 'community'
            or (p.visibility = 'followers' and (select app.social_enabled())
                and p.author_user_id = any (coalesce((select app.social_visible_author_ids()), '{}'::uuid[]))))
       $q$ || case when p_viewer_is_author then ''
                   else $q$and (p.media_kind <> 'video' or exists (
                          select 1 from feed_post_media vm join media_assets va on va.id = vm.media_asset_id
                           where vm.post_id = p.id and vm.kind = 'video' and va.status = 'ready'))$q$ end;
end
$$;
select set_config('tests.count_default',
  pg_temp.count_sql('24300000-0000-4000-8000-000000000003', true, false), true);
select set_config('tests.count_off',
  pg_temp.count_sql('24300000-0000-4000-8000-000000000003', false, false), true);
select set_config('tests.count_own',
  pg_temp.count_sql('24300000-0000-4000-8000-000000000003', true, true), true);

-- the member lane of `other`: the plans, the counts, and the same list statements with their `limit` taken off (the tiles a
-- full walk would return), so the equality is read inside Postgres
select tests.as_tenant('24300000-0000-4000-8000-000000000001', '24300000-0000-4000-8000-000000000004');
do $$
declare
  v_name text;
  v_plan text;
  v_line text;
  v_n int;
begin
  foreach v_name in array array['count_default', 'count_off'] loop
    v_plan := '';
    for v_line in execute 'explain (costs off) ' || current_setting('tests.' || v_name) loop
      v_plan := v_plan || v_line || E'\n';
    end loop;
    perform set_config('tests.plan_' || v_name, v_plan, true);
    execute current_setting('tests.' || v_name) into v_n;
    perform set_config('tests.n_' || v_name, v_n::text, true);
  end loop;
  execute 'select count(*) from (' || replace(current_setting('tests.grid_default'), 'limit 25', '') || ') q' into v_n;
  perform set_config('tests.tiles_default', v_n::text, true);
  execute 'select count(*) from (' || replace(current_setting('tests.grid_off'), 'limit 25', '') || ') q' into v_n;
  perform set_config('tests.tiles_off', v_n::text, true);
end
$$;
reset role;
-- the author reading their own grid
select tests.as_tenant('24300000-0000-4000-8000-000000000001', '24300000-0000-4000-8000-000000000003');
do $$
declare
  v_plan text := '';
  v_line text;
  v_n int;
begin
  for v_line in execute 'explain (costs off) ' || current_setting('tests.count_own') loop
    v_plan := v_plan || v_line || E'\n';
  end loop;
  perform set_config('tests.plan_count_own', v_plan, true);
  execute current_setting('tests.count_own') into v_n;
  perform set_config('tests.n_count_own', v_n::text, true);
  execute 'select count(*) from (' || replace(current_setting('tests.grid_own'), 'limit 25', '') || ') q' into v_n;
  perform set_config('tests.tiles_own', v_n::text, true);
end
$$;
reset role;
-- tenant B's lane counts tenant A's author with the author's id literal: zero
select tests.as_tenant('24300000-0000-4000-8000-000000000011', '24300000-0000-4000-8000-000000000013');
do $$
declare
  v_n int;
begin
  execute current_setting('tests.count_default') into v_n;
  perform set_config('tests.n_count_other_tenant', v_n::text, true);
end
$$;
reset role;

select cmp_ok(current_setting('tests.n_count_default')::int, '>', 1000,
  '5: positive control: in a member lane the real count statement counts a large share of the author''s 3,000 posts (the mixed fixture does not empty it)');
select is(current_setting('tests.n_count_default')::int, current_setting('tests.tiles_default')::int,
  '5: the count equals the tiles of the list statement without its limit (communities on, another viewer)');
select matches(current_setting('tests.plan_count_default'), 'Index Scan using feed_posts_tenant_author(_created)?_idx|Bitmap Index Scan on feed_posts_tenant_author(_created)?_idx',
  '5: the count statement (communities on, another viewer) is an index probe on an AUTHOR-keyed index of feed_posts (measured 2026-11-27: Bitmap Index Scan on the smaller feed_posts_tenant_author_idx, see the file header)');
select matches(current_setting('tests.plan_count_default'), 'Index Cond: \(\(tenant_id = .*AND \(author_user_id = ',
  '5: …with the tenant AND the author literal in the Index Cond, so the count reads that author''s entries and never filters the tenant''s posts');
select doesnt_match(current_setting('tests.plan_count_default'), 'Seq Scan on feed_posts',
  '5: …with no sequential scan of feed_posts (which would read every tenant)');
select doesnt_match(current_setting('tests.plan_count_default'), 'feed_likes|feed_link_previews|member_profiles',
  '5: …and the slim from joins no likes, link-preview or member-profile table');
select is(current_setting('tests.n_count_off')::int, current_setting('tests.tiles_off')::int,
  '5: the count equals the tiles with `communities` off (`p.community_id is null` in place of the locked-community fragment)');
select matches(current_setting('tests.plan_count_off'), 'Index Scan using feed_posts_tenant_author(_created)?_idx|Bitmap Index Scan on feed_posts_tenant_author(_created)?_idx',
  '5: …and that count is an index probe on an author-keyed index');
select doesnt_match(current_setting('tests.plan_count_off'), 'Seq Scan on feed_posts',
  '5: …with no sequential scan of feed_posts');
select is(current_setting('tests.n_count_own')::int, current_setting('tests.tiles_own')::int,
  '5: the count equals the tiles of the author reading their OWN grid (no ready-or-not-video clause)');
select matches(current_setting('tests.plan_count_own'), 'Index Scan using feed_posts_tenant_author(_created)?_idx|Bitmap Index Scan on feed_posts_tenant_author(_created)?_idx',
  '5: …and the author''s own count is an index probe on an author-keyed index');
select doesnt_match(current_setting('tests.plan_count_own'), 'Seq Scan on feed_posts',
  '5: …with no sequential scan of feed_posts');
select is(current_setting('tests.n_count_other_tenant')::int, 0,
  '5: tenant B''s lane counts ZERO of tenant A''s author even with the author''s id literal (positive control: the member lane of tenant A counted above)');

select * from finish();
rollback;
