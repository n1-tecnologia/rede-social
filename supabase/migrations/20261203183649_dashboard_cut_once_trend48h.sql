-- dashboard_cut_once_trend48h (quick 261203-l82, D1, D2, D3; D-498) — the owner dashboard's nightly
-- snapshot reads the cut set once per statement, Conteúdo stops counting members whose access is cut,
-- and the weekly trend measures every post at the same age (its first 48 hours).
-- Hand-written (`drizzle-kit generate --custom`), sorted AFTER `20261130192612_feed_member_update_allowlist_pinned.sql`.
--
-- WHY (D1). The four definers of `20261021012916_dashboard_exclude_cut.sql` exclude cut members with a
-- FROM-less subselect `cross join (select coalesce(app.access_cut_user_ids(app.tenant_id()), '{}'::uuid[])
-- as ids) cx`. PostgreSQL pulls that subselect up into the outer query, so `app.access_cut_user_ids` lands
-- in the per-row Filter of `memberships` (`Filter: (... user_id <> ALL (COALESCE(<expr>, '{}')))`) and
-- runs ONCE PER MEMBERSHIP ROW; each call checks every member through `app.access_state`, so every call
-- site costs members² access checks, and a build has about 8 call sites (`dashboard_member_actions` alone
-- is read 5 times). It fit under the 120 s statement timeout at 166 members and fails at 200 with `57014`
-- (proven with EXPLAIN VERBOSE on PostgreSQL 17.6, tenant igor-alves, last good snapshot 2026-11-17).
--
-- WHAT. Five `create or replace` of existing definer functions, each copied VERBATIM from its LATEST
-- definition:
--   1-4. `app.dashboard_member_actions(date, date)`, `app.dashboard_member_rows(date)`,
--        `app.dashboard_area_members(date)`, `app.dashboard_area_overview(date)`, from
--        `20261021012916_dashboard_exclude_cut.sql`. Two edits each: a 4-line `cut as materialized (...)`
--        CTE right after the `b` CTE, and the cross-joined subselect line replaced by `cross join cut cx`
--        (alias `cx` kept, so every `<> all (cx.ids)` predicate is untouched).
--   5.   `app.dashboard_area_content(date)`, from `20261019003131_dashboard_content_functions.sql` (the
--        function only; the builder that follows it there is NOT re-created). Edits: the same `cut` CTE;
--        (D2) its member set `m` cross-joins `cut` and adds `ms.user_id <> all (cx.ids)`, the line the
--        exclude-cut functions use, so a cut member's likes, comments, story views and associations no
--        longer count; (D3) a new CTE `pp48` (each post whose first 48 hours ended by the end of D, with
--        its member likes + live comments made before `created_at + 48 hours`) feeds `weekly` instead of
--        `pp`, which now feeds only the heatmap and the communities.
-- A MATERIALIZED CTE and not `offset 0`: a CTE Scan reads its tuplestore on every rescan, while a
-- one-row subquery on the inner side of a nested loop is re-executed on every rescan.
--
-- WHAT STAYS. `app.access_cut_user_ids` and the access-gate functions (other callers call it once in
-- plpgsql), the 120 s timeout, `app.dashboard_build_snapshot` and its payload version, the payload shape
-- (`weeklyPerPost` keeps its keys), the heatmap, byCommunity, the KPIs' formulas, the items and the
-- associations. With the gate off, or `payments` disabled, the cut set is empty and `<> all ('{}')` is
-- true for every row: the four D1 functions answer byte for byte what they did.
--
-- WHEN. The next nightly build. igor-alves has no snapshot for yesterday, so it rebuilds on the first
-- hourly dispatch after deploy; the D2 and D3 figures apply from that build (older snapshots keep theirs).
--
-- RELEASE ORDER. Expand-only: `create or replace` with IDENTICAL signatures, return types, `security
-- definer set search_path = ''` and the same `revoke` as each original, repeated verbatim so the ACLs
-- cannot drift. No table, column or policy changes. Safe to roll back by re-applying the originals.
-- No statement picks a single row with a LIMIT (pgTAP 040).

create or replace function app.dashboard_member_actions(p_from date, p_to date)
returns table (
  membership_id uuid,
  user_id uuid,
  at timestamptz,
  day date,
  action text,
  strong boolean,
  post_id uuid,
  community_id uuid,
  on_post boolean
)
language sql stable security definer set search_path = '' as $$
  with b as (
    select t.timezone as tz,
           coalesce(p_from::timestamp at time zone t.timezone, '-infinity'::timestamptz) as from_at,
           ((p_to + 1)::timestamp at time zone t.timezone) as until_at
      from public.tenants t
     where t.id = app.tenant_id()
  ),
  -- Quick 261203-l82 (D1): the cut set, evaluated ONCE per statement (a CTE Scan), never per membership row.
  cut as materialized (
    select coalesce(app.access_cut_user_ids(app.tenant_id()), '{}'::uuid[]) as ids
  ),
  m as (
    select ms.id, ms.user_id
      from public.memberships ms
      cross join cut cx
     where ms.tenant_id = app.tenant_id()
       and ms.role = 'member'
       and ms.status = 'active'
       and ms.blocked_at is null
       and ms.deleted_at is null
       -- D-498: a member whose subscription is not active is not an active member.
       and ms.user_id <> all (cx.ids)
  ),
  src as (
    select l.user_id, l.created_at as at, 'like'::text as action, false as strong,
           coalesce(l.post_id, c.post_id) as post_id,
           (l.post_id is not null or l.comment_id is not null) as on_post
      from b
      join public.feed_likes l
        on l.tenant_id = app.tenant_id()
       and l.created_at >= b.from_at and l.created_at < b.until_at
      left join public.feed_comments c
        on c.id = l.comment_id and c.tenant_id = app.tenant_id()
    union all
    select c.author_user_id, c.created_at, 'comment', true, c.post_id, c.post_id is not null
      from b
      join public.feed_comments c
        on c.tenant_id = app.tenant_id()
       and c.deleted_at is null
       and c.created_at >= b.from_at and c.created_at < b.until_at
    union all
    select p.author_user_id, p.created_at, 'post', true, p.id, true
      from b
      join public.feed_posts p
        on p.tenant_id = app.tenant_id()
       and p.deleted_at is null
       and p.created_at >= b.from_at and p.created_at < b.until_at
    union all
    select ea.user_id, ea.responded_at, 'rsvp', false, null::uuid, false
      from b
      join public.event_attendances ea
        on ea.tenant_id = app.tenant_id()
       and ea.status in ('going', 'checked_in')
       and ea.responded_at >= b.from_at and ea.responded_at < b.until_at
    union all
    select ea.user_id, ea.checked_in_at, 'checkin', true, null::uuid, false
      from b
      join public.event_attendances ea
        on ea.tenant_id = app.tenant_id()
       and ea.status in ('checked_in', 'walk_in')
       and ea.checked_in_at >= b.from_at and ea.checked_in_at < b.until_at
    union all
    select o.user_id, o.paid_at, 'order', true, null::uuid, false
      from b
      join public.store_orders o
        on o.tenant_id = app.tenant_id()
       and o.status = 'paid'
       and o.paid_at >= b.from_at and o.paid_at < b.until_at
  )
  select m.id, m.user_id, s.at, (s.at at time zone b.tz)::date, s.action, s.strong, s.post_id,
         p.community_id, s.on_post
    from src s
    join m on m.user_id = s.user_id
    cross join b
    left join public.feed_posts p
      on p.id = s.post_id and p.tenant_id = app.tenant_id()
$$;--> statement-breakpoint
revoke all on function app.dashboard_member_actions(date, date) from public, anon, authenticated, service_role;--> statement-breakpoint

create or replace function app.dashboard_member_rows(p_day date)
returns table (
  tenant_id uuid,
  membership_id uuid,
  user_id uuid,
  snapshot_day date,
  built_at timestamptz,
  band text,
  band_d30 text,
  band_d60 text,
  last_active_at timestamptz,
  active_days_30 integer,
  strong_30 integer,
  top_community_id uuid,
  has_push boolean,
  community_bands jsonb,
  insights jsonb
)
language sql stable security definer set search_path = '' as $$
  with b as (
    select t.timezone as tz, ((p_day + 1)::timestamp at time zone t.timezone) as until_at
      from public.tenants t
     where t.id = app.tenant_id()
  ),
  -- Quick 261203-l82 (D1): the cut set, evaluated ONCE per statement (a CTE Scan), never per membership row.
  cut as materialized (
    select coalesce(app.access_cut_user_ids(app.tenant_id()), '{}'::uuid[]) as ids
  ),
  m as (
    select ms.id, ms.user_id, (ms.joined_at at time zone b.tz)::date as joined_day
      from public.memberships ms
      cross join b
      cross join cut cx
     where ms.tenant_id = app.tenant_id()
       and ms.role = 'member'
       and ms.status = 'active'
       and ms.blocked_at is null
       and ms.deleted_at is null
       and ms.joined_at < b.until_at
       -- D-498: a member whose subscription is not active is not an active member.
       and ms.user_id <> all (cx.ids)
  ),
  a as (
    select x.membership_id, x.at, x.day, x.action, x.strong, x.post_id, x.community_id, x.on_post
      from app.dashboard_member_actions(null, p_day) x
  ),
  -- One row per member per active day, with that day's strong actions.
  d as (
    select a.membership_id, a.day, count(*) filter (where a.strong) as strong
      from a
     group by a.membership_id, a.day
  ),
  -- Active days and strong actions per 30-day window: D-29..D, D-59..D-30, D-89..D-60, D-119..D-90.
  g as (
    select d.membership_id,
           count(distinct d.day) filter (where d.day between p_day - 29 and p_day) as days_0,
           coalesce(sum(d.strong) filter (where d.day between p_day - 29 and p_day), 0) as strong_0,
           count(distinct d.day) filter (where d.day between p_day - 59 and p_day - 30) as days_30,
           coalesce(sum(d.strong) filter (where d.day between p_day - 59 and p_day - 30), 0) as strong_30,
           count(distinct d.day) filter (where d.day between p_day - 89 and p_day - 60) as days_60,
           coalesce(sum(d.strong) filter (where d.day between p_day - 89 and p_day - 60), 0) as strong_60,
           count(distinct d.day) filter (where d.day between p_day - 119 and p_day - 90) as days_90
      from d
     group by d.membership_id
  ),
  last_at as (
    select a.membership_id, max(a.at) as at
      from a
     group by a.membership_id
  ),
  last30 as (
    select a.membership_id,
           count(*) filter (where a.action = 'like') as likes,
           count(*) filter (where a.action = 'comment') as comments,
           count(*) filter (where a.action = 'checkin') as check_ins,
           count(*) filter (where a.action = 'order') as orders
      from a
     where a.day between p_day - 29 and p_day
     group by a.membership_id
  ),
  -- Active days per 7-day block ending D: block 11 = D-6..D, block 0 = D-83..D-77.
  wk as (
    select d.membership_id, 11 - (p_day - d.day) / 7 as i, count(*) as days
      from d
     where d.day between p_day - 83 and p_day
     group by d.membership_id, 11 - (p_day - d.day) / 7
  ),
  weekly as (
    select m.id as membership_id, jsonb_agg(coalesce(wk.days, 0) order by k.i) as weeks
      from m
      cross join generate_series(0, 11) as k(i)
      left join wk on wk.membership_id = m.id and wk.i = k.i
     group by m.id
  ),
  -- Actions since joining per community (the tenant-wide feed as null), most first.
  comm as (
    select a.membership_id, a.community_id, count(*) as actions
      from a
     where a.on_post
     group by a.membership_id, a.community_id
  ),
  comm_list as (
    select c.membership_id,
           jsonb_agg(jsonb_build_object('id', c.community_id, 'actions', c.actions)
                     order by c.actions desc, c.community_id nulls first) as list,
           (array_agg(c.community_id order by c.actions desc, c.community_id)
              filter (where c.community_id is not null))[1] as top_id
      from comm c
     group by c.membership_id
  ),
  -- Likes and comments since joining per post kind (a gallery is one kind here; the photo/carousel
  -- split is the content area's).
  pt as (
    select a.membership_id,
           case when p.media_kind = 'video' then 'video'
                when p.media_kind = 'gallery' then 'gallery'
                when p.link_preview_id is not null then 'link'
                else 'text' end as type,
           count(*) as interactions
      from a
      join public.feed_posts p on p.id = a.post_id and p.tenant_id = app.tenant_id()
     where a.on_post and a.action in ('like', 'comment')
     group by 1, 2
  ),
  pt_list as (
    select pt.membership_id,
           jsonb_agg(jsonb_build_object('type', pt.type, 'interactions', pt.interactions)
                     order by pt.interactions desc, pt.type) as list
      from pt
     group by pt.membership_id
  ),
  -- Community scopes: every active community and its base (null = every active member).
  cv as (
    select c.id, app.community_viewer_ids(c.id) as viewers
      from public.communities c
     where c.tenant_id = app.tenant_id()
       and c.status = 'active'
       and c.deleted_at is null
  ),
  cd as (
    select a.membership_id, a.community_id, a.day, count(*) filter (where a.strong) as strong
      from a
     where a.on_post and a.community_id is not null
     group by a.membership_id, a.community_id, a.day
  ),
  cg as (
    select cd.membership_id, cd.community_id,
           count(distinct cd.day) filter (where cd.day between p_day - 29 and p_day) as days_0,
           coalesce(sum(cd.strong) filter (where cd.day between p_day - 29 and p_day), 0) as strong_0,
           count(distinct cd.day) filter (where cd.day between p_day - 59 and p_day - 30) as days_30
      from cd
     group by cd.membership_id, cd.community_id
  ),
  cb as (
    select m.id as membership_id,
           jsonb_object_agg(
             cv.id::text,
             case when m.joined_day > p_day - 30 then 'new'
                  when coalesce(cg.days_0, 0) >= 12 and coalesce(cg.strong_0, 0) >= 3 then 'superfan'
                  when coalesce(cg.days_0, 0) >= 4 then 'engaged'
                  when coalesce(cg.days_0, 0) >= 1 then 'occasional'
                  when coalesce(cg.days_30, 0) >= 1 then 'at_risk'
                  else 'inactive' end) as bands
      from m
      join cv on cv.viewers is null or m.user_id = any (cv.viewers)
      left join cg on cg.membership_id = m.id and cg.community_id = cv.id
     group by m.id
  )
  select app.tenant_id(),
         m.id,
         m.user_id,
         p_day,
         now(),
         case when m.joined_day > p_day - 30 then 'new'
              when coalesce(g.days_0, 0) >= 12 and coalesce(g.strong_0, 0) >= 3 then 'superfan'
              when coalesce(g.days_0, 0) >= 4 then 'engaged'
              when coalesce(g.days_0, 0) >= 1 then 'occasional'
              when coalesce(g.days_30, 0) >= 1 then 'at_risk'
              else 'inactive' end,
         case when m.joined_day > p_day - 30 then null
              when m.joined_day > p_day - 60 then 'new'
              when coalesce(g.days_30, 0) >= 12 and coalesce(g.strong_30, 0) >= 3 then 'superfan'
              when coalesce(g.days_30, 0) >= 4 then 'engaged'
              when coalesce(g.days_30, 0) >= 1 then 'occasional'
              when coalesce(g.days_60, 0) >= 1 then 'at_risk'
              else 'inactive' end,
         case when m.joined_day > p_day - 60 then null
              when m.joined_day > p_day - 90 then 'new'
              when coalesce(g.days_60, 0) >= 12 and coalesce(g.strong_60, 0) >= 3 then 'superfan'
              when coalesce(g.days_60, 0) >= 4 then 'engaged'
              when coalesce(g.days_60, 0) >= 1 then 'occasional'
              when coalesce(g.days_90, 0) >= 1 then 'at_risk'
              else 'inactive' end,
         la.at,
         coalesce(g.days_0, 0)::int,
         coalesce(g.strong_0, 0)::int,
         cl.top_id,
         exists (
           select 1
             from public.push_subscriptions ps
            where ps.tenant_id = app.tenant_id()
              and ps.user_id = m.user_id
         ),
         coalesce(cb.bands, '{}'::jsonb),
         jsonb_build_object(
           'last30', jsonb_build_object(
             'activeDays', coalesce(g.days_0, 0)::int,
             'likes', coalesce(l.likes, 0)::int,
             'comments', coalesce(l.comments, 0)::int,
             'checkIns', coalesce(l.check_ins, 0)::int,
             'orders', coalesce(l.orders, 0)::int,
             'strongActions', coalesce(g.strong_0, 0)::int),
           'weeklyActiveDays', w.weeks,
           'communities', coalesce(cl.list, '[]'::jsonb),
           'postTypes', coalesce(ptl.list, '[]'::jsonb))
    from m
    left join g on g.membership_id = m.id
    left join last_at la on la.membership_id = m.id
    left join last30 l on l.membership_id = m.id
    left join weekly w on w.membership_id = m.id
    left join comm_list cl on cl.membership_id = m.id
    left join pt_list ptl on ptl.membership_id = m.id
    left join cb on cb.membership_id = m.id
$$;--> statement-breakpoint
revoke all on function app.dashboard_member_rows(date) from public, anon, authenticated, service_role;--> statement-breakpoint

create or replace function app.dashboard_area_members(p_day date)
returns jsonb
language sql stable security definer set search_path = '' as $$
  with b as (
    select t.timezone as tz,
           ((p_day - 29)::timestamp at time zone t.timezone) as from30,
           ((p_day + 1)::timestamp at time zone t.timezone) as until_at,
           date_trunc('month', p_day::timestamp)::date as month_d
      from public.tenants t
     where t.id = app.tenant_id()
  ),
  -- Quick 261203-l82 (D1): the cut set, evaluated ONCE per statement (a CTE Scan), never per membership row.
  cut as materialized (
    select coalesce(app.access_cut_user_ids(app.tenant_id()), '{}'::uuid[]) as ids
  ),
  -- The member rows the builder has just written, with each one's joining instant.
  r as (
    select s.membership_id, s.user_id, s.band, s.band_d30, s.has_push, s.last_active_at,
           s.active_days_30, s.community_bands, (ms.joined_at at time zone b.tz)::date as joined_day
      from public.dashboard_member_snapshots s
      join public.memberships ms on ms.id = s.membership_id and ms.tenant_id = app.tenant_id()
      cross join b
     where s.tenant_id = app.tenant_id()
  ),
  -- Every counted action the area needs: 24 weeks back, and the six cohort months.
  a as (
    select x.membership_id, x.day, x.action, x.community_id, x.on_post
      from b
      cross join lateral app.dashboard_member_actions(
        least(p_day - 167, (b.month_d - interval '6 months')::date), p_day) x
      join r on r.membership_id = x.membership_id
  ),
  joins as (
    select ms.joined_at, (ms.joined_at at time zone b.tz)::date as joined_day
      from public.memberships ms
      cross join b
      cross join cut cx
     where ms.tenant_id = app.tenant_id()
       and ms.role = 'member'
       and ms.status = 'active'
       and ms.blocked_at is null
       and ms.deleted_at is null
       and ms.joined_at < b.until_at
       -- D-498: a member whose subscription is not active is not an active member.
       and ms.user_id <> all (cx.ids)
  ),
  growth as (
    select jsonb_build_object(
             'joined', (select count(*) from joins j, b where j.joined_at >= b.from30),
             'weeklyJoined', (
               select jsonb_agg(coalesce(x.n, 0) order by k.i)
                 from generate_series(0, 11) as k(i)
                 left join (
                   select 11 - (p_day - j.joined_day) / 7 as i, count(*) as n
                     from joins j
                    where j.joined_day between p_day - 83 and p_day
                    group by 1
                 ) x on x.i = k.i)) as v
  ),
  engagement as (
    select jsonb_build_object(
             'counts', jsonb_build_object(
               'new', count(*) filter (where r.band = 'new'),
               'superfan', count(*) filter (where r.band = 'superfan'),
               'engaged', count(*) filter (where r.band = 'engaged'),
               'occasional', count(*) filter (where r.band = 'occasional'),
               'at_risk', count(*) filter (where r.band = 'at_risk'),
               'inactive', count(*) filter (where r.band = 'inactive')),
             'newActivated', count(*) filter (where r.band = 'new' and r.last_active_at is not null)) as v,
           count(*) filter (where r.band = 'at_risk' and r.has_push) as at_risk_with_push,
           count(*) filter (where r.active_days_30 > 0) as active_members_30
      from r
  ),
  previous as (
    select jsonb_build_object(
             'counts', jsonb_build_object(
               'new', count(*) filter (where r.band_d30 = 'new'),
               'superfan', count(*) filter (where r.band_d30 = 'superfan'),
               'engaged', count(*) filter (where r.band_d30 = 'engaged'),
               'occasional', count(*) filter (where r.band_d30 = 'occasional'),
               'at_risk', count(*) filter (where r.band_d30 = 'at_risk'),
               'inactive', count(*) filter (where r.band_d30 = 'inactive')),
             'newActivated', count(*) filter (
               where r.band_d30 = 'new'
                 and exists (select 1 from a where a.membership_id = r.membership_id
                                             and a.day <= p_day - 30))) as v
      from r
  ),
  -- The ladder, members new at either end left out (UI-D-487).
  ladder as (
    select r.band, r.band_d30,
           array_position(array['inactive', 'at_risk', 'occasional', 'engaged', 'superfan'], r.band) as now_rank,
           array_position(array['inactive', 'at_risk', 'occasional', 'engaged', 'superfan'], r.band_d30) as then_rank
      from r
     where r.band <> 'new' and r.band_d30 is not null and r.band_d30 <> 'new'
  ),
  movement as (
    select jsonb_build_object(
             'up', (select count(*) from ladder l where l.now_rank > l.then_rank),
             'down', (select count(*) from ladder l where l.now_rank < l.then_rank),
             'flows', coalesce((
               select jsonb_agg(jsonb_build_object('from', f.band_d30, 'to', f.band, 'members', f.n)
                                order by f.n desc, f.band_d30, f.band)
                 from (select l.band_d30, l.band, count(*) as n
                         from ladder l
                        where l.band <> l.band_d30
                        group by l.band_d30, l.band) f), '[]'::jsonb)) as v
  ),
  -- Cohorts: the last 6 complete joining months before D's month, each month after joining up to
  -- D's month; month 0 = 100, month k = the rounded percent with a counted action in that month.
  cohort as (
    select date_trunc('month', r.joined_day::timestamp)::date as month, r.membership_id
      from r
      cross join b
     where r.joined_day >= (b.month_d - interval '6 months')::date
       and r.joined_day < b.month_d
  ),
  active_month as (
    select distinct a.membership_id, date_trunc('month', a.day::timestamp)::date as month
      from a
  ),
  cohort_cell as (
    select c.month, k.k,
           case when k.k = 0 then 100
                else round(100.0 * count(distinct am.membership_id)
                                 / count(distinct c.membership_id))::int end as value
      from cohort c
      cross join b
      cross join lateral generate_series(
        0,
        ((extract(year from b.month_d) * 12 + extract(month from b.month_d))
          - (extract(year from c.month) * 12 + extract(month from c.month)))::int) as k(k)
      left join active_month am
        on am.membership_id = c.membership_id
       and am.month = (c.month + make_interval(months => k.k))::date
     group by c.month, k.k
  ),
  cohorts as (
    select coalesce(jsonb_agg(jsonb_build_object('month', to_char(x.month, 'YYYY-MM'), 'values', x.vals)
                              order by x.month), '[]'::jsonb) as v
      from (select cc.month, jsonb_agg(cc.value order by cc.k) as vals
              from cohort_cell cc
             group by cc.month) x
  ),
  -- Distinct members with a counted action per 7-day block: 23 = D-6..D, 0 = D-167..D-161.
  interacting as (
    select jsonb_build_object(
             'current', jsonb_agg(coalesce(x.n, 0) order by k.j) filter (where k.j >= 12),
             'previous', jsonb_agg(coalesce(x.n, 0) order by k.j) filter (where k.j < 12)) as v
      from generate_series(0, 23) as k(j)
      left join (
        select 23 - (p_day - a.day) / 7 as j, count(distinct a.membership_id) as n
          from a
         where a.day between p_day - 167 and p_day
         group by 1
      ) x on x.j = k.j
  ),
  -- Community scopes: every active community, its base (the members whose row holds its key).
  comms as (
    select c.id, c.position, c.last_activity_at
      from public.communities c
     where c.tenant_id = app.tenant_id()
       and c.status = 'active'
       and c.deleted_at is null
  ),
  community_engagement as (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', c.id,
             'bands', jsonb_build_object(
               'counts', jsonb_build_object(
                 'new', x.n_new, 'superfan', x.n_superfan, 'engaged', x.n_engaged,
                 'occasional', x.n_occasional, 'at_risk', x.n_at_risk, 'inactive', x.n_inactive),
               'newActivated', x.n_activated),
             'atRiskWithPush', x.n_push,
             'members', x.n_members,
             'activeWeek', y.active_week,
             'posts', z.posts,
             'interactions', y.interactions)
           order by c.position, c.last_activity_at desc, c.id), '[]'::jsonb) as v
      from comms c
      cross join lateral (
        select count(*) as n_members,
               count(*) filter (where s.band = 'new') as n_new,
               count(*) filter (where s.band = 'superfan') as n_superfan,
               count(*) filter (where s.band = 'engaged') as n_engaged,
               count(*) filter (where s.band = 'occasional') as n_occasional,
               count(*) filter (where s.band = 'at_risk') as n_at_risk,
               count(*) filter (where s.band = 'inactive') as n_inactive,
               count(*) filter (
                 where s.band = 'new'
                   and exists (select 1 from a
                                where a.membership_id = s.membership_id
                                  and a.on_post and a.community_id = c.id)) as n_activated,
               count(*) filter (where s.band = 'at_risk' and s.has_push) as n_push
          from (select r.membership_id, r.has_push, r.community_bands ->> c.id::text as band
                  from r) s
         where s.band is not null
      ) x
      cross join lateral (
        select count(distinct a.membership_id) filter (where a.day between p_day - 6 and p_day) as active_week,
               count(*) filter (where a.action in ('like', 'comment')
                                  and a.day between p_day - 29 and p_day) as interactions
          from a
         where a.on_post and a.community_id = c.id
      ) y
      cross join lateral (
        select count(*) as posts
          from public.feed_posts p
          cross join b
         where p.tenant_id = app.tenant_id()
           and p.community_id = c.id
           and p.deleted_at is null
           and p.created_at >= b.from30 and p.created_at < b.until_at
      ) z
  ),
  -- The panel's events: the active ones starting from the end of D, soonest first, at most six,
  -- then those of D-29..D, most recent first.
  panel_events as (
    select e.id, 0 as grp, row_number() over (order by e.starts_at, e.id) as rn
      from public.events e
      cross join b
     where e.tenant_id = app.tenant_id()
       and e.status = 'active'
       and e.deleted_at is null
       and e.starts_at >= b.until_at
    union all
    select e.id, 1, row_number() over (order by e.starts_at desc, e.id desc)
      from public.events e
      cross join b
     where e.tenant_id = app.tenant_id()
       and e.status = 'active'
       and e.deleted_at is null
       and e.starts_at >= b.from30 and e.starts_at < b.until_at
  ),
  rsvp as (
    select ea.event_id, r.band, r.has_push, r.last_active_at
      from public.event_attendances ea
      join r on r.user_id = ea.user_id
      cross join b
     where ea.tenant_id = app.tenant_id()
       and ea.status in ('going', 'checked_in')
       and ea.responded_at < b.until_at
  ),
  event_engagement as (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', pe.id,
             'bands', jsonb_build_object(
               'counts', jsonb_build_object(
                 'new', x.n_new, 'superfan', x.n_superfan, 'engaged', x.n_engaged,
                 'occasional', x.n_occasional, 'at_risk', x.n_at_risk, 'inactive', x.n_inactive),
               'newActivated', x.n_activated),
             'atRiskWithPush', x.n_push)
           order by pe.grp, pe.rn), '[]'::jsonb) as v
      from panel_events pe
      cross join lateral (
        select count(*) filter (where v.band = 'new') as n_new,
               count(*) filter (where v.band = 'superfan') as n_superfan,
               count(*) filter (where v.band = 'engaged') as n_engaged,
               count(*) filter (where v.band = 'occasional') as n_occasional,
               count(*) filter (where v.band = 'at_risk') as n_at_risk,
               count(*) filter (where v.band = 'inactive') as n_inactive,
               count(*) filter (where v.band = 'new' and v.last_active_at is not null) as n_activated,
               count(*) filter (where v.band = 'at_risk' and v.has_push) as n_push
          from rsvp v
         where v.event_id = pe.id
      ) x
     where pe.grp = 1 or pe.rn <= 6
  )
  select jsonb_build_object(
           'growth', (select v from growth),
           'engagement', (select v from engagement),
           'previousEngagement', (select v from previous),
           'movement', (select v from movement),
           'cohorts', (select v from cohorts),
           'atRiskWithPush', (select at_risk_with_push from engagement),
           'actions30', (select count(*) from a where a.day between p_day - 29 and p_day),
           'activeMembers30', (select active_members_30 from engagement),
           'weeklyInteracting', (select v from interacting),
           'communityEngagement', (select v from community_engagement),
           'eventEngagement', (select v from event_engagement))
$$;--> statement-breakpoint
revoke all on function app.dashboard_area_members(date) from public, anon, authenticated, service_role;--> statement-breakpoint

create or replace function app.dashboard_area_overview(p_day date)
returns jsonb
language sql stable security definer set search_path = '' as $$
  with b as (
    select t.timezone as tz,
           ((p_day - 29)::timestamp at time zone t.timezone) as from30,
           ((p_day + 1)::timestamp at time zone t.timezone) as until
      from public.tenants t
     where t.id = app.tenant_id()
  ),
  -- Quick 261203-l82 (D1): the cut set, evaluated ONCE per statement (a CTE Scan), never per membership row.
  cut as materialized (
    select coalesce(app.access_cut_user_ids(app.tenant_id()), '{}'::uuid[]) as ids
  ),
  mk as (
    select jsonb_build_object(
             -- D-498: `count` and `newMembers` are active members, so a member whose subscription is
             -- not active is out of both; `previous` is the baseline of the trend and stays as built.
             'count', count(m.id) filter (
               where m.status = 'active' and m.blocked_at is null and m.deleted_at is null
                 and m.joined_at < b.until and m.user_id <> all (cx.ids)),
             'newMembers', count(m.id) filter (
               where m.status = 'active' and m.blocked_at is null and m.deleted_at is null
                 and m.joined_at >= b.from30 and m.joined_at < b.until
                 and m.user_id <> all (cx.ids)),
             'previous', count(m.id) filter (
               where m.status <> 'invited' and m.deleted_at is null
                 and m.joined_at < b.from30
                 and (m.blocked_at is null or m.blocked_at >= b.from30))) as members
      from b
      cross join cut cx
      left join public.memberships m
        on m.tenant_id = app.tenant_id()
       and m.role = 'member'
     group by b.from30, b.until
  ),
  risk as (
    select count(s.membership_id) as members,
           count(s.membership_id) filter (where s.has_push) as with_push
      from b
      left join public.dashboard_member_snapshots s
        on s.tenant_id = app.tenant_id()
       and s.snapshot_day = p_day
       and s.band = 'at_risk'
       and s.last_active_at is not null
       and (s.last_active_at at time zone b.tz)::date between p_day - 36 and p_day - 30
  )
  select jsonb_build_object(
           'members', mk.members,
           'enteredAtRisk', jsonb_build_object(
             'members', risk.members,
             'withPush', risk.with_push))
    from mk, risk
$$;--> statement-breakpoint
revoke all on function app.dashboard_area_overview(date) from public, anon, authenticated, service_role;--> statement-breakpoint

create or replace function app.dashboard_area_content(p_day date)
returns jsonb
language sql stable security definer set search_path = '' as $$
  with b as (
    select t.timezone as tz,
           ((p_day - 29)::timestamp at time zone t.timezone) as from30_at,
           ((p_day - 59)::timestamp at time zone t.timezone) as prev30_at,
           ((p_day - 167)::timestamp at time zone t.timezone) as from168_at,
           ((p_day + 1)::timestamp at time zone t.timezone) as until_at
      from public.tenants t
     where t.id = app.tenant_id()
  ),
  -- Quick 261203-l82 (D1): the cut set, evaluated ONCE per statement (a CTE Scan), never per membership row.
  cut as materialized (
    select coalesce(app.access_cut_user_ids(app.tenant_id()), '{}'::uuid[]) as ids
  ),
  -- The counted set: active role members of this tenant (UI-D-484).
  m as (
    select ms.id, ms.user_id
      from public.memberships ms
      cross join cut cx
     where ms.tenant_id = app.tenant_id()
       and ms.role = 'member'
       and ms.status = 'active'
       and ms.blocked_at is null
       and ms.deleted_at is null
       -- D-498: a member whose subscription is not active is not an active member.
       and ms.user_id <> all (cx.ids)
  ),
  -- The member rows the builder has just written: today's band of each member.
  r as (
    select s.membership_id, s.band
      from public.dashboard_member_snapshots s
     where s.tenant_id = app.tenant_id()
  ),
  -- Live posts from D-167 (the 24 weekly blocks) to the end of D.
  p as (
    select fp.id, fp.community_id, fp.created_at, fp.media_kind, fp.link_preview_id,
           (fp.created_at at time zone b.tz) as local_at,
           (fp.created_at at time zone b.tz)::date as local_day,
           fp.created_at >= b.from30_at as in_window,
           (fp.created_at >= b.prev30_at and fp.created_at < b.from30_at) as in_prev
      from public.feed_posts fp
      cross join b
     where fp.tenant_id = app.tenant_id()
       and fp.deleted_at is null
       and fp.created_at >= b.from168_at
       and fp.created_at < b.until_at
  ),
  -- Member likes on those posts and member LIVE comments on them (root or reply), up to the end of D.
  pi as (
    select l.post_id as item_id, m.id as membership_id, l.created_at as at, true as is_like
      from public.feed_likes l
      join p on p.id = l.post_id
      join m on m.user_id = l.user_id
      cross join b
     where l.tenant_id = app.tenant_id()
       and l.created_at < b.until_at
    union all
    select c.post_id, m.id, c.created_at, false
      from public.feed_comments c
      join p on p.id = c.post_id
      join m on m.user_id = c.author_user_id
      cross join b
     where c.tenant_id = app.tenant_id()
       and c.deleted_at is null
       and c.created_at < b.until_at
  ),
  -- Live stories published in Window30.
  s as (
    select st.id, st.published_at as created_at
      from public.stories st
      cross join b
     where st.tenant_id = app.tenant_id()
       and st.deleted_at is null
       and st.published_at >= b.from30_at
       and st.published_at < b.until_at
  ),
  si as (
    select l.story_id as item_id, m.id as membership_id, l.created_at as at, true as is_like
      from public.feed_likes l
      join s on s.id = l.story_id
      join m on m.user_id = l.user_id
      cross join b
     where l.tenant_id = app.tenant_id()
       and l.created_at < b.until_at
    union all
    select c.story_id, m.id, c.created_at, false
      from public.feed_comments c
      join s on s.id = c.story_id
      join m on m.user_id = c.author_user_id
      cross join b
     where c.tenant_id = app.tenant_id()
       and c.deleted_at is null
       and c.created_at < b.until_at
  ),
  -- A story's unique member viewers (`story_views_uq`) up to the end of D, with today's band only.
  sv as (
    select v.story_id, count(*) as views,
           jsonb_build_object(
             'new', count(*) filter (where r.band = 'new'),
             'superfan', count(*) filter (where r.band = 'superfan'),
             'engaged', count(*) filter (where r.band = 'engaged'),
             'occasional', count(*) filter (where r.band = 'occasional'),
             'at_risk', count(*) filter (where r.band = 'at_risk'),
             'inactive', count(*) filter (where r.band = 'inactive')) as bands
      from public.story_views v
      join s on s.id = v.story_id
      join m on m.user_id = v.user_id
      left join r on r.membership_id = m.id
      cross join b
     where v.tenant_id = app.tenant_id()
       and v.viewed_at < b.until_at
     group by v.story_id
  ),
  -- The window's publications with their kind.
  w as (
    select p.id,
           case when p.media_kind = 'video' then 'video'
                when p.media_kind = 'gallery' then
                  case when (select count(*) from public.feed_post_media pm
                              where pm.tenant_id = app.tenant_id()
                                and pm.post_id = p.id
                                and pm.kind = 'image') >= 2
                       then 'carousel' else 'photo' end
                when p.link_preview_id is not null then 'link'
                else 'text' end as kind,
           p.community_id, p.created_at
      from p
     where p.in_window
    union all
    select s.id, 'story', null::uuid, s.created_at
      from s
  ),
  -- Every member interaction with a publication of the window.
  ii as (
    select pi.item_id, pi.membership_id, pi.at, pi.is_like
      from pi
      join p on p.id = pi.item_id
     where p.in_window
    union all
    select si.item_id, si.membership_id, si.at, si.is_like
      from si
  ),
  ic as (
    select ii.item_id,
           count(*) filter (where ii.is_like) as likes,
           count(*) filter (where not ii.is_like) as comments
      from ii
     group by ii.item_id
  ),
  -- Root member comments of the window's posts, with the first reply by current staff.
  roots as (
    select c.post_id, c.created_at,
           (select min(x.created_at)
              from public.feed_comments x
              join public.memberships st
                on st.tenant_id = app.tenant_id()
               and st.user_id = x.author_user_id
               and st.role in ('admin_tenant', 'support_tenant')
               and st.status = 'active'
               and st.blocked_at is null
               and st.deleted_at is null
             where x.tenant_id = app.tenant_id()
               and x.parent_id = c.id
               and x.deleted_at is null
               and x.created_at < b.until_at) as replied_at
      from public.feed_comments c
      join p on p.id = c.post_id and p.in_window
      join m on m.user_id = c.author_user_id
      cross join b
     where c.tenant_id = app.tenant_id()
       and c.deleted_at is null
       and c.parent_id is null
       and c.created_at < b.until_at
  ),
  meta as (
    select x.post_id,
           count(*) filter (where x.replied_at is not null) as answered,
           count(*) filter (where x.replied_at is null) as unanswered,
           floor(extract(epoch from (now() - min(x.created_at) filter (where x.replied_at is null)))
                 / 3600)::int as oldest_hours,
           round(percentile_cont(0.5) within group (
                   order by extract(epoch from (x.replied_at - x.created_at)) / 60)
                 filter (where x.replied_at is not null))::int as median_minutes
      from roots x
     group by x.post_id
  ),
  -- The 48-hour curve: cumulative interactions at 6 … 48 hours, bounded by the end of D.
  vel_points as (
    select w.id, h.h, count(ii.at) as n
      from w
      cross join b
      cross join generate_series(6, 48, 6) as h(h)
      left join ii
        on ii.item_id = w.id
       and ii.at < least(w.created_at + make_interval(hours => h.h), b.until_at)
     group by w.id, h.h
  ),
  vel as (
    select v.id, jsonb_agg(v.n order by v.h) as v
      from vel_points v
     group by v.id
  ),
  -- Associations (planning decision 3): each member once, from their first interaction t0.
  ft as (
    select ii.item_id, ii.membership_id, min(ii.at) as t0
      from ii
     group by ii.item_id, ii.membership_id
  ),
  acts as (
    select x.membership_id, x.at
      from app.dashboard_member_actions(p_day - 61, p_day) x
  ),
  recent as (
    select distinct ft.item_id, ft.membership_id
      from ft
      join acts a
        on a.membership_id = ft.membership_id
       and a.at < ft.t0
       and a.at > ft.t0 - interval '30 days'
  ),
  react as (
    select ft.item_id, count(*) as n
      from ft
      left join recent re on re.item_id = ft.item_id and re.membership_id = ft.membership_id
     where re.membership_id is null
     group by ft.item_id
  ),
  rsvp as (
    select ft.item_id, ea.event_id, count(distinct ft.membership_id) as members
      from ft
      join m on m.id = ft.membership_id
      cross join b
      join public.event_attendances ea
        on ea.tenant_id = app.tenant_id()
       and ea.user_id = m.user_id
       and ea.status in ('going', 'checked_in')
       and ea.responded_at >= ft.t0
       and ea.responded_at < least(ft.t0 + interval '7 days', b.until_at)
      join public.events e
        on e.id = ea.event_id
       and e.tenant_id = app.tenant_id()
       and e.deleted_at is null
     group by ft.item_id, ea.event_id
  ),
  rsvp_list as (
    select x.item_id,
           jsonb_agg(jsonb_build_object('eventId', x.event_id, 'members', x.members)
                     order by x.members desc, x.event_id) as v
      from rsvp x
     group by x.item_id
  ),
  ord as (
    select ft.item_id, count(*) as n, coalesce(sum(o.amount_cents), 0) as cents
      from ft
      join m on m.id = ft.membership_id
      cross join b
      join public.store_orders o
        on o.tenant_id = app.tenant_id()
       and o.user_id = m.user_id
       and o.status = 'paid'
       and o.paid_at >= ft.t0
       and o.paid_at < least(ft.t0 + interval '7 days', b.until_at)
     group by ft.item_id
  ),
  linked as (
    select distinct l.community_id, l.product_id
      from public.store_product_communities l
     where l.tenant_id = app.tenant_id()
  ),
  -- The vitrine: member paid orders of a linked product while the post was its community's newest.
  vit as (
    select w.id,
           (select count(*)
              from public.store_orders o
              join m on m.user_id = o.user_id
             where o.tenant_id = app.tenant_id()
               and o.status = 'paid'
               and o.paid_at >= w.created_at
               and o.paid_at < least(b.until_at, coalesce(
                     (select min(n.created_at)
                        from public.feed_posts n
                       where n.tenant_id = app.tenant_id()
                         and n.community_id = w.community_id
                         and n.deleted_at is null
                         and (n.created_at, n.id) > (w.created_at, w.id)),
                     'infinity'::timestamptz))
               and exists (select 1 from linked k
                            where k.community_id = w.community_id and k.product_id = o.product_id)) as n
      from w
      cross join b
     where w.kind <> 'story'
       and w.community_id is not null
       and exists (select 1 from linked k where k.community_id = w.community_id)
  ),
  items as (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', w.id,
             'kind', w.kind,
             'communityId', w.community_id,
             'createdAt', to_char(w.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
             'likes', coalesce(ic.likes, 0),
             'comments', coalesce(ic.comments, 0),
             'commentMeta', case when w.kind = 'story' then null else jsonb_build_object(
               'answered', coalesce(mt.answered, 0),
               'unanswered', coalesce(mt.unanswered, 0),
               'oldestUnansweredHours', mt.oldest_hours,
               'firstReplyMedianMinutes', mt.median_minutes) end,
             'views', case when w.kind = 'story' then coalesce(sv.views, 0) end,
             'reachByBand', case when w.kind = 'story' then coalesce(sv.bands,
               '{"new": 0, "superfan": 0, "engaged": 0, "occasional": 0, "at_risk": 0, "inactive": 0}'::jsonb) end,
             'velocity48h', vel.v,
             'reactivated', coalesce(rc.n, 0),
             'rsvps', coalesce(rl.v, '[]'::jsonb),
             'orders', jsonb_build_object('count', coalesce(od.n, 0), 'cents', coalesce(od.cents, 0)),
             'vitrine', vt.n)
           order by w.created_at desc, w.id desc), '[]'::jsonb) as v
      from w
      left join ic on ic.item_id = w.id
      left join meta mt on mt.post_id = w.id
      left join sv on sv.story_id = w.id
      left join vel on vel.id = w.id
      left join react rc on rc.item_id = w.id
      left join rsvp_list rl on rl.item_id = w.id
      left join ord od on od.item_id = w.id
      left join vit vt on vt.id = w.id
  ),
  -- Each post with its interactions (up to the end of D), for the heatmap and the communities.
  pp as (
    select p.id, p.community_id, p.local_at, p.local_day, p.in_window, coalesce(x.n, 0) as n
      from p
      left join (select pi.item_id, count(*) as n from pi group by pi.item_id) x on x.item_id = p.id
  ),
  -- Quick 261203-l82 (D3): each post at the same age: only once its first 48 hours are over by the end of D,
  -- with its member likes + live comments of those 48 hours (the trend).
  pp48 as (
    select p.id, p.local_day, count(pi.item_id) as n
      from p
      cross join b
      left join pi on pi.item_id = p.id and pi.at < p.created_at + interval '48 hours'
     where p.created_at + interval '48 hours' <= b.until_at
     group by p.id, p.local_day
  ),
  kpis as (
    select jsonb_build_object(
             'posts', jsonb_build_object(
               'current', (select count(*) from p where p.in_window),
               'previous', (select count(*) from p where p.in_prev)),
             'interactions', jsonb_build_object(
               'current', (select count(*) from pi join p on p.id = pi.item_id where p.in_window),
               'previous', (select count(*) from pi join p on p.id = pi.item_id cross join b
                             where p.in_prev and pi.at < b.from30_at)),
             'members', jsonb_build_object(
               'current', (select count(distinct pi.membership_id)
                             from pi join p on p.id = pi.item_id where p.in_window),
               'previous', (select count(distinct pi.membership_id)
                              from pi join p on p.id = pi.item_id cross join b
                             where p.in_prev and pi.at < b.from30_at))) as v
  ),
  interactors as (
    select jsonb_build_object(
             'new', count(*) filter (where r.band = 'new'),
             'superfan', count(*) filter (where r.band = 'superfan'),
             'engaged', count(*) filter (where r.band = 'engaged'),
             'occasional', count(*) filter (where r.band = 'occasional'),
             'at_risk', count(*) filter (where r.band = 'at_risk'),
             'inactive', count(*) filter (where r.band = 'inactive')) as v
      from (select distinct pi.membership_id
              from pi join p on p.id = pi.item_id
             where p.in_window) x
      left join r on r.membership_id = x.membership_id
  ),
  -- 24 blocks of 7 local days by publication day: 23 = D-6..D, 0 = D-167..D-161; each post is counted
  -- at the same age (its first 48 hours, D3).
  weekly as (
    select jsonb_build_object(
             'interactions', jsonb_agg(coalesce(y.n, 0) order by k.j) filter (where k.j >= 12),
             'posts', jsonb_agg(coalesce(y.posts, 0) order by k.j) filter (where k.j >= 12),
             'previousInteractions', jsonb_agg(coalesce(y.n, 0) order by k.j) filter (where k.j < 12),
             'previousPosts', jsonb_agg(coalesce(y.posts, 0) order by k.j) filter (where k.j < 12)) as v
      from generate_series(0, 23) as k(j)
      left join (
        select 23 - (p_day - pp48.local_day) / 7 as j, count(*) as posts, sum(pp48.n) as n
          from pp48
         group by 1
      ) y on y.j = k.j
  ),
  heat as (
    select jsonb_agg(jsonb_build_object(
             'weekday', (array['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])[d.d],
             'fromHour', sl.sl * 6,
             'toHour', sl.sl * 6 + 6,
             'posts', coalesce(x.posts, 0),
             'interactions', coalesce(x.n, 0))
           order by d.d, sl.sl) as v
      from generate_series(1, 7) as d(d)
      cross join generate_series(0, 3) as sl(sl)
      left join (
        select extract(isodow from pp.local_at)::int as d,
               extract(hour from pp.local_at)::int / 6 as sl,
               count(*) as posts, sum(pp.n) as n
          from pp
         where pp.in_window
         group by 1, 2
      ) x on x.d = d.d and x.sl = sl.sl
  ),
  by_community as (
    select coalesce(jsonb_agg(jsonb_build_object(
             'communityId', x.community_id, 'posts', x.posts, 'interactions', x.n)
           order by x.n desc, x.posts desc, x.community_id nulls first), '[]'::jsonb) as v
      from (select pp.community_id, count(*) as posts, sum(pp.n) as n
              from pp
             where pp.in_window
             group by pp.community_id) x
  )
  select jsonb_build_object(
           'items', (select v from items),
           'kpis', (select v from kpis),
           'interactorsByBand', (select v from interactors),
           'weeklyPerPost', (select v from weekly),
           'heatmap', (select v from heat),
           'byCommunity', (select v from by_community))
$$;--> statement-breakpoint
revoke all on function app.dashboard_area_content(date) from public, anon, authenticated, service_role;
