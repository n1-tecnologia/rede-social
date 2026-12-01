begin;
-- 244-feed-pinned-posts.sql — the pin column of a post, inside Postgres (12.7-01; PIN-01, PIN-02, PIN-03, PIN-18; D-912,
-- D-918, D-923; T-12.7-01, T-12.7-02, T-12.7-04). A member pins their own post to their own profile by writing
-- `feed_posts.pinned_at`; the grid reads the pinned branch through a partial index. Plan 12.7-05 appends the plan pins of
-- the two real statements (the pinned branch of the grid and the limit count of the pin write) as blocks 4 and 5 (the 243
-- precedent), so the plan count below moved with them (36 + 23 + 8 = 67).
--
-- 1. THE COLUMN AND THE INDEX BY NAME (PIN-01, PIN-02, D-918, D-923). `feed_posts.pinned_at` is a nullable
--    `timestamp with time zone` with no initial value, and `edited_at` and `deleted_at` are still there. The partial index
--    `feed_posts_tenant_author_pinned_idx` exists by its exact name (35 ASCII characters, under the 63-byte identifier
--    limit), over `(tenant_id, author_user_id, pinned_at DESC, id DESC)` where `pinned_at IS NOT NULL` and
--    `deleted_at IS NULL`; Postgres prints `DESC` for the default `NULLS FIRST` of a descending column and prints
--    `NULLS LAST` explicitly, so the definition is refused on `NULLS LAST` and the null ordering is ALSO read from
--    `pg_index.indoption` (3 = DESC + NULLS FIRST on both order columns). The two older author indexes are still there
--    (the phase is expand-only), the guard trigger is untouched and the live guard function names `pinned_at`.
--
-- 2. THE MEMBER GUARD, THE BLOCK A TEST RUN AS ADMIN CANNOT SEE (PIN-03, D-912, T-12.7-01). The guard is an ALLOW-LIST for
--    the member lane, so without the second migration a member author's own pin raises 42501 while an admin's works. As the
--    MEMBER author M1: setting and clearing `pinned_at` on their own post lives and `edited_at` stays null. As another
--    member M2 (a follower who can read the post): writing `pinned_at` on M1's post raises 42501, while the counters of the
--    same post still move. As M1: `pinned_at` together with `visibility`, `community_id`, `author_user_id`, `tenant_id` or
--    `created_at` raises 42501 each (the frozen columns stay frozen and the allow-list was widened by one name only). As the
--    admin: pinning the admin's own organization post lives (the staff lane returns at once).
--
-- 3. THE CROSS-TENANT NEGATIVES (PIN-18, T-12.7-02). In tenant B's lane tenant A's post is invisible and its `pinned_at`
--    can be neither read nor written with the post id known: zero rows each. Each negative has its POSITIVE CONTROL in tenant
--    A's lane in the same block, so a fixture that failed globally could not make a refusal pass.
--
-- 4. THE REAL PAGE-1 STATEMENT'S PLAN PIN (PIN-02, D-918, D-921; T-12.7-24; plan 12.7-05). The first page of an author's grid
--    is ONE `union all` of two individually ordered, parenthesised branches (plan 12.7-03): branch A the pinned posts
--    (`pinned_at is not null order by pinned_at desc, id desc limit 25`), branch B the rest (`pinned_at is null order by
--    created_at desc, id desc limit 25`), both from the feed projection's joins plus the shared base conditions plus the SAME
--    author-grid predicate. It is assembled by `pg_temp.pin_sql` as the service's text with the bound parameters of an unnamed
--    prepared statement written as the literals they carry (the 243 `grid_sql` idiom), and planned in a MEMBER lane
--    (`tests.as_tenant`, so the restrictive policies of `feed_posts` are in the plan) on a MIXED volume fixture: a prolific
--    author with 3,000 posts of which three are pinned (a third of the posts are `followers`, a tenth `video`), 5,000 posts of
--    another author in tenant A and 10,000 posts of tenant B, `analyze`d. The TEXT plan must name
--    `feed_posts_tenant_author_pinned_idx` (branch A) and `feed_posts_tenant_author_created_idx` (branch B), show no
--    `Seq Scan on feed_posts` and no Sort of the page (`Sort Key: p.created_at` / `p_1.created_at` and the pinned twin; the second branch's alias is `p_1`; the media
--    lateral's own `json_agg ... order by` prints Sort nodes, so a bare `Sort` match would trip), in three shapes: the default
--    read (communities on, another viewer), `communities` off, and the author reading their own grid; each shape has the
--    positive control that branch A returns exactly the three pinned rows and branch B a full page of 25. If a measured plan
--    ever misses an index the assertions are NOT loosened: the statement shape or the index is fixed (the 12.6-04 lesson on a
--    join estimate far below reality, and `analyze public.feed_posts` before the first-day checks).
--
-- 5. THE LIMIT COUNT'S PLAN PIN AND ITS CROSS-TENANT NEGATIVE (PIN-07, PIN-09, D-915, D-917; T-12.7-24; plan 12.7-05). The pin
--    write counts what THE AUTHOR'S grid lists and is pinned (`setPostPinned`: `pinned_at is not null`, the three base
--    conditions, the author-grid predicate for the author reading their own grid), assembled by `pg_temp.count_sql` the same way
--    and run in the author's own lane. It has no order and no limit, so what is pinned is an index probe keyed on
--    `(tenant_id, author_user_id, ...)` with the tenant AND the author literal in the `Index Cond` and no sequential scan of
--    `feed_posts`, in the two shapes the service builds (communities on, communities off), each with the positive control that
--    the count is 3. The cross-tenant negative: tenant B's lane counts ZERO for tenant A's author with the author's id literal,
--    beside the positive control in tenant A's lane.
--
-- Fixture ids use the `24400000-…` prefix (the volume rows `244f0000-…` and `244b0000-…`), tenants `pgtap-pinned` and
-- `pgtap-pinned-b`. Like its siblings, this file ROLLS BACK.
select plan(67);

-- ── fixture (as the migration role) ────────────────────────────────────────────────────────────
select tests.tenant('pgtap-pinned', 'Fixados', '24400000-0000-4000-8000-000000000001');
select tests.tenant('pgtap-pinned-b', 'Fixados B', '24400000-0000-4000-8000-000000000011');
select tests.auth_user('admin@pinned.local', '24400000-0000-4000-8000-000000000002');
select tests.auth_user('m1@pinned.local', '24400000-0000-4000-8000-000000000004');
select tests.auth_user('m2@pinned.local', '24400000-0000-4000-8000-000000000005');
select tests.auth_user('k@pinned-b.local', '24400000-0000-4000-8000-000000000013');
select tests.member('24400000-0000-4000-8000-000000000001', '24400000-0000-4000-8000-000000000002', 'admin_tenant');
select tests.member('24400000-0000-4000-8000-000000000001', '24400000-0000-4000-8000-000000000004');
select tests.member('24400000-0000-4000-8000-000000000001', '24400000-0000-4000-8000-000000000005');
select tests.member('24400000-0000-4000-8000-000000000011', '24400000-0000-4000-8000-000000000013');
insert into public.tenant_modules (tenant_id, module_key, enabled) values
  ('24400000-0000-4000-8000-000000000001', 'social', true),
  ('24400000-0000-4000-8000-000000000011', 'social', true);
-- M2 follows M1, so M2 can read M1's followers posts
insert into public.social_follows (tenant_id, follower_user_id, followee_user_id) values
  ('24400000-0000-4000-8000-000000000001', '24400000-0000-4000-8000-000000000005', '24400000-0000-4000-8000-000000000004');
insert into public.communities (id, tenant_id, created_by_user_id, name, slug, description) values
  ('24400000-0000-4000-8000-0000000000c1', '24400000-0000-4000-8000-000000000001', '24400000-0000-4000-8000-000000000002', 'Um', 'um', '');
-- ORG: the admin's organization post. P1, P2: M1's followers posts (P1 is the subject of the pin cases, P2 the counter target).
insert into public.feed_posts (id, tenant_id, author_user_id, caption, visibility, media_kind) values
  ('24400000-0000-4000-8000-000000000b01', '24400000-0000-4000-8000-000000000001', '24400000-0000-4000-8000-000000000002', 'organizacao', 'tenant', 'none'),
  ('24400000-0000-4000-8000-000000000b11', '24400000-0000-4000-8000-000000000001', '24400000-0000-4000-8000-000000000004', 'de M1', 'followers', 'none'),
  ('24400000-0000-4000-8000-000000000b12', '24400000-0000-4000-8000-000000000001', '24400000-0000-4000-8000-000000000004', 'de M1, b', 'followers', 'none');

-- ── 1. the column and the index by name ────────────────────────────────────────────────────────
select has_column('public', 'feed_posts', 'pinned_at', '1: feed_posts.pinned_at exists');
select col_type_is('public', 'feed_posts', 'pinned_at', 'timestamp with time zone', '1: …it is a timestamptz (the pin moment, D-918)');
select col_is_null('public', 'feed_posts', 'pinned_at', '1: …nullable (null means not pinned)');
select col_hasnt_default('public', 'feed_posts', 'pinned_at', '1: …with no initial value (expand-only)');
select has_column('public', 'feed_posts', 'edited_at', '1: edited_at is still there');
select has_column('public', 'feed_posts', 'deleted_at', '1: deleted_at is still there');
select ok(
  exists (select 1 from pg_indexes
           where schemaname = 'public' and tablename = 'feed_posts'
             and indexname = 'feed_posts_tenant_author_pinned_idx'),
  '1: feed_posts_tenant_author_pinned_idx exists by its exact name on public.feed_posts');
select is(length('feed_posts_tenant_author_pinned_idx'), 35,
  '1: …the name is 35 ASCII characters, well under the 63-byte identifier limit (never truncated, never case-folded)');
select matches(
  (select indexdef from pg_indexes where indexname = 'feed_posts_tenant_author_pinned_idx'),
  '\(tenant_id, author_user_id, pinned_at DESC, id DESC\)',
  '1: …over (tenant_id, author_user_id, pinned_at DESC, id DESC), in that order');
select matches(
  (select indexdef from pg_indexes where indexname = 'feed_posts_tenant_author_pinned_idx'),
  'WHERE \(\(pinned_at IS NOT NULL\) AND \(deleted_at IS NULL\)\)',
  '1: …partial on live pinned rows: the literal predicate `pinned_at IS NOT NULL AND deleted_at IS NULL`');
select doesnt_match(
  (select indexdef from pg_indexes where indexname = 'feed_posts_tenant_author_pinned_idx'),
  'NULLS LAST',
  '1: …and no order column is NULLS LAST (a bare drizzle .desc() would be, and could not deliver the order)');
select is(
  (select array_to_string(i.indoption::int2[], ',')
     from pg_index i join pg_class c on c.oid = i.indexrelid
    where c.relname = 'feed_posts_tenant_author_pinned_idx'),
  '0,0,3,3',
  '1: …indoption reads DESC + NULLS FIRST (3) on pinned_at and on id, the SQL meaning of `order by x desc`');
select ok(
  exists (select 1 from pg_indexes
           where schemaname = 'public' and tablename = 'feed_posts' and indexname = 'feed_posts_tenant_author_created_idx'),
  '1: the 12.6 feed_posts_tenant_author_created_idx is still there (the phase is expand-only)');
select ok(
  exists (select 1 from pg_indexes
           where schemaname = 'public' and tablename = 'feed_posts' and indexname = 'feed_posts_tenant_author_idx'),
  '1: the old feed_posts_tenant_author_idx is still there (the phase is expand-only)');
select matches(
  (select p.prosrc from pg_proc p where p.oid = to_regprocedure('app.feed_posts_member_update_guard()')),
  '''pinned_at''',
  '1: the live member update guard names pinned_at in its allow-list');
select is(
  (select tgtype::int from pg_trigger
    where tgrelid = 'public.feed_posts'::regclass and tgname = 'feed_posts_member_update_guard' and not tgisinternal),
  19, '1: the guard trigger is still BEFORE UPDATE FOR EACH ROW on public.feed_posts (tgtype 19), untouched');

-- ── 2. the member guard ────────────────────────────────────────────────────────────────────────
select tests.as_tenant('24400000-0000-4000-8000-000000000001', '24400000-0000-4000-8000-000000000004');
select lives_ok(
  $$ update public.feed_posts set pinned_at = now() where id = '24400000-0000-4000-8000-000000000b11' $$,
  '2: the MEMBER author M1 pins their own post (the case the allow-list refused before the migration)');
select results_eq(
  $$ select (pinned_at is not null and edited_at is null) from public.feed_posts where id = '24400000-0000-4000-8000-000000000b11' $$,
  ARRAY[true], '2: …pinned_at is set and edited_at stays null (pinning never shows "editado")');
select lives_ok(
  $$ update public.feed_posts set pinned_at = null where id = '24400000-0000-4000-8000-000000000b11' $$,
  '2: M1 unpins their own post');
select results_eq(
  $$ select (pinned_at is null and edited_at is null) from public.feed_posts where id = '24400000-0000-4000-8000-000000000b11' $$,
  ARRAY[true], '2: …pinned_at is null again and edited_at is still null');
reset role;
select tests.as_tenant('24400000-0000-4000-8000-000000000001', '24400000-0000-4000-8000-000000000005');
select throws_ok(
  $$ update public.feed_posts set pinned_at = now() where id = '24400000-0000-4000-8000-000000000b11' $$,
  '42501', null, '2: the follower M2 cannot write pinned_at on M1''s post');
select lives_ok(
  $$ update public.feed_posts set like_count = 5 where id = '24400000-0000-4000-8000-000000000b12' $$,
  '2: M2 can still move like_count of M1''s post (the allow-list change did not break the counters)');
select results_eq(
  $$ select like_count from public.feed_posts where id = '24400000-0000-4000-8000-000000000b12' $$,
  ARRAY[5], '2: …and the counter moved');
reset role;
select tests.as_tenant('24400000-0000-4000-8000-000000000001', '24400000-0000-4000-8000-000000000004');
select throws_ok(
  $$ update public.feed_posts set pinned_at = now(), visibility = 'tenant' where id = '24400000-0000-4000-8000-000000000b11' $$,
  '42501', null, '2: M1 cannot change the visibility of their own post in the same statement as pinned_at');
select throws_ok(
  $$ update public.feed_posts set pinned_at = now(), community_id = '24400000-0000-4000-8000-0000000000c1' where id = '24400000-0000-4000-8000-000000000b11' $$,
  '42501', null, '2: M1 cannot move their own post into a community in the same statement as pinned_at');
select throws_ok(
  $$ update public.feed_posts set pinned_at = now(), author_user_id = '24400000-0000-4000-8000-000000000005' where id = '24400000-0000-4000-8000-000000000b11' $$,
  '42501', null, '2: M1 cannot reassign the author of their own post in the same statement as pinned_at');
select throws_ok(
  $$ update public.feed_posts set pinned_at = now(), tenant_id = '24400000-0000-4000-8000-000000000011' where id = '24400000-0000-4000-8000-000000000b11' $$,
  '42501', null, '2: M1 cannot move their own post to another tenant in the same statement as pinned_at');
select throws_ok(
  $$ update public.feed_posts set pinned_at = now(), created_at = now() - interval '1 day' where id = '24400000-0000-4000-8000-000000000b11' $$,
  '42501', null, '2: M1 cannot rewrite created_at beside pinned_at (the allow-list gained one name only)');
reset role;
select tests.as_tenant('24400000-0000-4000-8000-000000000001', '24400000-0000-4000-8000-000000000002', 'admin_tenant');
select lives_ok(
  $$ update public.feed_posts set pinned_at = now() where id = '24400000-0000-4000-8000-000000000b01' $$,
  '2: the admin_tenant pins the admin''s own organization post (the staff lane is not held)');
select results_eq(
  $$ select (pinned_at is not null) from public.feed_posts where id = '24400000-0000-4000-8000-000000000b01' $$,
  ARRAY[true], '2: …and the pin is stored');
reset role;

-- ── 3. the cross-tenant negatives ──────────────────────────────────────────────────────────────
select tests.as_tenant('24400000-0000-4000-8000-000000000001', '24400000-0000-4000-8000-000000000004');
select results_eq(
  $$ select count(*)::int from public.feed_posts where id = '24400000-0000-4000-8000-000000000b11' $$,
  ARRAY[1], '3: positive control, tenant A''s lane: the author reads their post by id');
select results_eq(
  $$ with u as (update public.feed_posts set pinned_at = now() where id = '24400000-0000-4000-8000-000000000b11' returning 1) select count(*)::int from u $$,
  ARRAY[1], '3: positive control, tenant A''s lane: the author''s pin touches one row');
reset role;
select tests.as_tenant('24400000-0000-4000-8000-000000000011', '24400000-0000-4000-8000-000000000013');
select results_eq(
  $$ select count(*)::int from public.feed_posts where id = '24400000-0000-4000-8000-000000000b11' $$,
  ARRAY[0], '3: tenant B''s lane cannot see tenant A''s post even with its id');
select is_empty(
  $$ select pinned_at from public.feed_posts where id = '24400000-0000-4000-8000-000000000b11' $$,
  '3: …so its pinned_at cannot be read');
select results_eq(
  $$ with u as (update public.feed_posts set pinned_at = null where id = '24400000-0000-4000-8000-000000000b11' returning 1) select count(*)::int from u $$,
  ARRAY[0], '3: …and an update of its pinned_at touches zero rows');
reset role;
select ok(
  (select pinned_at is not null from public.feed_posts where id = '24400000-0000-4000-8000-000000000b11'),
  '3: …the pin of tenant A''s post is still set after the tenant B attempt');

-- ── 4. the real page-1 statement's plan pin, in a member lane ───────────────────────────────────
-- (the claims of block 3's last lane are cleared first: the member-update guard trigger reads them even as the owner, and
-- block 3 left M1's `b11` pinned, which would make four pinned rows)
select set_config('request.jwt.claims', '', true);
update public.feed_posts set pinned_at = null where id = '24400000-0000-4000-8000-000000000b11';
-- tenant A: 8,000 posts, three of every eight by the prolific author M1 (3,000), the rest by M2 (5,000), interleaved so the
-- prolific author's rows sit on every heap page. Three of M1's posts are pinned (a followers post, and two plain ones).
insert into public.feed_posts (id, tenant_id, author_user_id, caption, visibility, media_kind, created_at, pinned_at)
select ('244f0000-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid,
       '24400000-0000-4000-8000-000000000001',
       case when g % 8 < 3 then '24400000-0000-4000-8000-000000000004'::uuid
            else '24400000-0000-4000-8000-000000000005'::uuid end,
       'volume ' || g,
       case when g % 8 < 3 and right(to_hex(g), 1) in ('0', '1', '2', '3', '4', '5') then 'followers' else 'tenant' end,
       case when g % 8 < 3 and right(to_hex(g), 1) = 'a' then 'video' else 'none' end,
       now() - (g || ' minutes')::interval,
       case g when 800 then now() - interval '3 hours'
              when 1608 then now() - interval '2 hours'
              when 2408 then now() - interval '1 hour' end
  from generate_series(1, 8000) g;
-- tenant B: 10,000 posts, so a Seq Scan on the one shared table would read other tenants' rows
insert into public.feed_posts (id, tenant_id, author_user_id, caption, visibility, created_at)
select ('244b0000-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid,
       '24400000-0000-4000-8000-000000000011',
       '24400000-0000-4000-8000-000000000013',
       'outro tenant ' || g,
       'tenant',
       now() - (g || ' minutes')::interval
  from generate_series(1, 10000) g;
analyze public.feed_posts;
-- the join estimate of the real statement reads the statistics of the author's `memberships` row and its profile too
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

-- the statement text, one builder (owner context: temp functions are not callable from the lane). `pin_projection` is the
-- feed projection with PIN_COLUMNS; `pin_where` the base conditions plus the author-grid predicate.
create or replace function pg_temp.pin_projection(p_viewer uuid) returns text
language plpgsql as $$
begin
  return $q$
    select p.id,
           (p.pinned_at is not null) as pinned,
           to_char(p.pinned_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as pinned_moment,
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
      ) pm on true$q$;
end
$$;
create or replace function pg_temp.pin_where(
  p_author uuid, p_communities boolean, p_viewer_is_author boolean
) returns text
language plpgsql as $$
begin
  return $q$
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
create or replace function pg_temp.pin_sql(
  p_viewer uuid, p_author uuid, p_communities boolean, p_viewer_is_author boolean
) returns text
language plpgsql as $$
begin
  return '(' || pg_temp.pin_projection(p_viewer) || pg_temp.pin_where(p_author, p_communities, p_viewer_is_author)
         || $q$ and p.pinned_at is not null
     order by p.pinned_at desc, p.id desc
     limit 25)
     union all
     ($q$ || pg_temp.pin_projection(p_viewer) || pg_temp.pin_where(p_author, p_communities, p_viewer_is_author)
         || $q$ and p.pinned_at is null
     order by p.created_at desc, p.id desc
     limit 25)$q$;
end
$$;
select set_config('tests.pin_default',
  pg_temp.pin_sql('24400000-0000-4000-8000-000000000005', '24400000-0000-4000-8000-000000000004', true, false), true);
select set_config('tests.pin_off',
  pg_temp.pin_sql('24400000-0000-4000-8000-000000000005', '24400000-0000-4000-8000-000000000004', false, false), true);
select set_config('tests.pin_own',
  pg_temp.pin_sql('24400000-0000-4000-8000-000000000004', '24400000-0000-4000-8000-000000000004', true, true), true);

-- the plans below assert that each branch CAN be served by its index in order, not which path one machine's cost model
-- happens to prefer (the same fragility cost 243 its first CI run: the runner costed the ordered scan above a bitmap scan
-- plus a sort, 2026-12-01). With sorting switched off the only sort-free path is the index, so a Sort in the plan still
-- means the index cannot deliver the order; whether the planner picks it unaided at production volume is the hosted proof
-- (P18 of the 12.7 ledger). Rolls back with the file.
set local enable_sort = off;

-- the member lane: M2 (who follows M1, `social` on) reads M1's grid with RLS on; plans in TEXT format inside DO blocks, and
-- the lane's own row counts per branch as the positive controls
select tests.as_tenant('24400000-0000-4000-8000-000000000001', '24400000-0000-4000-8000-000000000005');
do $$
declare
  v_name text;
  v_plan text;
  v_line text;
  v_a int;
  v_b int;
begin
  foreach v_name in array array['pin_default', 'pin_off'] loop
    v_plan := '';
    for v_line in execute 'explain (costs off) ' || current_setting('tests.' || v_name) loop
      v_plan := v_plan || v_line || E'\n';
    end loop;
    perform set_config('tests.plan_' || v_name, v_plan, true);
    execute 'select count(*) filter (where pinned), count(*) filter (where not pinned) from ('
            || current_setting('tests.' || v_name) || ') q' into v_a, v_b;
    perform set_config('tests.pinned_rows_' || v_name, v_a::text, true);
    perform set_config('tests.rest_rows_' || v_name, v_b::text, true);
  end loop;
end
$$;
reset role;
-- the author reads their own grid (their own lane)
select tests.as_tenant('24400000-0000-4000-8000-000000000001', '24400000-0000-4000-8000-000000000004');
do $$
declare
  v_plan text := '';
  v_line text;
  v_a int;
  v_b int;
begin
  for v_line in execute 'explain (costs off) ' || current_setting('tests.pin_own') loop
    v_plan := v_plan || v_line || E'\n';
  end loop;
  perform set_config('tests.plan_pin_own', v_plan, true);
  execute 'select count(*) filter (where pinned), count(*) filter (where not pinned) from ('
          || current_setting('tests.pin_own') || ') q' into v_a, v_b;
  perform set_config('tests.pinned_rows_pin_own', v_a::text, true);
  perform set_config('tests.rest_rows_pin_own', v_b::text, true);
end
$$;
reset role;

select is(current_setting('tests.pinned_rows_pin_default')::int, 3,
  '4: positive control: in a member lane branch A of the real statement returns exactly the three pinned rows (the mixed fixture does not empty it)');
select is(current_setting('tests.rest_rows_pin_default')::int, 25,
  '4: …and branch B a full page of 25 rest rows');
select matches(current_setting('tests.plan_pin_default'), 'feed_posts_tenant_author_pinned_idx',
  '4: the real page-1 statement (communities on, another viewer) plans the pinned branch through feed_posts_tenant_author_pinned_idx BY NAME');
select matches(current_setting('tests.plan_pin_default'), 'feed_posts_tenant_author_created_idx',
  '4: …and the rest branch through feed_posts_tenant_author_created_idx BY NAME');
select doesnt_match(current_setting('tests.plan_pin_default'), 'Seq Scan on feed_posts',
  '4: …with no sequential scan of feed_posts (which would read every tenant)');
select doesnt_match(current_setting('tests.plan_pin_default'), 'Sort Key: p(_[0-9]+)?\.created_at',
  '4: …and no Sort of the rest page (`Sort Key: p.created_at`): the index delivers the order');
select doesnt_match(current_setting('tests.plan_pin_default'), 'Sort Key: p(_[0-9]+)?\.pinned_at',
  '4: …and no Sort of the pinned page (`Sort Key: p.pinned_at`)');
select matches(current_setting('tests.plan_pin_default'), 'Sort Key: \(\(m\.kind',
  '4: …the only Sort nodes the text plan prints are the media lateral''s `json_agg ... order by`, so the checks above are not vacuous');
select is(current_setting('tests.pinned_rows_pin_off')::int, 3,
  '4: positive control: with `communities` off branch A still returns the three pinned rows');
select is(current_setting('tests.rest_rows_pin_off')::int, 25,
  '4: …and branch B a full page of 25');
select matches(current_setting('tests.plan_pin_off'), 'feed_posts_tenant_author_pinned_idx',
  '4: the real statement with `communities` off (`p.community_id is null`) plans the pinned branch through the pinned index BY NAME');
select matches(current_setting('tests.plan_pin_off'), 'feed_posts_tenant_author_created_idx',
  '4: …and the rest branch through the 12.6 index BY NAME');
select doesnt_match(current_setting('tests.plan_pin_off'), 'Seq Scan on feed_posts',
  '4: …with no sequential scan of feed_posts');
select doesnt_match(current_setting('tests.plan_pin_off'), 'Sort Key: p(_[0-9]+)?\.(created_at|pinned_at)',
  '4: …and no Sort of either page');
select is(current_setting('tests.pinned_rows_pin_own')::int, 3,
  '4: positive control: the author reading their OWN grid gets the three pinned rows in branch A');
select is(current_setting('tests.rest_rows_pin_own')::int, 25,
  '4: …and a full page of 25 rest rows (no ready-or-not-video clause)');
select matches(current_setting('tests.plan_pin_own'), 'feed_posts_tenant_author_pinned_idx',
  '4: the author''s own read plans the pinned branch through the pinned index BY NAME');
select matches(current_setting('tests.plan_pin_own'), 'feed_posts_tenant_author_created_idx',
  '4: …and the rest branch through the 12.6 index BY NAME');
select doesnt_match(current_setting('tests.plan_pin_own'), 'Seq Scan on feed_posts',
  '4: …with no sequential scan of feed_posts');
select doesnt_match(current_setting('tests.plan_pin_own'), 'Sort Key: p(_[0-9]+)?\.created_at',
  '4: …and no Sort of the rest page');
select doesnt_match(current_setting('tests.plan_pin_own'), 'Sort Key: p(_[0-9]+)?\.pinned_at',
  '4: …and no Sort of the pinned page');
select matches(current_setting('tests.plan_pin_own'), 'Sort Key: \(\(m\.kind',
  '4: …and the own read prints the media lateral''s Sort nodes only, so its negative checks are not vacuous either');
select matches(current_setting('tests.plan_pin_default'), 'Append',
  '4: the statement is ONE union all (an Append node), the shape the service runs');

-- ── 5. the limit count's plan pin and cross-tenant negative ─────────────────────────────────────
-- the service's limit count (`setPostPinned`), one builder (owner context): the pin condition, the three base conditions and the
-- author-grid predicate of the author reading their own grid; no projection joins, no order, no limit.
create or replace function pg_temp.count_sql(p_author uuid, p_communities boolean) returns text
language plpgsql as $$
begin
  return $q$
    select count(*)::int as n
      from feed_posts p
      join memberships ms on ms.user_id = p.author_user_id
      left join public.communities c on c.id = p.community_id and c.tenant_id = p.tenant_id
     where p.pinned_at is not null and p.deleted_at is null and c.deleted_at is null
       and not app.is_blocked_by_viewer(p.author_user_id)
       and p.author_user_id = $q$ || quote_literal(p_author::text) || $q$::uuid
       $q$ || case when p_communities
                   then $q$and (p.community_id is null or p.community_id <> all (coalesce((select app.community_locked_ids()), '{}'::uuid[])))$q$
                   else $q$and p.community_id is null$q$ end || $q$
       and (p.visibility = 'tenant' or p.visibility = 'community'
            or (p.visibility = 'followers' and (select app.social_enabled())
                and p.author_user_id = any (coalesce((select app.social_visible_author_ids()), '{}'::uuid[]))))$q$;
end
$$;
select set_config('tests.count_default',
  pg_temp.count_sql('24400000-0000-4000-8000-000000000004', true), true);
select set_config('tests.count_off',
  pg_temp.count_sql('24400000-0000-4000-8000-000000000004', false), true);

-- the author's own lane: the plans and the counts
select tests.as_tenant('24400000-0000-4000-8000-000000000001', '24400000-0000-4000-8000-000000000004');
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
end
$$;
reset role;
-- tenant B's lane counts tenant A's author with the author's id literal: zero
select tests.as_tenant('24400000-0000-4000-8000-000000000011', '24400000-0000-4000-8000-000000000013');
do $$
declare
  v_n int;
begin
  execute current_setting('tests.count_default') into v_n;
  perform set_config('tests.n_count_other_tenant', v_n::text, true);
end
$$;
reset role;

select is(current_setting('tests.n_count_default')::int, 3,
  '5: positive control: in the author''s own lane the limit count of the pin write counts the three pinned posts');
select matches(current_setting('tests.plan_count_default'), 'Index (Only )?Scan using feed_posts_tenant_author(_pinned|_created)?_idx|Bitmap Index Scan on feed_posts_tenant_author(_pinned|_created)?_idx',
  '5: the limit count (communities on) is an index probe on an AUTHOR-keyed index of feed_posts');
select matches(current_setting('tests.plan_count_default'), 'Index Cond: \(\(tenant_id = .*AND \(author_user_id = ',
  '5: …with the tenant AND the author literal in the Index Cond, so the count reads that author''s entries and never filters the tenant''s posts');
select doesnt_match(current_setting('tests.plan_count_default'), 'Seq Scan on feed_posts',
  '5: …with no sequential scan of feed_posts (which would read every tenant)');
select is(current_setting('tests.n_count_off')::int, 3,
  '5: positive control: with `communities` off the limit count is still 3');
select matches(current_setting('tests.plan_count_off'), 'Index (Only )?Scan using feed_posts_tenant_author(_pinned|_created)?_idx|Bitmap Index Scan on feed_posts_tenant_author(_pinned|_created)?_idx',
  '5: …and that count is an index probe on an author-keyed index');
select doesnt_match(current_setting('tests.plan_count_off'), 'Seq Scan on feed_posts',
  '5: …with no sequential scan of feed_posts');
select is(current_setting('tests.n_count_other_tenant')::int, 0,
  '5: tenant B''s lane counts ZERO of tenant A''s author even with the author''s id literal (positive control: tenant A''s lane counted 3 above)');

select * from finish();
rollback;
