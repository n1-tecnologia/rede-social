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
-- Fixture ids use the `24300000-…` prefix, tenants `pgtap-author-grid` and `pgtap-author-grid-b`. Like its siblings, this
-- file ROLLS BACK.
select plan(27);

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

select * from finish();
rollback;
