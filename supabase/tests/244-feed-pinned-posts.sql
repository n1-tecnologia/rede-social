begin;
-- 244-feed-pinned-posts.sql — the pin column of a post, inside Postgres (12.7-01; PIN-01, PIN-02, PIN-03, PIN-18; D-912,
-- D-918, D-923; T-12.7-01, T-12.7-02, T-12.7-04). A member pins their own post to their own profile by writing
-- `feed_posts.pinned_at`; the grid reads the pinned branch through a partial index. Plan 12.7-05 appends the plan pins of
-- the two real statements (the pinned branch of the grid and the limit count of the pin write) as blocks 4 and 5 (the 243
-- precedent), so the plan count below moves with them.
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
-- Fixture ids use the `24400000-…` prefix, tenants `pgtap-pinned` and `pgtap-pinned-b`. Like its siblings, this file
-- ROLLS BACK.
select plan(36);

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

select * from finish();
rollback;
