begin;
-- 245-feed-search.sql — the search of the feed by legend, inside Postgres (12.8-02; SRCH-09, SRCH-10, SRCH-11, SRCH-13,
-- SRCH-14, SRCH-16; D-926, D-927, D-928, D-930 as amended, D-932; T-12.8-01, T-12.8-02, T-12.8-05, T-12.8-06, T-12.8-07).
-- `GET /v1/feed?q=` (plan 12.8-01) runs ONE ids-first statement: a `with page as materialized` CTE of ids and keys carrying the
-- projection's row-filtering joins, the post page's own gate fragments, and the fold `app.imm_unaccent(lower(...)) like ...
-- escape '\'` on both sides, then the projection joined to those ids. This file pins, inside Postgres, what no TypeScript
-- test can: the fold, the literal wildcards, the PLAN of the real statement under row-level security, the cross-tenant
-- negatives and the equality between what the search returns and what the gate allows.
--
-- `pg_temp.search_sql` is the HAND COPY of the statement `feedPage` builds with `idsFirst` for the search
-- (`packages/modules/feed/server/service.ts`): the statement as `pg_stat_statements` shows it, with the bound parameters of an
-- unnamed prepared statement (custom plan) written as the literals they carry. A change of that statement shape is a change
-- of this builder.
--
-- 1. THE FOLD AND THE LITERAL WILDCARDS (SRCH-10, SRCH-11, SRCH-13; D-926, D-930; T-12.8-05, T-12.8-06). `app.imm_unaccent(
--    lower('ÇÃO')) = 'cao'` (so a database whose collation does not lower accented capitals fails the run loudly, research
--    Assumption A1); the Portuguese letter set and its capitals fold to their ASCII base, each pair its own named assertion;
--    the DIVERGENCE LIST the web fold does not share is pinned with the value THIS database returns (`ß` to `ss`, `æ` to `ae`,
--    `œ` to `oe`, `ﬁ` to `fi`, `ø` to `o`, `đ` to `d`, `ł` to `l`, fullwidth letters to ASCII, `½` to ` 1/2`, the typographic
--    apostrophe to an ASCII apostrophe and each curly double quote to a straight one), so a Postgres upgrade that moves
--    `unaccent.rules` fails this file instead of silently moving the web and database difference. The REAL statement, run
--    in a member lane, finds `acao` in `ação` and `AÇÃO`, `MUNOZ` in `Muñoz`, a substring in the middle of a long caption,
--    and treats `%`, `_` and a backslash as LITERALS (terms of exactly three of them included); a post with an empty
--    caption never matches; a term of three combining marks folds to the empty string and the statement's own `>= 3` clause
--    returns zero rows instead of every post.
--
-- 2. THE PLAN PIN (SRCH-14; D-930 as amended, D-932; T-12.8-07). On a volume fixture, the REAL ids-first statement, in a MEMBER
--    lane (`tests.as_tenant`, so the restrictive policies of `feed_posts` are in the plan) and in TEXT format, plans with no
--    `Seq Scan on feed_posts`, an `Index Cond` on `tenant_id` through one of the tenant-prefixed indexes, and the text
--    `CTE page` (the ids-first shape is itself pinned), in four shapes: the default read, the keyset page, `communities` off
--    and a moderator. WHICH of the tenant-prefixed indexes the planner prefers is a cost-model fact of one database, so the
--    NAME FAMILY is asserted and never one path. The file asserts NOTHING about a trigram or GIN index, on purpose: there is
--    none (D-930 as amended) and the planner cannot use one under row-level security (research Measurements). Sorting is
--    switched off (`set local enable_sort = off`, the 243 and 244 lesson) so a `Sort` in the plan would prove the index
--    cannot deliver the order, not that one machine's cost model preferred another path.
--    REVISIT TRIGGER (SRCH-16, D-930): a rare term above about 500 ms p95 on a hosted project, or about 250,000 posts in one
--    tenant, opens its own phase, with a security review; until then the absence of an index assertion is deliberate.
--
-- 3. THE CROSS-TENANT NEGATIVES (SRCH-09, T-12.8-01). A term that exists only in tenant A's posts returns zero rows from the
--    real statement AND from a plain `select count(*) from feed_posts where app.imm_unaccent(lower(caption)) like ...` in
--    tenant B's lane, each negative beside its POSITIVE CONTROL in tenant A's lane in the same block, so a fixture that failed
--    globally could not make a refusal pass.
--
-- 4. GATE EQUALITY (SRCH-10; D-927, D-928; T-12.8-02). For each viewer kind (a stranger of a followers post, a follower, the
--    author, an admin moderator, a blocked pair, a buyer and a non-buyer of a locked community) the set of ids the term
--    statement returns EQUALS the set the SAME statement returns with the term clause replaced by `true`, restricted to the
--    captions that contain the term in plain ASCII (an `ilike` oracle over ASCII-only fixture words): the term adds no reach.
--    The oracle is the gate-only form of the same text, not a second gate. Explicit negatives follow.
--
-- 5. THE SHORT TERM (D-931). The statement with a 2-character term executes and returns zero rows (the `>= 3` clause of the
--    predicate). The database does not pretend to enforce a minimum: the minimum of three characters is the CONTRACT's and the
--    ROUTE's (`q_too_short`), and this block only proves the statement is safe if it is ever reached with less.
--
-- Fixture ids use the `24500000-0000-4000-8000-…` prefix, tenants `pgtap-feed-search` and `pgtap-feed-search-b`. Like its
-- siblings, this file ROLLS BACK, so nothing here survives it, and the concurrent two-tenant case (EDGE-SRCH-09) is proven
-- over HTTP in plan 12.8-04: here the two lanes run one after the other inside one transaction.
select plan(110);

-- ── fixture (as the migration role) ────────────────────────────────────────────────────────────
select tests.tenant('pgtap-feed-search', 'Busca', '24500000-0000-4000-8000-000000000001');
select tests.tenant('pgtap-feed-search-b', 'Busca B', '24500000-0000-4000-8000-000000000011');
select tests.auth_user('admin@feed-search.local', '24500000-0000-4000-8000-000000000002');
select tests.auth_user('m1@feed-search.local', '24500000-0000-4000-8000-000000000003');
select tests.auth_user('m2@feed-search.local', '24500000-0000-4000-8000-000000000004');
select tests.auth_user('m3@feed-search.local', '24500000-0000-4000-8000-000000000005');
select tests.auth_user('admin@feed-search-b.local', '24500000-0000-4000-8000-000000000012');
select tests.auth_user('member@feed-search-b.local', '24500000-0000-4000-8000-000000000013');
select tests.member('24500000-0000-4000-8000-000000000001', '24500000-0000-4000-8000-000000000002', 'admin_tenant');
select tests.member('24500000-0000-4000-8000-000000000001', '24500000-0000-4000-8000-000000000003');
select tests.member('24500000-0000-4000-8000-000000000001', '24500000-0000-4000-8000-000000000004');
select tests.member('24500000-0000-4000-8000-000000000001', '24500000-0000-4000-8000-000000000005');
select tests.member('24500000-0000-4000-8000-000000000011', '24500000-0000-4000-8000-000000000012', 'admin_tenant');
select tests.member('24500000-0000-4000-8000-000000000011', '24500000-0000-4000-8000-000000000013');
-- `social` and `communities` are on for both tenants, as the neighbouring fixtures do (a missing row reads as disabled)
insert into public.tenant_modules (tenant_id, module_key, enabled) values
  ('24500000-0000-4000-8000-000000000001', 'social', true),
  ('24500000-0000-4000-8000-000000000001', 'communities', true),
  ('24500000-0000-4000-8000-000000000011', 'social', true),
  ('24500000-0000-4000-8000-000000000011', 'communities', true);
-- M2 follows M1 (so M2 reads M1's followers posts); M3 follows nobody
insert into public.social_follows (tenant_id, follower_user_id, followee_user_id) values
  ('24500000-0000-4000-8000-000000000001', '24500000-0000-4000-8000-000000000004', '24500000-0000-4000-8000-000000000003');

-- block 1's captions, organization posts of tenant A (the admin's, visibility tenant)
insert into public.feed_posts (id, tenant_id, author_user_id, caption, visibility, media_kind, created_at) values
  ('24500000-0000-4000-8000-000000000b01', '24500000-0000-4000-8000-000000000001', '24500000-0000-4000-8000-000000000002', 'a%b', 'tenant', 'none', now() - interval '1 minute'),
  ('24500000-0000-4000-8000-000000000b02', '24500000-0000-4000-8000-000000000001', '24500000-0000-4000-8000-000000000002', 'a_b', 'tenant', 'none', now() - interval '2 minutes'),
  ('24500000-0000-4000-8000-000000000b03', '24500000-0000-4000-8000-000000000001', '24500000-0000-4000-8000-000000000002', E'a\\b', 'tenant', 'none', now() - interval '3 minutes'),
  ('24500000-0000-4000-8000-000000000b04', '24500000-0000-4000-8000-000000000001', '24500000-0000-4000-8000-000000000002', 'aXb', 'tenant', 'none', now() - interval '4 minutes'),
  ('24500000-0000-4000-8000-000000000b05', '24500000-0000-4000-8000-000000000001', '24500000-0000-4000-8000-000000000002', 'ação', 'tenant', 'none', now() - interval '5 minutes'),
  ('24500000-0000-4000-8000-000000000b06', '24500000-0000-4000-8000-000000000001', '24500000-0000-4000-8000-000000000002', 'AÇÃO', 'tenant', 'none', now() - interval '6 minutes'),
  ('24500000-0000-4000-8000-000000000b07', '24500000-0000-4000-8000-000000000001', '24500000-0000-4000-8000-000000000002', 'Muñoz', 'tenant', 'none', now() - interval '7 minutes'),
  ('24500000-0000-4000-8000-000000000b08', '24500000-0000-4000-8000-000000000001', '24500000-0000-4000-8000-000000000002', '', 'tenant', 'none', now() - interval '8 minutes'),
  ('24500000-0000-4000-8000-000000000b09', '24500000-0000-4000-8000-000000000001', '24500000-0000-4000-8000-000000000002', 'primeiro trecho do texto com xylophonemeio no centro e mais texto no fim', 'tenant', 'none', now() - interval '9 minutes'),
  ('24500000-0000-4000-8000-000000000b0a', '24500000-0000-4000-8000-000000000001', '24500000-0000-4000-8000-000000000002', E'tres %_\\ literais', 'tenant', 'none', now() - interval '10 minutes');

-- helpers. All of them live in pg_temp (builders, called as the owner) or in `tests` (readers, called from a lane: a temp
-- function is not callable by the `authenticated` role, 243's lesson) and ROLL BACK with the file.
-- `tests.fs_ids` / `tests.fs_captions` run a statement text in the current lane and return the ids (sorted) or the captions
-- (sorted in the C collation, so the expected arrays below do not depend on the database's collation); `tests.fs_plan` returns
-- its `explain (costs off)` in TEXT format (where `Seq Scan on feed_posts` is literally what a sequential scan prints: the
-- JSON format splits it into two keys and would make the negative check vacuous, 120's lesson).
create or replace function tests.fs_ids(p_sql text) returns uuid[]
language plpgsql as $$
declare
  v uuid[];
begin
  execute 'select coalesce(array_agg(id order by id), ''{}''::uuid[]) from (' || p_sql || ') q' into v;
  return v;
end
$$;
create or replace function tests.fs_captions(p_sql text) returns text[]
language plpgsql as $$
declare
  v text[];
begin
  execute 'select coalesce(array_agg(caption order by caption collate "C"), ''{}''::text[]) from (' || p_sql || ') q' into v;
  return v;
end
$$;
create or replace function tests.fs_plan(p_sql text) returns text
language plpgsql as $$
declare
  v_plan text := '';
  v_line text;
begin
  for v_line in execute 'explain (costs off) ' || p_sql loop
    v_plan := v_plan || v_line || E'\n';
  end loop;
  return v_plan;
end
$$;
grant execute on function tests.fs_ids(text), tests.fs_captions(text), tests.fs_plan(text) to public;

-- THE STATEMENT, one builder (owner context). The term and its LIKE-escaped form are written as literals through
-- `quote_literal`; the escaping is `likeEscape` of the kernel (the backslash first, then the percent sign and the underscore).
-- `p_gate_only` replaces the three term clauses by `true`: the gate-only form the equality block compares against.
create or replace function pg_temp.search_sql(
  p_term text, p_viewer uuid, p_can_moderate boolean default false, p_communities boolean default true,
  p_keyset boolean default false, p_gate_only boolean default false, p_limit int default 11
) returns text
language plpgsql as $f$
declare
  v_needle text := replace(replace(replace(p_term, '\', '\\'), '%', '\%'), '_', '\_');
  v_locked text;
  v_visible text;
  v_terms text;
  v_keyset text;
begin
  v_locked := case when p_communities
                   then $q$and (p.community_id is null or p.community_id <> all (coalesce((select app.community_locked_ids()), '{}'::uuid[])))$q$
                   else $q$and p.community_id is null$q$ end;
  v_visible := case when p_can_moderate
                    then $q$(p.visibility = 'tenant' or p.visibility = 'community'
                             or ((select app.social_enabled())
                                 and ms.status = 'active' and ms.blocked_at is null and ms.deleted_at is null))$q$
                    else $q$(p.visibility = 'tenant' or p.visibility = 'community'
                             or (p.visibility = 'followers' and (select app.social_enabled())
                                 and p.author_user_id = any (coalesce((select app.social_visible_author_ids()), '{}'::uuid[]))))$q$ end;
  v_terms := case when p_gate_only then 'and true'
                  else $q$and p.caption <> ''
         and length(app.imm_unaccent(lower($q$ || quote_literal(p_term) || $q$::text))) >= 3
         and app.imm_unaccent(lower(p.caption))
             like '%' || app.imm_unaccent(lower($q$ || quote_literal(v_needle) || $q$::text)) || '%' escape '\'$q$ end;
  v_keyset := case when p_keyset
                   then $q$and (p.created_at, p.id) < (now() - interval '1000 minutes', 'ffffffff-ffff-4fff-8fff-ffffffffffff'::uuid)$q$
                   else $q$and (null::timestamptz is null or (p.created_at, p.id) < (null::timestamptz, null::uuid))$q$ end;
  return $q$
    with page as materialized (
      select p.id, p.created_at
        from feed_posts p
        join memberships ms on ms.user_id = p.author_user_id
        join member_profiles mp on mp.membership_id = ms.id
        left join public.communities c
               on c.id = p.community_id and c.tenant_id = p.tenant_id
       where p.deleted_at is null and c.deleted_at is null
         and not app.is_blocked_by_viewer(p.author_user_id)
         $q$ || v_locked || $q$
         and $q$ || v_visible || $q$
         and (p.author_user_id = $q$ || quote_literal(p_viewer::text) || $q$::uuid or (true
           and (p.media_kind <> 'video' or exists (
             select 1
               from feed_post_media vm
               join media_assets va on va.id = vm.media_asset_id
              where vm.post_id = p.id
                and vm.kind = 'video'
                and va.status = 'ready'))))
         $q$ || v_terms || $q$
         $q$ || v_keyset || $q$
       order by p.created_at desc, p.id desc
       limit $q$ || p_limit || $q$
    )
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
      join page on page.id = p.id
     order by p.created_at desc, p.id desc$q$;
end
$f$;

-- ── 1. the fold and the literal wildcards ───────────────────────────────────────────────────────
-- the statements of block 1, built as the owner for the viewer M3 (a stranger: reads the organization's posts, follows nobody)
select set_config('tests.q_acao',
  pg_temp.search_sql('acao', '24500000-0000-4000-8000-000000000005'), true);
select set_config('tests.q_acao_upper',
  pg_temp.search_sql('AÇÃO', '24500000-0000-4000-8000-000000000005'), true);
select set_config('tests.q_munoz',
  pg_temp.search_sql('MUNOZ', '24500000-0000-4000-8000-000000000005'), true);
select set_config('tests.q_percent',
  pg_temp.search_sql('a%b', '24500000-0000-4000-8000-000000000005'), true);
select set_config('tests.q_underscore',
  pg_temp.search_sql('a_b', '24500000-0000-4000-8000-000000000005'), true);
select set_config('tests.q_backslash',
  pg_temp.search_sql(E'a\\b', '24500000-0000-4000-8000-000000000005'), true);
select set_config('tests.q_middle',
  pg_temp.search_sql('phonem', '24500000-0000-4000-8000-000000000005'), true);
select set_config('tests.q_three_literals',
  pg_temp.search_sql(E'%_\\', '24500000-0000-4000-8000-000000000005'), true);
select set_config('tests.q_three_percent',
  pg_temp.search_sql('%%%', '24500000-0000-4000-8000-000000000005'), true);
select set_config('tests.q_three_underscore',
  pg_temp.search_sql('___', '24500000-0000-4000-8000-000000000005'), true);
select set_config('tests.q_three_backslash',
  pg_temp.search_sql(E'\\\\\\', '24500000-0000-4000-8000-000000000005'), true);
select set_config('tests.q_gate',
  pg_temp.search_sql('', '24500000-0000-4000-8000-000000000005', false, true, false, true), true);
select set_config('tests.q_marks',
  pg_temp.search_sql(U&'\0301\0302\0303', '24500000-0000-4000-8000-000000000005'), true);

-- the database half of the fold: no lane needed, the function is immutable and pure
select is(app.imm_unaccent(lower('ÇÃO')), 'cao',
  '1: app.imm_unaccent(lower(''ÇÃO'')) = ''cao'': the database lowers accented capitals (research Assumption A1)');
-- the Portuguese letter set, lowercase: one named assertion per pair
select is(app.imm_unaccent(lower(t.x)), t.y, '1: fold of the lowercase ' || t.x || ' is ' || t.y)
  from (values
    (1, 'á', 'a'), (2, 'à', 'a'), (3, 'â', 'a'), (4, 'ã', 'a'), (5, 'ä', 'a'), (6, 'å', 'a'),
    (7, 'ç', 'c'),
    (8, 'é', 'e'), (9, 'è', 'e'), (10, 'ê', 'e'), (11, 'ë', 'e'),
    (12, 'í', 'i'), (13, 'ì', 'i'), (14, 'î', 'i'), (15, 'ï', 'i'),
    (16, 'ñ', 'n'),
    (17, 'ó', 'o'), (18, 'ò', 'o'), (19, 'ô', 'o'), (20, 'õ', 'o'), (21, 'ö', 'o'),
    (22, 'ú', 'u'), (23, 'ù', 'u'), (24, 'û', 'u'), (25, 'ü', 'u'),
    (26, 'ý', 'y'), (27, 'ÿ', 'y')
  ) t(n, x, y) order by t.n;
-- and their capitals (folded through `lower`, as the statement does on both sides)
select is(app.imm_unaccent(lower(t.x)), t.y, '1: fold of the capital ' || t.x || ' is ' || t.y)
  from (values
    (1, 'Á', 'a'), (2, 'À', 'a'), (3, 'Â', 'a'), (4, 'Ã', 'a'), (5, 'Ä', 'a'), (6, 'Å', 'a'),
    (7, 'Ç', 'c'),
    (8, 'É', 'e'), (9, 'È', 'e'), (10, 'Ê', 'e'), (11, 'Ë', 'e'),
    (12, 'Í', 'i'), (13, 'Ì', 'i'), (14, 'Î', 'i'), (15, 'Ï', 'i'),
    (16, 'Ñ', 'n'),
    (17, 'Ó', 'o'), (18, 'Ò', 'o'), (19, 'Ô', 'o'), (20, 'Õ', 'o'), (21, 'Ö', 'o'),
    (22, 'Ú', 'u'), (23, 'Ù', 'u'), (24, 'Û', 'u'), (25, 'Ü', 'u'),
    (26, 'Ý', 'y'), (27, 'Ÿ', 'y')
  ) t(n, x, y) order by t.n;
-- EDGE-SRCH-13: neighbouring letters are separate named pairs
select is(app.imm_unaccent(lower('c')), 'c', '1: adjacency: the plain c folds to itself');
select is(app.imm_unaccent(lower('ç')), app.imm_unaccent(lower('c')),
  '1: adjacency: ç and c fold to the SAME base (a search for "cao" finds "ção")');
select isnt(app.imm_unaccent(lower('ã')), app.imm_unaccent(lower('ç')),
  '1: adjacency: ã and ç do not collapse into one another (a and c stay different letters)');
select is(app.imm_unaccent(lower('a')), app.imm_unaccent(lower('ã')),
  '1: adjacency: a and ã fold to the SAME base');
-- the DIVERGENCE LIST: what THIS database returns where the web fold does not agree (measured on the local stack, Postgres 17.6)
select is(app.imm_unaccent(lower(t.x)), t.y, '1: divergence ' || t.n || ': ' || t.x || ' folds to [' || t.y || '] in the database')
  from (values
    (1, 'ß', 'ss'), (2, 'æ', 'ae'), (3, 'œ', 'oe'), (4, 'ﬁ', 'fi'), (5, 'ø', 'o'), (6, 'đ', 'd'), (7, 'ł', 'l'),
    (8, 'ａｂｃ', 'abc'), (9, '½', ' 1/2'), (10, '’', ''''), (11, '“', '"'), (12, '”', '"')
  ) t(n, x, y) order by t.n;
select is(app.imm_unaccent(lower('')), '', '1: the fold of the empty string is the empty string');
select is(app.imm_unaccent(lower(U&'\0301\0302\0303')), '', '1: three combining marks fold to the empty string');
select is(length(app.imm_unaccent(lower(U&'\0301\0302\0303'))), 0,
  '1: …so the statement''s own `length(...) >= 3` clause is false for it (T-12.8-06)');

-- the real statement in the member lane of M3
select tests.as_tenant('24500000-0000-4000-8000-000000000001', '24500000-0000-4000-8000-000000000005');
select is(tests.fs_captions(current_setting('tests.q_acao')), array['AÇÃO', 'ação'],
  '1: the real statement finds `acao` in both `ação` and `AÇÃO` (tracer)');
select is(tests.fs_captions(current_setting('tests.q_acao_upper')), array['AÇÃO', 'ação'],
  '1: …and the term `AÇÃO` (capitals and accents) finds the same two: the fold runs on both sides');
select is(tests.fs_captions(current_setting('tests.q_munoz')), array['Muñoz'],
  '1: `MUNOZ` finds `Muñoz`');
select is(tests.fs_captions(current_setting('tests.q_percent')), array['a%b'],
  '1: the term `a%b` finds only the caption `a%b` (the percent sign is literal, `aXb` is not found)');
select is(tests.fs_captions(current_setting('tests.q_underscore')), array['a_b'],
  '1: the term `a_b` finds only the caption `a_b` (the underscore is literal, `aXb` is not found)');
select is(tests.fs_captions(current_setting('tests.q_backslash')), array[E'a\\b'],
  '1: the term with ONE backslash finds only the caption with one backslash (the backslash is literal)');
select is(tests.fs_captions(current_setting('tests.q_middle')),
  array['primeiro trecho do texto com xylophonemeio no centro e mais texto no fim'],
  '1: a substring in the MIDDLE of a long caption finds it');
select is(tests.fs_ids(current_setting('tests.q_acao')) @> array['24500000-0000-4000-8000-000000000b08'::uuid], false,
  '1: the empty-caption post is never among the matches');
select is(tests.fs_ids(current_setting('tests.q_gate')) @> array['24500000-0000-4000-8000-000000000b08'::uuid], true,
  '1: positive control: the gate-only form of the statement DOES reach the empty-caption post, so only the term clause keeps it out');
select is(tests.fs_captions(current_setting('tests.q_three_literals')), array[E'tres %_\\ literais'],
  '1: EDGE-SRCH-11: the three-character term `%_\` finds only the caption that contains it literally');
select is(tests.fs_captions(current_setting('tests.q_three_percent')), array[]::text[],
  '1: EDGE-SRCH-11: `%%%` finds nothing (an unescaped percent would match every post)');
select is(tests.fs_captions(current_setting('tests.q_three_underscore')), array[]::text[],
  '1: EDGE-SRCH-11: `___` finds nothing (an unescaped underscore would match every caption of three characters or more)');
select is(tests.fs_captions(current_setting('tests.q_three_backslash')), array[]::text[],
  '1: EDGE-SRCH-11: three backslashes find nothing');
select is(tests.fs_captions(current_setting('tests.q_marks')), array[]::text[],
  '1: a term of three combining marks returns ZERO rows, not every post (T-12.8-06)');
reset role;


-- ── 2. the plan pin of the real ids-first statement, on a volume fixture ─────────────────────────
-- tenant A: 8,000 posts, three of every eight by the prolific author M1, the rest by M3, interleaved so M1's rows sit on
-- every heap page. A third of M1's posts are `followers` and a tenth of ALL posts are `video` posts with no ready asset, so
-- the visibility and the video clauses are real filters (the 09-04 and 12.6 lesson). A rare term (`rarexyzterm`) sits in one
-- post of a hundred and a dense term (`densetermfoo`) in one of ten. Tenant B holds 10,000 posts, so a sequential scan would
-- read other tenants' rows. M2 follows M1, so the statement returns rows in M2's lane. (The claims of block 1's last lane are
-- cleared first: the member-update guard trigger reads them even as the owner.)
select set_config('request.jwt.claims', '', true);
insert into public.feed_posts (id, tenant_id, author_user_id, caption, visibility, media_kind, created_at)
select ('245f0000-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid,
       '24500000-0000-4000-8000-000000000001',
       case when g % 8 < 3 then '24500000-0000-4000-8000-000000000003'::uuid
            else '24500000-0000-4000-8000-000000000005'::uuid end,
       'volume ' || g
         || case when g % 100 = 50 then ' rarexyzterm' else '' end
         || case when g % 10 = 1 then ' densetermfoo' else '' end,
       case when g % 8 < 3 and g % 3 = 0 then 'followers' else 'tenant' end,
       case when g % 10 = 7 then 'video' else 'none' end,
       now() - ((g + 20) || ' minutes')::interval
  from generate_series(1, 8000) g;
insert into public.feed_posts (id, tenant_id, author_user_id, caption, created_at)
select ('245b0000-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid,
       '24500000-0000-4000-8000-000000000011',
       '24500000-0000-4000-8000-000000000013',
       'outro tenant ' || g
         || case when g % 100 = 50 then ' rarexyzterm' else '' end
         || case when g % 10 = 1 then ' densetermfoo' else '' end,
       now() - (g || ' minutes')::interval
  from generate_series(1, 10000) g;
-- the statistics of EVERY table the statement joins: on a freshly reset database (CI runs this file before any seed) they carry
-- nothing, and the planner then chose a different shape (243's lesson, 2026-12-01). The analyzes roll back with the file.
analyze public.feed_posts;
analyze public.memberships;
analyze public.member_profiles;
analyze public.communities;
analyze public.feed_likes;
analyze public.feed_link_previews;
analyze public.feed_post_media;
analyze public.media_assets;
analyze public.stories;
analyze public.story_highlight_items;
analyze public.story_highlights;
-- the plans below assert that the statement CAN be served by a tenant-prefixed index in order, not which path one machine's
-- cost model happens to prefer. With sorting switched off the only sort-free path is an index, so a `Sort Key: p.created_at`
-- in the plan would still mean no index can deliver the order. Rolls back with the file.
set local enable_sort = off;

select set_config('tests.s_default',
  pg_temp.search_sql('rarexyzterm', '24500000-0000-4000-8000-000000000004'), true);
select set_config('tests.s_keyset',
  pg_temp.search_sql('rarexyzterm', '24500000-0000-4000-8000-000000000004', false, true, true), true);
select set_config('tests.s_off',
  pg_temp.search_sql('rarexyzterm', '24500000-0000-4000-8000-000000000004', false, false), true);
select set_config('tests.s_mod',
  pg_temp.search_sql('rarexyzterm', '24500000-0000-4000-8000-000000000002', true), true);
select set_config('tests.s_dense',
  pg_temp.search_sql('densetermfoo', '24500000-0000-4000-8000-000000000004'), true);

select is((select count(*)::int from public.feed_posts where tenant_id = '24500000-0000-4000-8000-000000000001'), 8010,
  '2: the fixture holds 8,010 posts of tenant A (8,000 of volume and the ten of block 1) and 10,000 of tenant B');

-- the member lane of M2 (RLS on, the restrictive policies of feed_posts are in the plan)
select tests.as_tenant('24500000-0000-4000-8000-000000000001', '24500000-0000-4000-8000-000000000004');
select set_config('tests.plan_default', tests.fs_plan(current_setting('tests.s_default')), true);
select set_config('tests.plan_keyset', tests.fs_plan(current_setting('tests.s_keyset')), true);
select set_config('tests.plan_off', tests.fs_plan(current_setting('tests.s_off')), true);
select set_config('tests.rows_default', cardinality(tests.fs_ids(current_setting('tests.s_default')))::text, true);
select set_config('tests.rows_keyset', cardinality(tests.fs_ids(current_setting('tests.s_keyset')))::text, true);
select set_config('tests.rows_off', cardinality(tests.fs_ids(current_setting('tests.s_off')))::text, true);
select set_config('tests.rows_dense', cardinality(tests.fs_ids(current_setting('tests.s_dense')))::text, true);
reset role;
-- the moderator: the admin lane, whose `memberPostVisible` branch reads `ms`
select tests.as_tenant('24500000-0000-4000-8000-000000000001', '24500000-0000-4000-8000-000000000002', 'admin_tenant');
select set_config('tests.plan_mod', tests.fs_plan(current_setting('tests.s_mod')), true);
select set_config('tests.rows_mod', cardinality(tests.fs_ids(current_setting('tests.s_mod')))::text, true);
reset role;
select is(current_setting('tests.rows_dense')::int, 11,
  '2: positive control: the dense term in the member lane returns a full page of 11 (ten and the over-fetch)');
select is(current_setting('tests.rows_default')::int, 11,
  '2: positive control: the default read (communities on, a follower) returns a full page of 11 for the rare term');
select doesnt_match(current_setting('tests.plan_default'), 'Seq Scan on feed_posts',
  '2: the default read (communities on, a follower) plans with no sequential scan of feed_posts (which would read every tenant)');
select matches(current_setting('tests.plan_default'), 'CTE page.*Index Cond: \(tenant_id = ',
  '2: …the page CTE carries an Index Cond on tenant_id');
select matches(current_setting('tests.plan_default'),
  'CTE page.*Index Scan using feed_posts_tenant_(created_all|created|org_created|org_nocommunity_created)_idx on feed_posts p_1',
  '2: …through an index of the tenant-prefixed family (which one is a cost-model fact of this database, never pinned)');
select matches(current_setting('tests.plan_default'), 'CTE page',
  '2: …and the ids-first shape is itself pinned: the plan holds the `CTE page`');
select is(current_setting('tests.rows_keyset')::int, 11,
  '2: positive control: the keyset page returns a full page of 11 for the rare term');
select doesnt_match(current_setting('tests.plan_keyset'), 'Seq Scan on feed_posts',
  '2: the keyset page plans with no sequential scan of feed_posts (which would read every tenant)');
select matches(current_setting('tests.plan_keyset'), 'CTE page.*Index Cond: \(tenant_id = ',
  '2: …the page CTE carries an Index Cond on tenant_id');
select matches(current_setting('tests.plan_keyset'),
  'CTE page.*Index Scan using feed_posts_tenant_(created_all|created|org_created|org_nocommunity_created)_idx on feed_posts p_1',
  '2: …through an index of the tenant-prefixed family (which one is a cost-model fact of this database, never pinned)');
select matches(current_setting('tests.plan_keyset'), 'CTE page',
  '2: …and the ids-first shape is itself pinned: the plan holds the `CTE page`');
select is(current_setting('tests.rows_off')::int, 11,
  '2: positive control: `communities` off returns a full page of 11 for the rare term');
select doesnt_match(current_setting('tests.plan_off'), 'Seq Scan on feed_posts',
  '2: `communities` off plans with no sequential scan of feed_posts (which would read every tenant)');
select matches(current_setting('tests.plan_off'), 'CTE page.*Index Cond: \(tenant_id = ',
  '2: …the page CTE carries an Index Cond on tenant_id');
select matches(current_setting('tests.plan_off'),
  'CTE page.*Index Scan using feed_posts_tenant_(created_all|created|org_created|org_nocommunity_created)_idx on feed_posts p_1',
  '2: …through an index of the tenant-prefixed family (which one is a cost-model fact of this database, never pinned)');
select matches(current_setting('tests.plan_off'), 'CTE page',
  '2: …and the ids-first shape is itself pinned: the plan holds the `CTE page`');
select is(current_setting('tests.rows_mod')::int, 11,
  '2: positive control: a moderator (the admin lane) returns a full page of 11 for the rare term');
select doesnt_match(current_setting('tests.plan_mod'), 'Seq Scan on feed_posts',
  '2: a moderator (the admin lane) plans with no sequential scan of feed_posts (which would read every tenant)');
select matches(current_setting('tests.plan_mod'), 'CTE page.*Index Cond: \(tenant_id = ',
  '2: …the page CTE carries an Index Cond on tenant_id');
select matches(current_setting('tests.plan_mod'),
  'CTE page.*Index Scan using feed_posts_tenant_(created_all|created|org_created|org_nocommunity_created)_idx on feed_posts p_1',
  '2: …through an index of the tenant-prefixed family (which one is a cost-model fact of this database, never pinned)');
select matches(current_setting('tests.plan_mod'), 'CTE page',
  '2: …and the ids-first shape is itself pinned: the plan holds the `CTE page`');

select * from finish();
rollback;
