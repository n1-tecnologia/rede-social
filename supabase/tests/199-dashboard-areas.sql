begin;
-- 199-dashboard-areas.sql — the 08.7 owner area functions executed inside Postgres (08.7-06 onward;
-- events, finance and support join later plans). INSIGHT-10, INSIGHT-14, INSIGHT-18, INSIGHT-19;
-- D-455, D-458, D-462, UI-D-484, UI-D-488, UI-D-489 b; RESEARCH Pitfalls 1, 2, 4, 5, 8, 12.
--
-- CONTENT (08.7-06, `app.dashboard_area_content`, builder v4):
--   1. KINDS AND WHO COUNTS (tenant K, `America/Sao_Paulo`): a video post (`media_kind = 'video'`),
--      a gallery with one image (photo) and with two (carousel), a post with a link preview (link),
--      a plain post (text) and a story. Likes and live comments by role `member` only, up to the
--      end of D: the admin's like, a like made today, a removed comment and the staff replies count
--      nowhere (UI-D-484). The 48-hour curve, the thread meta (a ROOT member comment is answered by
--      a reply of current staff; a member's reply answers nothing; median of 30 and 60 minutes is
--      45), a story's views as unique MEMBER viewers with their today's band (the admin's view and
--      a view made today left out) and no thread meta (UI-D-489 b). Associations: two interactors
--      with no earlier action are reactivated, one acting the same morning is not; an RSVP and a
--      paid order within 7 days after the first touch count, one before it does not; the vitrine
--      counts a linked product's order while the post was its community's newest.
--   2. WINDOW EDGES (EP-27): a post at local 00:00 of D-29 is in, one at 23:59 of D-30 is not (it
--      is Prev30's), a deleted post and a post made today are not items.
--   3. SLOTS (EP-28, UI-D-488, tenant H): 05:59 → 0h–6h and 06:00 → 6h–12h of the same Wednesday;
--      23:59 and 23:30 of a Sunday (23:30 local = 02:30Z Monday) → Sunday 18h–24h; every other cell 0,
--      and the 28 cells add up to the posts (R-Pitfall 8).
--   4. EMPTY (EP-29, tenant Z): no publication → `items: []`, KPIs 0, 28 cells of 0, weekly posts 0.
--   5. TENANT PIN (R-Pitfall 1, tenant L): a shared identity member of K and L; L's post and like
--      never appear in K's payload, and L's own build counts them.
--   6. POSTURE (T-08.7-05, R-Pitfall 12): the function is SECURITY DEFINER with an empty search_path
--      and executable by no lane role; the builder writes payload version 4 with a `content` key;
--      the stored payload names no caption (PR-1) and no viewer (PR-5).
--
-- EVENTS (08.7-08, `app.dashboard_area_events`, builder v5), section 7, tenant E:
--   upcoming from local 00:00 today on (soonest first, cancelled and deleted left out), past of
--   Window30 (23:59 of D in), confirmed = going + checked_in, check-ins and walk-ins of every
--   attendee row, the totals of Window30 and Prev30, member presences by the band of the day BEFORE
--   the event (UI-D-489 c: e1 engaged then, occasional at D), walk-ins as presences, the staff walk-in
--   with no band, the tenant pin (a shared identity's walk-in in L), EP-34 on tenant Z, PR-1, posture.
--
-- FINANCE (08.7-09, `app.dashboard_area_finance`, builder v6), section 8, tenant F: two first
--   orders of one member at the SAME instant resolve primary by id (the lower id is primary, the
--   other secondary, and the ladder path runs from the first to the second); an order revoked after
--   payment is never revenue and counts in `revoked` only, and the member's later order becomes
--   their primary; an order at 23:59 of D counts and one at local 00:00 today does not (EP-37); the
--   tenant pin (a shared identity's order in L never counts in F, and L's own build counts it);
--   `has_index` for `store_orders_tenant_paid_idx` (R-Risk 1); PR-1 (no product name stored);
--   posture.
--
-- SUPPORT (08.7-11, `app.dashboard_area_support`, builder v7; per case since 12.4-10, builder v9),
--   section 9, tenant S: the queue at build time by the inbox rule over ACTIVE cases (a member message
--   past the team's read mark waits; one the team has read does not), with the oldest wait in whole
--   hours; the FIRST RESPONSE of each CASE (the minutes from the case's first member message to the
--   first staff message after it, bucketed by the week of that first message; a later member turn of
--   the same case is no second sample), a case answered by a SECOND staff member, a deleted staff reply
--   ignored, unanswered cases out of the medians, null medians for weeks with no answered case;
--   cases by creation week; the team (current staff only, a staff member whose only message is deleted
--   not listed); moderation of Window30 (`role_changed` and an older removal ignored) beside the live
--   comments of Window30; the tenant pin (a shared identity's thread in L), PR-1 / EP-43 (no message
--   text, no member id), EP-42 on tenant Z, posture. Sections 10 and 11 (12.4-10): `bySubject`, the
--   per-case queue and the per-case first response, with a two-tenant control.
--
-- TREND AT 48 HOURS (quick 261203-l82, D3), section 12, tenant W: `weeklyPerPost` counts only the posts
--   whose first 48 hours ended by the end of D, with their member likes + live comments of those 48
--   hours; the heatmap and `kpis.interactions` still count every window post and interaction.
--
-- Fixture ids use the `19900000-…` prefix and the tenants `pgtap-areas-k` / `-l` / `-h` / `-z` /
-- `-e` / `-f` / `-s`, used by no other file. Like its siblings, this file ROLLS BACK.
select plan(108);

-- ── helpers (rolled back with the file) ────────────────────────────────────────────────────────
-- D is the São Paulo yesterday; `at(k, t)` the São Paulo local instant `t` of D-k; `k_of(dow)` the
-- smallest k in 1..7 whose D-k has that ISO weekday (1 = Monday … 7 = Sunday).
create function pg_temp.d() returns date
language sql as $$ select (now() at time zone 'America/Sao_Paulo')::date - 1 $$;
create function pg_temp.at(p_k int, p_time time default '12:00') returns timestamptz
language sql as $$ select ((pg_temp.d() - p_k)::timestamp + p_time) at time zone 'America/Sao_Paulo' $$;
create function pg_temp.k_of(p_dow int) returns int
language sql as $$
  select min(k) from generate_series(1, 7) as g(k)
   where extract(isodow from pg_temp.d() - k)::int = p_dow
$$;
create function pg_temp.build(p_tenant uuid) returns boolean
language plpgsql as $$
declare
  v boolean;
begin
  perform tests.as_tenant(p_tenant, '00000000-0000-0000-0000-000000000000', 'support_tenant');
  v := app.dashboard_build_snapshot(pg_temp.d());
  reset role;
  return v;
end
$$;
create function pg_temp.content_of(p_tenant uuid) returns jsonb
language sql as $$
  select s.payload -> 'content' from public.dashboard_snapshots s
   where s.tenant_id = p_tenant and s.snapshot_day = pg_temp.d()
$$;
create function pg_temp.item(p_tenant uuid, p_id text) returns jsonb
language sql as $$
  select x from jsonb_array_elements(pg_temp.content_of(p_tenant) -> 'items') as x
   where x ->> 'id' = '19900000-0000-4000-8000-' || p_id
$$;
create function pg_temp.cell(p_tenant uuid, p_weekday text, p_from int) returns int
language sql as $$
  select (x ->> 'posts')::int from jsonb_array_elements(pg_temp.content_of(p_tenant) -> 'heatmap') as x
   where x ->> 'weekday' = p_weekday and (x ->> 'fromHour')::int = p_from
$$;
create function pg_temp.post(p_tenant uuid, p_author uuid, p_id text, p_at timestamptz,
                             p_media text default 'none', p_community uuid default null,
                             p_link uuid default null) returns void
language sql as $$
  insert into public.feed_posts (id, tenant_id, community_id, caption, media_kind, link_preview_id,
                                 author_user_id, created_at)
  values (('19900000-0000-4000-8000-' || p_id)::uuid, p_tenant, p_community, 'Legenda secreta 199.',
          p_media, p_link, p_author, p_at)
$$;

-- ── fixture (as the migration role) ────────────────────────────────────────────────────────────
select tests.tenant('pgtap-areas-k', 'Áreas K', '19900000-0000-4000-8000-000000000001');
select tests.tenant('pgtap-areas-l', 'Áreas L', '19900000-0000-4000-8000-000000000011');
select tests.tenant('pgtap-areas-h', 'Áreas H', '19900000-0000-4000-8000-000000000031');
select tests.tenant('pgtap-areas-z', 'Áreas Z', '19900000-0000-4000-8000-000000000021');
update public.tenants set timezone = 'America/Sao_Paulo'
 where id in ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000011',
              '19900000-0000-4000-8000-000000000031', '19900000-0000-4000-8000-000000000021');
select tests.auth_user('admin@areas-k.local', '19900000-0000-4000-8000-000000000002');
select tests.auth_user('support@areas-k.local', '19900000-0000-4000-8000-000000000003');
select tests.auth_user('m1@areas-k.local', '19900000-0000-4000-8000-000000000004');
select tests.auth_user('m2@areas-k.local', '19900000-0000-4000-8000-000000000005');
select tests.auth_user('m3@areas-k.local', '19900000-0000-4000-8000-000000000006');
select tests.auth_user('m4@areas-k.local', '19900000-0000-4000-8000-000000000007');
select tests.auth_user('admin@areas-l.local', '19900000-0000-4000-8000-000000000012');
select tests.auth_user('admin@areas-h.local', '19900000-0000-4000-8000-000000000032');
select tests.auth_user('admin@areas-z.local', '19900000-0000-4000-8000-000000000022');
select tests.member('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000002', 'admin_tenant');
select tests.member('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000003', 'support_tenant');
select tests.member('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000004');
select tests.member('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000005');
select tests.member('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000006');
select tests.member('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000007');
select tests.member('19900000-0000-4000-8000-000000000011', '19900000-0000-4000-8000-000000000012', 'admin_tenant');
-- m3 is a shared identity: a member of K and of L (08.1).
select tests.member('19900000-0000-4000-8000-000000000011', '19900000-0000-4000-8000-000000000006');
select tests.member('19900000-0000-4000-8000-000000000031', '19900000-0000-4000-8000-000000000032', 'admin_tenant');
select tests.member('19900000-0000-4000-8000-000000000021', '19900000-0000-4000-8000-000000000022', 'admin_tenant');
update public.memberships set joined_at = pg_temp.at(100, '10:00')
 where tenant_id in ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000011',
                     '19900000-0000-4000-8000-000000000031', '19900000-0000-4000-8000-000000000021');

-- K's media: a video, three images, a story image; a resolved link preview.
insert into public.media_assets (id, tenant_id, owner_user_id, kind, purpose, status, mime, bytes,
                                 width, height, duration_seconds) values
  ('19900000-0000-4000-8000-0000000000a1', '19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000002', 'video', 'post', 'ready', 'video/mp4', 1024, 1080, 1920, 42),
  ('19900000-0000-4000-8000-0000000000a2', '19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000002', 'image', 'post', 'ready', 'image/jpeg', 1024, 1080, 1350, null),
  ('19900000-0000-4000-8000-0000000000a3', '19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000002', 'image', 'post', 'ready', 'image/jpeg', 1024, 1080, 1080, null),
  ('19900000-0000-4000-8000-0000000000a4', '19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000002', 'image', 'post', 'ready', 'image/jpeg', 1024, 1080, 1080, null),
  ('19900000-0000-4000-8000-0000000000a5', '19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000002', 'image', 'story', 'ready', 'image/jpeg', 1024, 1080, 1920, null);
insert into public.feed_link_previews (id, tenant_id, url_hash, url, status) values
  ('19900000-0000-4000-8000-0000000000b1', '19900000-0000-4000-8000-000000000001', 'pgtap-199', 'https://exemplo.com/199', 'resolved');
insert into public.communities (id, tenant_id, created_by_user_id, name, slug, position) values
  ('19900000-0000-4000-8000-0000000000c9', '19900000-0000-4000-8000-000000000001',
   '19900000-0000-4000-8000-000000000002', 'VIP 199', 'vip-199', 1);

-- K's posts (the admin's): e1 video D-3 10:00, e2 photo, e3 carousel, e4 link, e5 text D-2 noon (the
-- thread), e6 text 00:00 of D-29 (in), e7 text 23:59 of D-30 (out, Prev30), e9 deleted, ea made
-- today; d1 and d2 in the exclusive community at D-10 and D-5.
select pg_temp.post('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000002', '0000000000e1', pg_temp.at(3, '10:00'), 'video');
select pg_temp.post('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000002', '0000000000e2', pg_temp.at(4, '09:00'), 'gallery');
select pg_temp.post('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000002', '0000000000e3', pg_temp.at(5, '09:00'), 'gallery');
select pg_temp.post('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000002', '0000000000e4', pg_temp.at(6, '09:00'), 'none', null, '19900000-0000-4000-8000-0000000000b1');
select pg_temp.post('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000002', '0000000000e5', pg_temp.at(2, '12:00'));
select pg_temp.post('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000002', '0000000000e6', pg_temp.at(29, '00:00'));
select pg_temp.post('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000002', '0000000000e7', pg_temp.at(30, '23:59'));
select pg_temp.post('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000002', '0000000000e9', pg_temp.at(3, '12:00'));
update public.feed_posts set deleted_at = now() where id = '19900000-0000-4000-8000-0000000000e9';
select pg_temp.post('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000002', '0000000000ea', pg_temp.at(-1, '00:30'));
select pg_temp.post('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000002', '0000000000d1', pg_temp.at(10), 'none', '19900000-0000-4000-8000-0000000000c9');
select pg_temp.post('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000002', '0000000000d2', pg_temp.at(5), 'none', '19900000-0000-4000-8000-0000000000c9');
insert into public.feed_post_media (tenant_id, post_id, post_media_kind, media_asset_id, kind, position) values
  ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-0000000000e1', 'video', '19900000-0000-4000-8000-0000000000a1', 'video', 0),
  ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-0000000000e2', 'gallery', '19900000-0000-4000-8000-0000000000a2', 'image', 0),
  ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-0000000000e3', 'gallery', '19900000-0000-4000-8000-0000000000a3', 'image', 0),
  ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-0000000000e3', 'gallery', '19900000-0000-4000-8000-0000000000a4', 'image', 1);
-- A story at D-2 20:00.
insert into public.stories (id, tenant_id, author_user_id, media_asset_id, media_kind, published_at, expires_at) values
  ('19900000-0000-4000-8000-0000000000f1', '19900000-0000-4000-8000-000000000001',
   '19900000-0000-4000-8000-000000000002', '19900000-0000-4000-8000-0000000000a5', 'image',
   pg_temp.at(2, '20:00'), pg_temp.at(1, '20:00'));

-- Likes on the video (e1, D-3 10:00): m1 +1h, m2 +7h30, m3 +50h; the admin's (staff) and m4's made
-- today count nowhere.
insert into public.feed_likes (tenant_id, user_id, post_id, created_at) values
  ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000004', '19900000-0000-4000-8000-0000000000e1', pg_temp.at(3, '11:00')),
  ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000005', '19900000-0000-4000-8000-0000000000e1', pg_temp.at(3, '17:30')),
  ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000006', '19900000-0000-4000-8000-0000000000e1', pg_temp.at(1, '12:00')),
  ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000002', '19900000-0000-4000-8000-0000000000e1', pg_temp.at(3, '10:30')),
  ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000007', '19900000-0000-4000-8000-0000000000e1', pg_temp.at(-1, '01:00'));
-- The thread on e5 (D-2 noon): c1 (m1, 13:00) answered by support at 13:30; c2 (m2, 14:00) answered
-- by the admin at 15:00; c3 (m3, D-1 09:00) unanswered, with a reply by m1 (a member's reply answers
-- nothing); c4 (m4) removed by the admin.
insert into public.feed_comments (id, tenant_id, post_id, author_user_id, body, depth, parent_id, parent_depth, parent_target_kind, created_at, deleted_at, deleted_by_user_id) values
  ('19900000-0000-4000-8000-000000000c01', '19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-0000000000e5', '19900000-0000-4000-8000-000000000004', 'Comentário um.', 0, null, null, null, pg_temp.at(2, '13:00'), null, null),
  ('19900000-0000-4000-8000-000000000c02', '19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-0000000000e5', '19900000-0000-4000-8000-000000000005', 'Comentário dois.', 0, null, null, null, pg_temp.at(2, '14:00'), null, null),
  ('19900000-0000-4000-8000-000000000c03', '19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-0000000000e5', '19900000-0000-4000-8000-000000000006', 'Comentário três.', 0, null, null, null, pg_temp.at(1, '09:00'), null, null),
  ('19900000-0000-4000-8000-000000000c04', '19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-0000000000e5', '19900000-0000-4000-8000-000000000007', 'Comentário quatro.', 0, null, null, null, pg_temp.at(1, '08:00'), pg_temp.at(1, '08:30'), '19900000-0000-4000-8000-000000000002');
insert into public.feed_comments (tenant_id, post_id, author_user_id, body, depth, parent_id, parent_depth, parent_target_kind, created_at) values
  ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-0000000000e5', '19900000-0000-4000-8000-000000000003', 'Resposta da equipe.', 1, '19900000-0000-4000-8000-000000000c01', 0, 'post', pg_temp.at(2, '13:30')),
  ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-0000000000e5', '19900000-0000-4000-8000-000000000002', 'Resposta do admin.', 1, '19900000-0000-4000-8000-000000000c02', 0, 'post', pg_temp.at(2, '15:00')),
  ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-0000000000e5', '19900000-0000-4000-8000-000000000004', 'Resposta de membro.', 1, '19900000-0000-4000-8000-000000000c03', 0, 'post', pg_temp.at(1, '10:00'));
-- The story: m1 and m2 view it (D-2 21:00), the admin views it, m4 views it today; m3 likes it, m2
-- comments on it.
insert into public.story_views (tenant_id, user_id, story_id, viewed_at) values
  ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000004', '19900000-0000-4000-8000-0000000000f1', pg_temp.at(2, '21:00')),
  ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000005', '19900000-0000-4000-8000-0000000000f1', pg_temp.at(2, '21:00')),
  ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000002', '19900000-0000-4000-8000-0000000000f1', pg_temp.at(2, '21:00')),
  ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000007', '19900000-0000-4000-8000-0000000000f1', pg_temp.at(-1, '01:00'));
insert into public.feed_likes (tenant_id, user_id, story_id, created_at) values
  ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000006', '19900000-0000-4000-8000-0000000000f1', pg_temp.at(2, '22:00'));
insert into public.feed_comments (tenant_id, story_id, author_user_id, body, created_at) values
  ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-0000000000f1', '19900000-0000-4000-8000-000000000005', 'Resposta ao story.', pg_temp.at(2, '22:30'));
-- Associations on the video: m2's RSVP "vou" on D-2 (within 7 days after D-3 17:30) and m1's paid
-- order on D-2 (after D-3 11:00). On the thread post e5 both came BEFORE m1's and m2's first touch.
insert into public.events (id, tenant_id, created_by_user_id, title, format, venue_name, address, starts_at, ends_at, category, capacity)
values ('19900000-0000-4000-8000-0000000000ee', '19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000002',
        'Encontro', 'in_person', 'Sede', 'Rua A, 1', now() + interval '1 day', now() + interval '1 day 2 hours', null, 10);
insert into public.event_secrets (event_id, tenant_id, event_format, checkin_code)
values ('19900000-0000-4000-8000-0000000000ee', '19900000-0000-4000-8000-000000000001', 'in_person', 'AR9K');
insert into public.event_attendances (tenant_id, event_id, user_id, status, responded_at) values
  ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-0000000000ee', '19900000-0000-4000-8000-000000000005', 'going', pg_temp.at(2, '12:00'));
insert into public.store_products (id, tenant_id, created_by_user_id, name, price_cents) values
  ('19900000-0000-4000-8000-0000000000aa', '19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000002', 'Produto 199', 4321),
  ('19900000-0000-4000-8000-0000000000ab', '19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000002', 'VIP 199', 9900);
insert into public.store_product_communities (tenant_id, product_id, community_id) values
  ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-0000000000ab', '19900000-0000-4000-8000-0000000000c9');
insert into public.store_orders (tenant_id, user_id, product_id, status, amount_cents, currency, created_at, paid_at) values
  ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000004', '19900000-0000-4000-8000-0000000000aa', 'paid', 4321, 'BRL', pg_temp.at(2, '12:00'), pg_temp.at(2, '12:00')),
  -- m4 buys the VIP at D-8: while d1 (D-10) was the community's newest post (d2 is D-5).
  ('19900000-0000-4000-8000-000000000001', '19900000-0000-4000-8000-000000000007', '19900000-0000-4000-8000-0000000000ab', 'paid', 9900, 'BRL', pg_temp.at(8, '12:00'), pg_temp.at(8, '12:00'));

-- L: its own post at D-3, liked by the shared identity m3 in L.
select pg_temp.post('19900000-0000-4000-8000-000000000011', '19900000-0000-4000-8000-000000000012', '0000000000e8', pg_temp.at(3, '12:00'));
insert into public.feed_likes (tenant_id, user_id, post_id, created_at) values
  ('19900000-0000-4000-8000-000000000011', '19900000-0000-4000-8000-000000000006', '19900000-0000-4000-8000-0000000000e8', pg_temp.at(3, '13:00'));

-- H: 05:59 and 06:00 of the same Wednesday; 23:59 and 23:30 of a Sunday.
select pg_temp.post('19900000-0000-4000-8000-000000000031', '19900000-0000-4000-8000-000000000032', '0000000001a1', pg_temp.at(pg_temp.k_of(3), '05:59'));
select pg_temp.post('19900000-0000-4000-8000-000000000031', '19900000-0000-4000-8000-000000000032', '0000000001a2', pg_temp.at(pg_temp.k_of(3), '06:00'));
select pg_temp.post('19900000-0000-4000-8000-000000000031', '19900000-0000-4000-8000-000000000032', '0000000001a3', pg_temp.at(pg_temp.k_of(7), '23:59'));
select pg_temp.post('19900000-0000-4000-8000-000000000031', '19900000-0000-4000-8000-000000000032', '0000000001a4', pg_temp.at(pg_temp.k_of(7), '23:30'));

-- E (08.7-08, the events area): the admin, e1..e4 (e4 joined at D-25), e2 also a member of L (a
-- shared identity). Every event is written to start in 15 minutes (the attendance guard judges
-- now()), its attendee rows are inserted with explicit instants, then it is moved to its instants.
select tests.tenant('pgtap-areas-e', 'Áreas E', '19900000-0000-4000-8000-000000000041');
update public.tenants set timezone = 'America/Sao_Paulo' where id = '19900000-0000-4000-8000-000000000041';
select tests.auth_user('admin@areas-e.local', '19900000-0000-4000-8000-000000000042');
select tests.auth_user('e1@areas-e.local', '19900000-0000-4000-8000-000000000043');
select tests.auth_user('e2@areas-e.local', '19900000-0000-4000-8000-000000000044');
select tests.auth_user('e3@areas-e.local', '19900000-0000-4000-8000-000000000045');
select tests.auth_user('e4@areas-e.local', '19900000-0000-4000-8000-000000000046');
select tests.member('19900000-0000-4000-8000-000000000041', '19900000-0000-4000-8000-000000000042', 'admin_tenant');
select tests.member('19900000-0000-4000-8000-000000000041', '19900000-0000-4000-8000-000000000043');
select tests.member('19900000-0000-4000-8000-000000000041', '19900000-0000-4000-8000-000000000044');
select tests.member('19900000-0000-4000-8000-000000000041', '19900000-0000-4000-8000-000000000045');
select tests.member('19900000-0000-4000-8000-000000000041', '19900000-0000-4000-8000-000000000046');
select tests.member('19900000-0000-4000-8000-000000000011', '19900000-0000-4000-8000-000000000044');
update public.memberships set joined_at = pg_temp.at(100, '10:00')
 where tenant_id = '19900000-0000-4000-8000-000000000041'
    or (tenant_id = '19900000-0000-4000-8000-000000000011' and user_id = '19900000-0000-4000-8000-000000000044');
update public.memberships set joined_at = pg_temp.at(25, '10:00')
 where tenant_id = '19900000-0000-4000-8000-000000000041' and user_id = '19900000-0000-4000-8000-000000000046';
-- e1 likes four posts on D-34..D-31: active then, not in D-29..D.
select pg_temp.post('19900000-0000-4000-8000-000000000041', '19900000-0000-4000-8000-000000000042', '0000000002a' || g, pg_temp.at(45, '09:00'))
  from generate_series(1, 4) as g;
insert into public.feed_likes (tenant_id, user_id, post_id, created_at)
select '19900000-0000-4000-8000-000000000041', '19900000-0000-4000-8000-000000000043',
       ('19900000-0000-4000-8000-0000000002a' || g)::uuid, pg_temp.at(30 + g, '12:00')
  from generate_series(1, 4) as g;
create function pg_temp.event(p_tenant uuid, p_id text, p_capacity int) returns void
language sql as $$
  insert into public.events (id, tenant_id, created_by_user_id, title, format, venue_name, address,
                             starts_at, ends_at, category, capacity)
  values (('19900000-0000-4000-8000-' || p_id)::uuid, p_tenant,
          (select m.user_id from public.memberships m where m.tenant_id = p_tenant and m.role = 'admin_tenant'),
          'Encontro 199 secreto', 'in_person', 'Sede', 'Rua A, 1',
          now() + interval '15 minutes', now() + interval '2 hours', null, p_capacity)
$$;
create function pg_temp.attend(p_tenant uuid, p_event text, p_user uuid, p_status text,
                               p_responded timestamptz, p_checked timestamptz) returns void
language sql as $$
  insert into public.event_attendances (tenant_id, event_id, user_id, status, responded_at,
                                        checked_in_at, checkin_via)
  values (p_tenant, ('19900000-0000-4000-8000-' || p_event)::uuid, p_user, p_status, p_responded,
          p_checked, case when p_checked is not null then 'code' end)
$$;
create function pg_temp.place(p_event text, p_at timestamptz) returns void
language sql as $$
  update public.events set starts_at = p_at, ends_at = p_at + interval '2 hours'
   where id = ('19900000-0000-4000-8000-' || p_event)::uuid
$$;
-- EV1 (D-20 noon, capacity 5): e1 checked in (answered D-35), e2 walked in, e3 said "vou" and did
-- not come, e4 checked in, and the admin walked in.
select pg_temp.event('19900000-0000-4000-8000-000000000041', '0000000002e1', 5);
select pg_temp.attend('19900000-0000-4000-8000-000000000041', '0000000002e1', '19900000-0000-4000-8000-000000000043', 'checked_in', pg_temp.at(35), pg_temp.at(20, '12:10'));
select pg_temp.attend('19900000-0000-4000-8000-000000000041', '0000000002e1', '19900000-0000-4000-8000-000000000044', 'walk_in', null, pg_temp.at(20, '12:10'));
select pg_temp.attend('19900000-0000-4000-8000-000000000041', '0000000002e1', '19900000-0000-4000-8000-000000000045', 'going', pg_temp.at(22), null);
select pg_temp.attend('19900000-0000-4000-8000-000000000041', '0000000002e1', '19900000-0000-4000-8000-000000000046', 'checked_in', pg_temp.at(22), pg_temp.at(20, '12:10'));
select pg_temp.attend('19900000-0000-4000-8000-000000000041', '0000000002e1', '19900000-0000-4000-8000-000000000042', 'walk_in', null, pg_temp.at(20, '12:10'));
select pg_temp.place('0000000002e1', pg_temp.at(20, '12:00'));
-- EV2 (D-40, Prev30): e3 checked in. EV3 (in two days): e3 said "vou". EV4 cancelled, EV5 deleted.
-- EV6 at local 00:00 today (upcoming) and EV7 at 23:59 of D (past): EP-32.
select pg_temp.event('19900000-0000-4000-8000-000000000041', '0000000002e2', null);
select pg_temp.attend('19900000-0000-4000-8000-000000000041', '0000000002e2', '19900000-0000-4000-8000-000000000045', 'checked_in', pg_temp.at(42), pg_temp.at(40, '12:10'));
select pg_temp.place('0000000002e2', pg_temp.at(40, '12:00'));
select pg_temp.event('19900000-0000-4000-8000-000000000041', '0000000002e3', 5);
select pg_temp.attend('19900000-0000-4000-8000-000000000041', '0000000002e3', '19900000-0000-4000-8000-000000000045', 'going', pg_temp.at(1), null);
select pg_temp.place('0000000002e3', now() + interval '2 days');
select pg_temp.event('19900000-0000-4000-8000-000000000041', '0000000002e4', null);
select pg_temp.place('0000000002e4', pg_temp.at(10, '12:00'));
update public.events set status = 'cancelled', cancelled_at = now() where id = '19900000-0000-4000-8000-0000000002e4';
select pg_temp.event('19900000-0000-4000-8000-000000000041', '0000000002e5', null);
select pg_temp.place('0000000002e5', pg_temp.at(12, '12:00'));
update public.events set deleted_at = now() where id = '19900000-0000-4000-8000-0000000002e5';
select pg_temp.event('19900000-0000-4000-8000-000000000041', '0000000002e6', null);
select pg_temp.place('0000000002e6', pg_temp.at(-1, '00:00'));
select pg_temp.event('19900000-0000-4000-8000-000000000041', '0000000002e7', null);
select pg_temp.place('0000000002e7', pg_temp.at(0, '23:59'));
-- L: e2 walks in to L's own event at D-30 (Prev30 for L; inside E's X-29..X of EV1 if it leaked).
select pg_temp.event('19900000-0000-4000-8000-000000000011', '0000000002e9', null);
select pg_temp.attend('19900000-0000-4000-8000-000000000011', '0000000002e9', '19900000-0000-4000-8000-000000000044', 'walk_in', null, pg_temp.at(30, '12:10'));
select pg_temp.place('0000000002e9', pg_temp.at(30, '12:00'));
create function pg_temp.events_of(p_tenant uuid) returns jsonb
language sql as $$
  select s.payload -> 'events' from public.dashboard_snapshots s
   where s.tenant_id = p_tenant and s.snapshot_day = pg_temp.d()
$$;
create function pg_temp.event_ids(p_tenant uuid, p_group text) returns text
language sql as $$
  select coalesce(string_agg(right(x ->> 'id', 12), ',' order by ord), '')
    from jsonb_array_elements(pg_temp.events_of(p_tenant) -> p_group) with ordinality as t(x, ord)
$$;

-- ── 1. kinds and who counts ────────────────────────────────────────────────────────────────────
select is(pg_temp.build('19900000-0000-4000-8000-000000000001'), true, 'tenant K builds its yesterday');
select is(
  (select string_agg((pg_temp.item('19900000-0000-4000-8000-000000000001', id)) ->> 'kind', ',' order by id)
     from unnest(array['0000000000e1', '0000000000e2', '0000000000e3', '0000000000e4', '0000000000e5', '0000000000f1']) as id),
  'video,photo,carousel,link,text,story',
  'INSIGHT-10: media_kind video → video; one image → photo; two → carousel; a link preview → link; none → text; a story row → story');
select is((pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000e1') ->> 'likes')::int, 3,
  'UI-D-484: the video''s member likes count (3); the admin''s like and one made today count nowhere');
select is(pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000e1') -> 'velocity48h',
  '[1, 2, 2, 2, 2, 2, 2, 2]'::jsonb,
  'velocity48h: cumulative member likes + comments at 6 … 48 hours (the +50h like is past the curve)');
select is((pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000e5') ->> 'comments')::int, 4,
  'UI-D-484: live member comments count, a member''s reply included; staff replies and the removed one count nowhere');
select is(
  (pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000e5') -> 'commentMeta') - 'oldestUnansweredHours'::text,
  '{"answered": 2, "unanswered": 1, "firstReplyMedianMinutes": 45}'::jsonb,
  'commentMeta: a root member comment is answered by a current staff reply (a member''s reply answers nothing); median of 30 and 60 minutes is 45');
select is(
  (pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000e5') -> 'commentMeta' ->> 'oldestUnansweredHours')::int,
  floor(extract(epoch from (now() - pg_temp.at(1, '09:00'))) / 3600)::int,
  'EP-31: oldestUnansweredHours is the floor of the hours the oldest unanswered comment has waited at build time');
select is((pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000e1') -> 'commentMeta' ->> 'unanswered')::int, 0,
  'a post with no comment has a zero thread meta');
select is(pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000e1') -> 'commentMeta' -> 'oldestUnansweredHours',
  'null'::jsonb, 'nothing waits → oldestUnansweredHours is null');
select is((pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000f1') ->> 'views')::int, 2,
  'D-458 / PR-5: a story''s views are its unique MEMBER viewers up to the end of D (the admin''s and today''s left out)');
select is(pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000f1') -> 'reachByBand',
  '{"new": 0, "superfan": 0, "engaged": 0, "occasional": 2, "at_risk": 0, "inactive": 0}'::jsonb,
  'a story''s viewers by today''s band, raw in the snapshot (the API floors it)');
select is(
  (pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000f1') ->> 'likes')::int
    || '/' || (pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000f1') ->> 'comments')::int,
  '1/1', 'a story''s member likes and replies');
select is(pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000f1') -> 'commentMeta',
  'null'::jsonb, 'UI-D-489 b: a story carries no thread meta (story replies are flat)');
select is(pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000e1') -> 'views',
  'null'::jsonb, 'D-455: a post stores no view number at all');
select is((pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000e1') ->> 'reactivated')::int, 2,
  'planning decision 3: m1 and m2 had no action in the 30 days before their first touch (reactivated); m3 acted that morning');
select is(pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000e1') -> 'rsvps',
  '[{"eventId": "19900000-0000-4000-8000-0000000000ee", "members": 1}]'::jsonb,
  'an RSVP "vou" within 7 days after the first touch is associated with the publication');
select is(pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000e1') -> 'orders',
  '{"count": 1, "cents": 4321}'::jsonb,
  'a paid order within 7 days after the first touch is associated (count and cents)');
select is(
  (pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000e5') -> 'rsvps')
    || jsonb_build_array(pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000e5') -> 'orders'),
  '[{"count": 0, "cents": 0}]'::jsonb,
  'an RSVP and an order made BEFORE the first touch are not associated (EP-46: an empty association is 0, not floored)');
select is(
  (pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000d1') ->> 'vitrine')::int
    || '/' || (pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000d2') ->> 'vitrine')::int,
  '1/0', 'the vitrine counts a linked product''s order while the post was its exclusive community''s newest');
select is(pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000e5') -> 'vitrine',
  'null'::jsonb, 'a post outside an exclusive community has no vitrine');
select is(
  (select jsonb_agg(x ->> 'id' order by ord)
     from jsonb_array_elements(pg_temp.content_of('19900000-0000-4000-8000-000000000001') -> 'items')
          with ordinality as t(x, ord)),
  (select jsonb_agg(x ->> 'id' order by (x ->> 'createdAt') desc, x ->> 'id' desc)
     from jsonb_array_elements(pg_temp.content_of('19900000-0000-4000-8000-000000000001') -> 'items') as x),
  'EP-30: items are stored createdAt desc, id desc');

-- ── 2. window edges (EP-27) ────────────────────────────────────────────────────────────────────
select ok(pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000e6') is not null,
  'EP-27: a post at local 00:00 of D-29 is in the window');
select ok(pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000e7') is null,
  'EP-27: a post at local 23:59 of D-30 is not');
select ok(pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000e9') is null
          and pg_temp.item('19900000-0000-4000-8000-000000000001', '0000000000ea') is null,
  'R-Pitfall 5: a deleted post and a post made today are not items');
select is(pg_temp.content_of('19900000-0000-4000-8000-000000000001') -> 'kpis' -> 'posts',
  '{"current": 8, "previous": 1}'::jsonb,
  'kpis.posts: the 8 live posts of Window30; the 23:59 D-30 one is Prev30''s');
select is(pg_temp.content_of('19900000-0000-4000-8000-000000000001') -> 'kpis' -> 'interactions' ->> 'current',
  '7', 'kpis.interactions: member likes + live comments on the window''s posts (3 + 4)');
select is(pg_temp.content_of('19900000-0000-4000-8000-000000000001') -> 'kpis' -> 'members' ->> 'current',
  '3', 'kpis.members: the distinct members behind them (m1, m2, m3)');
select is(pg_temp.content_of('19900000-0000-4000-8000-000000000001') -> 'interactorsByBand',
  '{"new": 0, "superfan": 0, "engaged": 0, "occasional": 3, "at_risk": 0, "inactive": 0}'::jsonb,
  'interactorsByBand: today''s band of the posts'' interactors (not floored, UI-D-486)');
select is(
  (select sum((x ->> 'posts')::int)::int from jsonb_array_elements(pg_temp.content_of('19900000-0000-4000-8000-000000000001') -> 'heatmap') as x),
  8, 'UI-D-488: the 28 cells add up to the window''s posts');
select is(
  (select sum(v::int)::int from jsonb_array_elements_text(pg_temp.content_of('19900000-0000-4000-8000-000000000001') -> 'weeklyPerPost' -> 'posts') as v),
  9, 'weeklyPerPost.posts: the 12 blocks ending D hold every live post of D-83..D whose first 48 hours ended by the end of D (all 8 and e7 qualify: the youngest, e5 at D-2 noon, closes at D noon; not the deleted one, not today''s)');
select is(
  (pg_temp.content_of('19900000-0000-4000-8000-000000000001') -> 'byCommunity' -> 0),
  '{"communityId": null, "posts": 6, "interactions": 7}'::jsonb,
  'byCommunity: the tenant-wide feed as communityId null, most interactions first');

-- ── 3. slots (EP-28, tenant H) ─────────────────────────────────────────────────────────────────
select is(pg_temp.build('19900000-0000-4000-8000-000000000031'), true, 'tenant H builds its yesterday');
select is(pg_temp.cell('19900000-0000-4000-8000-000000000031', 'wed', 0), 1,
  'EP-28: a post at local 05:59 lands in 0h–6h');
select is(pg_temp.cell('19900000-0000-4000-8000-000000000031', 'wed', 6), 1,
  'EP-28: a post at local 06:00 lands in 6h–12h');
select is(
  (select to_char(pg_temp.at(pg_temp.k_of(7), '23:30') at time zone 'UTC', 'ID HH24:MI')),
  '1 02:30', 'the Sunday 23:30 local instant is 02:30Z on a Monday');
select is(pg_temp.cell('19900000-0000-4000-8000-000000000031', 'sun', 18), 2,
  'EP-28: 23:59 and 23:30 (02:30Z Monday) of a Sunday land in Sunday 18h–24h, on their local weekday');
select is(pg_temp.cell('19900000-0000-4000-8000-000000000031', 'mon', 0), 0,
  'EP-28: nothing lands in Monday 0h–6h');
select is(
  (select count(*)::int from jsonb_array_elements(pg_temp.content_of('19900000-0000-4000-8000-000000000031') -> 'heatmap') as x
    where (x ->> 'posts')::int > 0),
  3, 'every other cell is 0: each post lands in exactly one cell (R-Pitfall 8)');

-- ── 4. empty (EP-29, tenant Z) ─────────────────────────────────────────────────────────────────
select is(pg_temp.build('19900000-0000-4000-8000-000000000021'), true, 'tenant Z builds its yesterday');
select is(pg_temp.content_of('19900000-0000-4000-8000-000000000021') -> 'items', '[]'::jsonb,
  'EP-29: a tenant with no publication answers items []');
select is(
  pg_temp.content_of('19900000-0000-4000-8000-000000000021') -> 'kpis',
  '{"posts": {"current": 0, "previous": 0}, "interactions": {"current": 0, "previous": 0}, "members": {"current": 0, "previous": 0}}'::jsonb,
  'EP-29: every KPI is 0');
select is(
  (select count(*)::int || '/' || sum((x ->> 'posts')::int + (x ->> 'interactions')::int)::int
     from jsonb_array_elements(pg_temp.content_of('19900000-0000-4000-8000-000000000021') -> 'heatmap') as x),
  '28/0', 'EP-29: 28 heatmap cells, every one 0');
select is(pg_temp.content_of('19900000-0000-4000-8000-000000000021') -> 'weeklyPerPost' -> 'posts',
  '[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]'::jsonb,
  'EP-29: weeklyPerPost.posts all 0 (the web leaves per-post points undefined, never 0)');

-- ── 5. tenant pin (R-Pitfall 1) ────────────────────────────────────────────────────────────────
select ok(pg_temp.content_of('19900000-0000-4000-8000-000000000001')::text not like '%0000000000e8%',
  'R-Pitfall 1: L''s post never appears in K''s payload');
select is(pg_temp.build('19900000-0000-4000-8000-000000000011'), true, 'tenant L builds its yesterday');
select is((pg_temp.item('19900000-0000-4000-8000-000000000011', '0000000000e8') ->> 'likes')::int, 1,
  'L''s own build counts the shared identity''s like in L');

-- ── 6. posture ─────────────────────────────────────────────────────────────────────────────────
select ok(
  pg_temp.content_of('19900000-0000-4000-8000-000000000001')::text not like '%Legenda secreta%'
  and pg_temp.content_of('19900000-0000-4000-8000-000000000001')::text not like '%19900000-0000-4000-8000-000000000004%',
  'PR-1 / PR-5: the stored content names no caption and no member (no viewer, no interactor)');
select is(
  (select payload_version || '/' || (payload ? 'content')::text || '/' || (payload ? 'events')::text
          || '/' || (payload ? 'finance')::text || '/' || (payload ? 'support')::text
     from public.dashboard_snapshots
    where tenant_id = '19900000-0000-4000-8000-000000000001' and snapshot_day = pg_temp.d()),
  '9/true/true/true/true', 'builder v9 writes payload version 9 with a content, an events, a finance and a support key');
select ok(
  (select p.prosecdef and 'search_path=""' = any(p.proconfig)
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app' and p.proname = 'dashboard_area_content')
  and (select bool_and(not has_function_privilege(r, 'app.dashboard_area_content(date)', 'execute'))
         from unnest(array['anon', 'authenticated', 'service_role']) as r),
  'T-08.7-05: app.dashboard_area_content is SECURITY DEFINER with an empty search_path, executable by no lane role');

-- ── 7. events (08.7-08, tenant E) ──────────────────────────────────────────────────────────────
select is(pg_temp.build('19900000-0000-4000-8000-000000000041'), true, 'tenant E builds its yesterday');
select is(pg_temp.event_ids('19900000-0000-4000-8000-000000000041', 'upcoming'), '0000000002e6,0000000002e3',
  'EP-32 / R-Pitfall 5: upcoming are the active events from local 00:00 today on, soonest first (the cancelled and the deleted left out)');
select is(pg_temp.event_ids('19900000-0000-4000-8000-000000000041', 'past'), '0000000002e7,0000000002e1',
  'EP-32 / EP-35: past are the window''s active events, most recent first (23:59 of D is in; the Prev30 one is not listed)');
select is(
  (select x - 'id' - 'startsAt' - 'endsAt' from jsonb_array_elements(pg_temp.events_of('19900000-0000-4000-8000-000000000041') -> 'past') as x
    where x ->> 'id' = '19900000-0000-4000-8000-0000000002e1'),
  '{"format": "in_person", "capacity": 5, "confirmed": 3, "checkIns": 2, "walkIns": 2, "durationMinutes": 120}'::jsonb,
  'EP-33: confirmed is going + checked_in (a walk-in never), checkIns and walkIns every attendee row, the duration in whole minutes');
select is(
  (select (x ->> 'confirmed')::int || '/' || (x ->> 'capacity') from jsonb_array_elements(pg_temp.events_of('19900000-0000-4000-8000-000000000041') -> 'upcoming') as x
    where x ->> 'id' = '19900000-0000-4000-8000-0000000002e3'),
  '1/5', 'an upcoming event''s RSVPs "vou" at build time, beside its capacity');
select is(pg_temp.events_of('19900000-0000-4000-8000-000000000041') -> 'attendanceTotals',
  '{"current": {"confirmed": 3, "present": 4, "walkIns": 2}, "previous": {"confirmed": 1, "present": 1, "walkIns": 0}}'::jsonb,
  'planning decision 3: confirmed, presences (check-ins + walk-ins) and walk-ins of Window30 and Prev30');
select is(pg_temp.events_of('19900000-0000-4000-8000-000000000041') -> 'attendanceByBand',
  '{"new": 1, "superfan": 0, "engaged": 1, "occasional": 0, "at_risk": 0, "inactive": 1}'::jsonb,
  'UI-D-489 c: each member presence under the band of the day before the event: e1 engaged then, the walk-in e2 inactive, e4 new; the admin''s walk-in has no band');
select is(
  (select s.band from public.dashboard_member_snapshots s
    where s.tenant_id = '19900000-0000-4000-8000-000000000041' and s.user_id = '19900000-0000-4000-8000-000000000043'),
  'occasional', 'planning decision 1: e1 counted as engaged on the day before is only occasional at D (today''s band is not used)');
select ok(pg_temp.events_of('19900000-0000-4000-8000-000000000041')::text not like '%0000000002e9%',
  'R-Pitfall 1: L''s event never appears in E''s payload, and e2''s walk-in in L never makes e2 active in E');
select is(pg_temp.events_of('19900000-0000-4000-8000-000000000011') -> 'attendanceTotals' -> 'previous' ->> 'present',
  '1', 'L''s own build counts the shared identity''s walk-in in L');
select is(pg_temp.events_of('19900000-0000-4000-8000-000000000021'),
  '{"upcoming": [], "past": [], "attendanceTotals": {"current": {"confirmed": 0, "present": 0, "walkIns": 0}, "previous": {"confirmed": 0, "present": 0, "walkIns": 0}}, "attendanceByBand": {"new": 0, "superfan": 0, "engaged": 0, "occasional": 0, "at_risk": 0, "inactive": 0}}'::jsonb,
  'EP-34: a tenant with no event answers upcoming [], past [], zero totals and every band 0');
select ok(pg_temp.events_of('19900000-0000-4000-8000-000000000041')::text not like '%secreto%',
  'PR-1: the stored events name no title');
select ok(
  (select p.prosecdef and 'search_path=""' = any(p.proconfig)
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app' and p.proname = 'dashboard_area_events')
  and (select bool_and(not has_function_privilege(r, 'app.dashboard_area_events(date)', 'execute'))
         from unnest(array['anon', 'authenticated', 'service_role']) as r),
  'T-08.7-01: app.dashboard_area_events is SECURITY DEFINER with an empty search_path, executable by no lane role');

-- ── 8. finance (08.7-09, tenant F) ─────────────────────────────────────────────────────────────
-- F: the admin and f1..f3 (joined D-100); f3 is also a member of L (a shared identity). Products fa
-- (1000) and fb (3000) created at D-100. f1 pays fb (…3b1) and fa (…3b2) at the SAME instant of D-5;
-- f2 pays fa at D-3, revoked at D-1, then fb at D-2; f3 pays fa at 23:59 of D and fb at 00:00 today.
-- In L, f3 pays L's own product at D-4.
select tests.tenant('pgtap-areas-f', 'Áreas F', '19900000-0000-4000-8000-000000000051');
update public.tenants set timezone = 'America/Sao_Paulo' where id = '19900000-0000-4000-8000-000000000051';
select tests.auth_user('admin@areas-f.local', '19900000-0000-4000-8000-000000000052');
select tests.auth_user('f1@areas-f.local', '19900000-0000-4000-8000-000000000053');
select tests.auth_user('f2@areas-f.local', '19900000-0000-4000-8000-000000000054');
select tests.auth_user('f3@areas-f.local', '19900000-0000-4000-8000-000000000055');
select tests.member('19900000-0000-4000-8000-000000000051', '19900000-0000-4000-8000-000000000052', 'admin_tenant');
select tests.member('19900000-0000-4000-8000-000000000051', '19900000-0000-4000-8000-000000000053');
select tests.member('19900000-0000-4000-8000-000000000051', '19900000-0000-4000-8000-000000000054');
select tests.member('19900000-0000-4000-8000-000000000051', '19900000-0000-4000-8000-000000000055');
select tests.member('19900000-0000-4000-8000-000000000011', '19900000-0000-4000-8000-000000000055');
update public.memberships set joined_at = pg_temp.at(100, '10:00')
 where tenant_id = '19900000-0000-4000-8000-000000000051'
    or (tenant_id = '19900000-0000-4000-8000-000000000011' and user_id = '19900000-0000-4000-8000-000000000055');
insert into public.store_products (id, tenant_id, created_by_user_id, name, price_cents, created_at) values
  ('19900000-0000-4000-8000-0000000003a1', '19900000-0000-4000-8000-000000000051', '19900000-0000-4000-8000-000000000052', 'Produto secreto 199 A', 1000, pg_temp.at(100)),
  ('19900000-0000-4000-8000-0000000003a2', '19900000-0000-4000-8000-000000000051', '19900000-0000-4000-8000-000000000052', 'Produto secreto 199 B', 3000, pg_temp.at(100)),
  ('19900000-0000-4000-8000-0000000003a9', '19900000-0000-4000-8000-000000000011', '19900000-0000-4000-8000-000000000012', 'Produto secreto 199 L', 500, pg_temp.at(100));
insert into public.store_orders (id, tenant_id, user_id, product_id, status, amount_cents, currency, created_at, paid_at, revoked_at) values
  ('19900000-0000-4000-8000-0000000003b1', '19900000-0000-4000-8000-000000000051', '19900000-0000-4000-8000-000000000053', '19900000-0000-4000-8000-0000000003a2', 'paid', 3000, 'BRL', pg_temp.at(5), pg_temp.at(5), null),
  ('19900000-0000-4000-8000-0000000003b2', '19900000-0000-4000-8000-000000000051', '19900000-0000-4000-8000-000000000053', '19900000-0000-4000-8000-0000000003a1', 'paid', 1000, 'BRL', pg_temp.at(5), pg_temp.at(5), null),
  ('19900000-0000-4000-8000-0000000003b3', '19900000-0000-4000-8000-000000000051', '19900000-0000-4000-8000-000000000054', '19900000-0000-4000-8000-0000000003a1', 'revoked', 1000, 'BRL', pg_temp.at(3), pg_temp.at(3), pg_temp.at(1)),
  ('19900000-0000-4000-8000-0000000003b4', '19900000-0000-4000-8000-000000000051', '19900000-0000-4000-8000-000000000054', '19900000-0000-4000-8000-0000000003a2', 'paid', 3000, 'BRL', pg_temp.at(2), pg_temp.at(2), null),
  ('19900000-0000-4000-8000-0000000003b5', '19900000-0000-4000-8000-000000000051', '19900000-0000-4000-8000-000000000055', '19900000-0000-4000-8000-0000000003a1', 'paid', 1000, 'BRL', pg_temp.at(0, '23:59'), pg_temp.at(0, '23:59'), null),
  ('19900000-0000-4000-8000-0000000003b6', '19900000-0000-4000-8000-000000000051', '19900000-0000-4000-8000-000000000055', '19900000-0000-4000-8000-0000000003a2', 'paid', 3000, 'BRL', pg_temp.at(-1, '00:00'), pg_temp.at(-1, '00:00'), null),
  ('19900000-0000-4000-8000-0000000003b9', '19900000-0000-4000-8000-000000000011', '19900000-0000-4000-8000-000000000055', '19900000-0000-4000-8000-0000000003a9', 'paid', 500, 'BRL', pg_temp.at(4), pg_temp.at(4), null);
create function pg_temp.finance_of(p_tenant uuid) returns jsonb
language sql as $$
  select s.payload -> 'finance' from public.dashboard_snapshots s
   where s.tenant_id = p_tenant and s.snapshot_day = pg_temp.d()
$$;
create function pg_temp.product_of(p_tenant uuid, p_id text) returns jsonb
language sql as $$
  select x from jsonb_array_elements(pg_temp.finance_of(p_tenant) -> 'byProduct') as x
   where x ->> 'productId' = '19900000-0000-4000-8000-' || p_id
$$;

select is(pg_temp.build('19900000-0000-4000-8000-000000000051'), true, 'tenant F builds its yesterday');
select is(pg_temp.finance_of('19900000-0000-4000-8000-000000000051') -> 'primary' -> 'current',
  '{"orders": 3, "cents": 7000}'::jsonb,
  'INSIGHT-12: primary are f1''s lower id (fb, of the same-instant pair), f2''s fb (its revoked fa never counts) and f3''s fa');
select is(pg_temp.finance_of('19900000-0000-4000-8000-000000000051') -> 'secondary' -> 'current',
  '{"orders": 1, "cents": 1000}'::jsonb,
  'EP-37: the other order of the same-instant pair (the higher id) is secondary');
select is(pg_temp.finance_of('19900000-0000-4000-8000-000000000051') -> 'totals' -> 'current',
  '{"orders": 4, "cents": 8000, "buyers": 3}'::jsonb,
  'EP-37: 23:59 of D counts, local 00:00 today does not, and a revoked order is never revenue');
select is(pg_temp.finance_of('19900000-0000-4000-8000-000000000051') -> 'revoked' -> 'current',
  '{"orders": 1, "cents": 1000, "buyers": 1}'::jsonb,
  'the order revoked after payment counts in revoked only (raw here; the API floors it)');
select is(
  (select (x -> 'current') - 'cents' from pg_temp.product_of('19900000-0000-4000-8000-000000000051', '0000000003a2') as x),
  '{"orders": 2, "buyers": 2, "entry": 2, "addon": 0}'::jsonb,
  'byProduct: fb sold twice, both entries (primary orders)');
select is(
  (select (x -> 'current') - 'cents' from pg_temp.product_of('19900000-0000-4000-8000-000000000051', '0000000003a1') as x),
  '{"orders": 2, "buyers": 2, "entry": 1, "addon": 1}'::jsonb,
  'byProduct: fa an entry for f3 and an add-on for f1 (f2''s revoked fa left out)');
select is(pg_temp.finance_of('19900000-0000-4000-8000-000000000051') -> 'ladder',
  '[{"entryProductId": "19900000-0000-4000-8000-0000000003a2", "nextProductId": "19900000-0000-4000-8000-0000000003a1", "people": 1, "averageDays": 0.0}]'::jsonb,
  'the ladder by product runs from the primary of the tie to the other, 0 days apart');
select ok(pg_temp.finance_of('19900000-0000-4000-8000-000000000051')::text not like '%0000000003a9%'
  and pg_temp.finance_of('19900000-0000-4000-8000-000000000051')::text not like '%0000000003b9%',
  'R-Pitfall 1: the shared identity''s order in L never appears in F''s payload');
delete from public.dashboard_snapshots where tenant_id = '19900000-0000-4000-8000-000000000011';
select is(
  (pg_temp.build('19900000-0000-4000-8000-000000000011')::text || '/' ||
   (pg_temp.finance_of('19900000-0000-4000-8000-000000000011') -> 'totals' -> 'current')::text),
  'true/{"cents": 500, "buyers": 1, "orders": 1}',
  'L''s own build counts the shared identity''s order in L');
select has_index('public', 'store_orders', 'store_orders_tenant_paid_idx', array['tenant_id', 'paid_at'],
  'R-Risk 1: store_orders_tenant_paid_idx (tenant_id, paid_at) exists for the window scans');
select ok(pg_temp.finance_of('19900000-0000-4000-8000-000000000051')::text not like '%secreto%',
  'PR-1: the stored finance names no product');
select ok(
  (select p.prosecdef and 'search_path=""' = any(p.proconfig)
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app' and p.proname = 'dashboard_area_finance')
  and (select bool_and(not has_function_privilege(r, 'app.dashboard_area_finance(date)', 'execute'))
         from unnest(array['anon', 'authenticated', 'service_role']) as r),
  'T-08.7-18: app.dashboard_area_finance is SECURITY DEFINER with an empty search_path, executable by no lane role');

-- ── 9. support (08.7-11, tenant S) ─────────────────────────────────────────────────────────────
-- S: the admin (…062), staff s2 (…063, support) and s3 (…068, support), members s1, s2m, s3m, s4m
-- (…064..…067); s1 is also a member of L (a shared identity) with a support thread there.
--   c1 (s1, created D-2): member 10:00, admin 10:30 (the case's FIRST RESPONSE, 30 min); member 11:00
--      and 11:05, staff s2 12:00 (later turns of the same case: no further sample, 12.4-10).
--   c2 (s2m, created D-3): member 09:00, s3's reply 09:10 DELETED, admin 09:50 (50 min: the deleted
--      reply is ignored, and s3, whose only message is deleted, is not in the team).
--   c3 (s3m, created D-10): member D-20 10:00, admin 10:15 (15 min, week 5); member 5 hours ago
--      (today: past the read mark, so it WAITS).
--   c4 (s4m, created D-1): member D-1 08:00 unanswered, but READ by the team: not waiting, and an
--      unanswered case enters no median.
-- Week 7 (D-6..D) first responses of 30 (c1) and 50 (c2) → 40; week 5 → 15; every other week null.
-- Moderation in S: a removal at D-3, a block and an unblock at D-4, a role change at D-5 (ignored),
-- a removal at D-40 (outside); comments: two live at D-2, one deleted at D-2, one live at D-40.
select tests.tenant('pgtap-areas-s', 'Áreas S', '19900000-0000-4000-8000-000000000061');
update public.tenants set timezone = 'America/Sao_Paulo' where id = '19900000-0000-4000-8000-000000000061';
select tests.auth_user('admin@areas-s.local', '19900000-0000-4000-8000-000000000062');
select tests.auth_user('s2@areas-s.local', '19900000-0000-4000-8000-000000000063');
select tests.auth_user('s1@areas-s.local', '19900000-0000-4000-8000-000000000064');
select tests.auth_user('s2m@areas-s.local', '19900000-0000-4000-8000-000000000065');
select tests.auth_user('s3m@areas-s.local', '19900000-0000-4000-8000-000000000066');
select tests.auth_user('s4m@areas-s.local', '19900000-0000-4000-8000-000000000067');
select tests.auth_user('s3@areas-s.local', '19900000-0000-4000-8000-000000000068');
select tests.member('19900000-0000-4000-8000-000000000061', '19900000-0000-4000-8000-000000000062', 'admin_tenant');
select tests.member('19900000-0000-4000-8000-000000000061', '19900000-0000-4000-8000-000000000063', 'support_tenant');
select tests.member('19900000-0000-4000-8000-000000000061', '19900000-0000-4000-8000-000000000068', 'support_tenant');
select tests.member('19900000-0000-4000-8000-000000000061', '19900000-0000-4000-8000-000000000064');
select tests.member('19900000-0000-4000-8000-000000000061', '19900000-0000-4000-8000-000000000065');
select tests.member('19900000-0000-4000-8000-000000000061', '19900000-0000-4000-8000-000000000066');
select tests.member('19900000-0000-4000-8000-000000000061', '19900000-0000-4000-8000-000000000067');
select tests.member('19900000-0000-4000-8000-000000000011', '19900000-0000-4000-8000-000000000064');
update public.memberships set joined_at = pg_temp.at(100, '10:00')
 where tenant_id = '19900000-0000-4000-8000-000000000061'
    or (tenant_id = '19900000-0000-4000-8000-000000000011' and user_id = '19900000-0000-4000-8000-000000000064');
insert into public.chat_conversations (id, tenant_id, kind, created_by_user_id, created_at) values
  ('19900000-0000-4000-8000-0000000004c1', '19900000-0000-4000-8000-000000000061', 'support', '19900000-0000-4000-8000-000000000064', pg_temp.at(2, '09:00')),
  ('19900000-0000-4000-8000-0000000004c2', '19900000-0000-4000-8000-000000000061', 'support', '19900000-0000-4000-8000-000000000065', pg_temp.at(3, '08:00')),
  ('19900000-0000-4000-8000-0000000004c3', '19900000-0000-4000-8000-000000000061', 'support', '19900000-0000-4000-8000-000000000066', pg_temp.at(10, '08:00')),
  ('19900000-0000-4000-8000-0000000004c4', '19900000-0000-4000-8000-000000000061', 'support', '19900000-0000-4000-8000-000000000067', pg_temp.at(1, '07:00')),
  ('19900000-0000-4000-8000-0000000004c9', '19900000-0000-4000-8000-000000000011', 'support', '19900000-0000-4000-8000-000000000064', pg_temp.at(2, '09:00'));
create function pg_temp.say(p_conv text, p_tenant uuid, p_author uuid, p_side text, p_at timestamptz,
                            p_deleted timestamptz default null) returns void
language sql as $$
  insert into public.chat_messages (tenant_id, conversation_id, author_user_id, author_side, body,
                                    created_at, deleted_at)
  values (p_tenant, ('19900000-0000-4000-8000-' || p_conv)::uuid, p_author, p_side,
          'Mensagem secreta 199.', p_at, p_deleted)
$$;
select pg_temp.say('0000000004c1', '19900000-0000-4000-8000-000000000061', '19900000-0000-4000-8000-000000000064', 'member', pg_temp.at(2, '10:00'));
select pg_temp.say('0000000004c1', '19900000-0000-4000-8000-000000000061', '19900000-0000-4000-8000-000000000062', 'staff', pg_temp.at(2, '10:30'));
select pg_temp.say('0000000004c1', '19900000-0000-4000-8000-000000000061', '19900000-0000-4000-8000-000000000064', 'member', pg_temp.at(2, '11:00'));
select pg_temp.say('0000000004c1', '19900000-0000-4000-8000-000000000061', '19900000-0000-4000-8000-000000000064', 'member', pg_temp.at(2, '11:05'));
select pg_temp.say('0000000004c1', '19900000-0000-4000-8000-000000000061', '19900000-0000-4000-8000-000000000063', 'staff', pg_temp.at(2, '12:00'));
select pg_temp.say('0000000004c2', '19900000-0000-4000-8000-000000000061', '19900000-0000-4000-8000-000000000065', 'member', pg_temp.at(3, '09:00'));
select pg_temp.say('0000000004c2', '19900000-0000-4000-8000-000000000061', '19900000-0000-4000-8000-000000000068', 'staff', pg_temp.at(3, '09:10'), pg_temp.at(3, '09:20'));
select pg_temp.say('0000000004c2', '19900000-0000-4000-8000-000000000061', '19900000-0000-4000-8000-000000000062', 'staff', pg_temp.at(3, '09:50'));
select pg_temp.say('0000000004c3', '19900000-0000-4000-8000-000000000061', '19900000-0000-4000-8000-000000000066', 'member', pg_temp.at(20, '10:00'));
select pg_temp.say('0000000004c3', '19900000-0000-4000-8000-000000000061', '19900000-0000-4000-8000-000000000062', 'staff', pg_temp.at(20, '10:15'));
select pg_temp.say('0000000004c3', '19900000-0000-4000-8000-000000000061', '19900000-0000-4000-8000-000000000066', 'member', now() - interval '5 hours 10 minutes');
select pg_temp.say('0000000004c4', '19900000-0000-4000-8000-000000000061', '19900000-0000-4000-8000-000000000067', 'member', pg_temp.at(1, '08:00'));
update public.chat_conversations set staff_last_read_seq = last_seq where id = '19900000-0000-4000-8000-0000000004c4';
select pg_temp.say('0000000004c9', '19900000-0000-4000-8000-000000000011', '19900000-0000-4000-8000-000000000064', 'member', pg_temp.at(2, '10:00'));
select pg_temp.say('0000000004c9', '19900000-0000-4000-8000-000000000011', '19900000-0000-4000-8000-000000000012', 'staff', pg_temp.at(2, '10:20'));
insert into public.feed_posts (id, tenant_id, caption, author_user_id, created_at) values
  ('19900000-0000-4000-8000-0000000004e1', '19900000-0000-4000-8000-000000000061', 'Post S.', '19900000-0000-4000-8000-000000000062', pg_temp.at(50));
insert into public.feed_comments (tenant_id, post_id, author_user_id, body, created_at, deleted_at, deleted_by_user_id) values
  ('19900000-0000-4000-8000-000000000061', '19900000-0000-4000-8000-0000000004e1', '19900000-0000-4000-8000-000000000064', 'Comentário S1.', pg_temp.at(2, '13:00'), null, null),
  ('19900000-0000-4000-8000-000000000061', '19900000-0000-4000-8000-0000000004e1', '19900000-0000-4000-8000-000000000065', 'Comentário S2.', pg_temp.at(2, '14:00'), null, null),
  ('19900000-0000-4000-8000-000000000061', '19900000-0000-4000-8000-0000000004e1', '19900000-0000-4000-8000-000000000066', 'Comentário S3.', pg_temp.at(2, '15:00'), pg_temp.at(2, '16:00'), '19900000-0000-4000-8000-000000000062'),
  ('19900000-0000-4000-8000-000000000061', '19900000-0000-4000-8000-0000000004e1', '19900000-0000-4000-8000-000000000067', 'Comentário S4.', pg_temp.at(40, '13:00'), null, null);
insert into public.moderation_log (tenant_id, created_at, action, actor_user_id, actor_membership_id,
                                   target_user_id, target_membership_id, subject_type, subject_id, details) values
  ('19900000-0000-4000-8000-000000000061', pg_temp.at(3), 'comment_removed', '19900000-0000-4000-8000-000000000062', gen_random_uuid(), '19900000-0000-4000-8000-000000000066', gen_random_uuid(), 'post_comment', gen_random_uuid(), null),
  ('19900000-0000-4000-8000-000000000061', pg_temp.at(4), 'member_blocked', '19900000-0000-4000-8000-000000000062', gen_random_uuid(), '19900000-0000-4000-8000-000000000067', gen_random_uuid(), null, null, null),
  ('19900000-0000-4000-8000-000000000061', pg_temp.at(4, '15:00'), 'member_unblocked', '19900000-0000-4000-8000-000000000062', gen_random_uuid(), '19900000-0000-4000-8000-000000000067', gen_random_uuid(), null, null, null),
  ('19900000-0000-4000-8000-000000000061', pg_temp.at(5), 'role_changed', '19900000-0000-4000-8000-000000000062', gen_random_uuid(), '19900000-0000-4000-8000-000000000063', gen_random_uuid(), null, null, '{"from": "member", "to": "support_tenant"}'),
  ('19900000-0000-4000-8000-000000000061', pg_temp.at(40), 'comment_removed', '19900000-0000-4000-8000-000000000062', gen_random_uuid(), '19900000-0000-4000-8000-000000000066', gen_random_uuid(), 'post_comment', gen_random_uuid(), null);
create function pg_temp.support_of(p_tenant uuid) returns jsonb
language sql as $$
  select s.payload -> 'support' from public.dashboard_snapshots s
   where s.tenant_id = p_tenant and s.snapshot_day = pg_temp.d()
$$;

select is(pg_temp.build('19900000-0000-4000-8000-000000000061'), true, 'tenant S builds its yesterday');
select is(pg_temp.support_of('19900000-0000-4000-8000-000000000061') -> 'awaiting',
  '{"count": 1, "oldestHours": 5}'::jsonb,
  'the inbox rule at build time: c3''s member message past the read mark waits (5 whole hours); c4, read by the team, does not');
select is(pg_temp.support_of('19900000-0000-4000-8000-000000000061') -> 'weeklyMedianMinutes',
  '[null, null, null, null, null, 15, null, 40]'::jsonb,
  'D-815 / CASE-22: ONE first response per case: c1''s 30 (its later turns, one answered by a second staff member after 60 minutes, are no samples) and c2''s 50 (the deleted reply ignored) give week 7''s 40; c3''s 15 is week 5; c4''s unanswered case enters no median; weeks without an answered case are null');
select is(pg_temp.support_of('19900000-0000-4000-8000-000000000061') -> 'weeklyConversations',
  '[0, 0, 0, 0, 0, 0, 1, 3]'::jsonb,
  'support conversations by the week of their creation');
select is(pg_temp.support_of('19900000-0000-4000-8000-000000000061') -> 'answeredByStaff',
  '[{"userId": "19900000-0000-4000-8000-000000000062", "conversations": 3}, {"userId": "19900000-0000-4000-8000-000000000063", "conversations": 1}]'::jsonb,
  'planning decision 3: distinct conversations per current staff member in Window30, most first; s3, whose only message is deleted, is not listed');
select is(pg_temp.support_of('19900000-0000-4000-8000-000000000061') -> 'moderation',
  '{"removedComments": 1, "blocks": 1, "unblocks": 1, "comments30": 2}'::jsonb,
  'moderation of Window30 (role_changed and the D-40 removal ignored) beside the live comments of Window30');
select ok(pg_temp.support_of('19900000-0000-4000-8000-000000000061')::text not like '%000000000012%'
  and pg_temp.support_of('19900000-0000-4000-8000-000000000061')::text not like '%0000000004c9%',
  'R-Pitfall 1: the shared identity''s thread in L and L''s staff never appear in S''s payload');
delete from public.dashboard_snapshots where tenant_id = '19900000-0000-4000-8000-000000000011';
select is(
  (pg_temp.build('19900000-0000-4000-8000-000000000011')::text || '/' ||
   (pg_temp.support_of('19900000-0000-4000-8000-000000000011') -> 'answeredByStaff')::text),
  'true/[{"userId": "19900000-0000-4000-8000-000000000012", "conversations": 1}]',
  'L''s own build counts the shared identity''s thread in L');
select ok(pg_temp.support_of('19900000-0000-4000-8000-000000000061')::text not like '%secreta%'
  and pg_temp.support_of('19900000-0000-4000-8000-000000000061')::text not like '%000000000064%'
  and pg_temp.support_of('19900000-0000-4000-8000-000000000061')::text not like '%000000000066%',
  'PR-1 / EP-43: the stored support names no message text and no member');
select is(pg_temp.support_of('19900000-0000-4000-8000-000000000021'),
  '{"awaiting": {"count": 0, "oldestHours": null}, "weeklyMedianMinutes": [null, null, null, null, null, null, null, null], "weeklyConversations": [0, 0, 0, 0, 0, 0, 0, 0], "answeredByStaff": [], "bySubject": {"check_in": 0, "events": 0, "payment": 0, "account": 0, "other": 0}, "moderation": {"removedComments": 0, "blocks": 0, "unblocks": 0, "comments30": 0}}'::jsonb,
  'EP-42 / EP-072: a tenant with no support conversation answers no queue, eight null medians, eight zero weeks, no team, the five categories at 0 and moderation zeros');
select ok(
  (select p.prosecdef and 'search_path=""' = any(p.proconfig)
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app' and p.proname = 'dashboard_area_support')
  and (select bool_and(not has_function_privilege(r, 'app.dashboard_area_support(date)', 'execute'))
         from unnest(array['anon', 'authenticated', 'service_role']) as r),
  'T-08.7-23: app.dashboard_area_support is SECURITY DEFINER with an empty search_path, executable by no lane role');

-- ── 10. per case and by subject (12.4-10, `app.dashboard_area_support`, builder v9), tenant C ──────
-- D-813 / D-815 / CASE-22: the builder counts CASES. C has six cases that are live in the window or
-- the queue, and four closed ones (one member opens them one after another, a member holds one
-- ACTIVE case at a time):
--   k1 check_in, open, D-3: the member's message waits (a typed subject sits on it: PR-1).
--   k2 events, in_progress, D-5: staff replied, then the member wrote again at 10:00 → waits.
--   k3 payment, resolved, D-8: the staff reply is the last message, so the team has read it.
--   k5 other, open, created at EXACTLY the window start (local 00:00 of D-29): counted; read.
--   k8 account, open, created today: in the queue (the queue is "at build time"), not in the window.
--   closed member: k4 account D-12 (member-last and unread, yet closed: never in the queue), k6
--   payment one second BEFORE the window start (not counted), k7 check_in at D-40 (not counted),
--   k9 check_in at D-2 (counted).
-- bySubject over Window30 = check_in 2 (k1, k9), events 1, payment 1 (k6 is out), account 1 (k8 is
-- out), other 1. A second tenant (D2) holds a check_in case and a waiting message: it changes
-- nothing in C, and its own build counts them (positive control).
select tests.tenant('pgtap-areas-c', 'Áreas C', '19900000-0000-4000-8000-000000000071');
select tests.tenant('pgtap-areas-d2', 'Áreas D2', '19900000-0000-4000-8000-000000000081');
update public.tenants set timezone = 'America/Sao_Paulo'
 where id in ('19900000-0000-4000-8000-000000000071', '19900000-0000-4000-8000-000000000081');
select tests.auth_user('admin@areas-c.local', '19900000-0000-4000-8000-000000000072');
select tests.auth_user('c1@areas-c.local', '19900000-0000-4000-8000-000000000073');
select tests.auth_user('c2@areas-c.local', '19900000-0000-4000-8000-000000000074');
select tests.auth_user('c3@areas-c.local', '19900000-0000-4000-8000-000000000075');
select tests.auth_user('c4@areas-c.local', '19900000-0000-4000-8000-000000000076');
select tests.auth_user('c5@areas-c.local', '19900000-0000-4000-8000-000000000077');
select tests.auth_user('c8@areas-c.local', '19900000-0000-4000-8000-000000000078');
select tests.auth_user('d2@areas-d2.local', '19900000-0000-4000-8000-000000000083');
select tests.member('19900000-0000-4000-8000-000000000071', '19900000-0000-4000-8000-000000000072', 'admin_tenant');
select tests.member('19900000-0000-4000-8000-000000000071', '19900000-0000-4000-8000-000000000073');
select tests.member('19900000-0000-4000-8000-000000000071', '19900000-0000-4000-8000-000000000074');
select tests.member('19900000-0000-4000-8000-000000000071', '19900000-0000-4000-8000-000000000075');
select tests.member('19900000-0000-4000-8000-000000000071', '19900000-0000-4000-8000-000000000076');
select tests.member('19900000-0000-4000-8000-000000000071', '19900000-0000-4000-8000-000000000077');
select tests.member('19900000-0000-4000-8000-000000000071', '19900000-0000-4000-8000-000000000078');
select tests.member('19900000-0000-4000-8000-000000000081', '19900000-0000-4000-8000-000000000083');
update public.memberships set joined_at = pg_temp.at(100, '10:00')
 where tenant_id in ('19900000-0000-4000-8000-000000000071', '19900000-0000-4000-8000-000000000081');
-- A case: the row (defaults trigger: open, normal, numbered) and the member's first message a minute later.
create function pg_temp.mk_case(p_id text, p_tenant uuid, p_member uuid, p_category text,
                                p_created timestamptz, p_subject text default null) returns void
language sql as $$
  insert into public.chat_conversations (id, tenant_id, kind, created_by_user_id, category, subject, created_at)
  values (('19900000-0000-4000-8000-' || p_id)::uuid, p_tenant, 'support', p_member, p_category, p_subject, p_created);
  select pg_temp.say(p_id, p_tenant, p_member, 'member', p_created + interval '1 minute');
$$;
create function pg_temp.close_case(p_id text, p_at timestamptz) returns void
language sql as $$
  update public.chat_conversations set state = 'closed', closed_at = p_at
   where id = ('19900000-0000-4000-8000-' || p_id)::uuid;
$$;
select pg_temp.mk_case('0000000005c1', '19900000-0000-4000-8000-000000000071', '19900000-0000-4000-8000-000000000073', 'check_in', pg_temp.at(3, '10:00'), 'Segredo do chamado 199');
select pg_temp.mk_case('0000000005c2', '19900000-0000-4000-8000-000000000071', '19900000-0000-4000-8000-000000000074', 'events', pg_temp.at(5, '09:00'));
select pg_temp.say('0000000005c2', '19900000-0000-4000-8000-000000000071', '19900000-0000-4000-8000-000000000072', 'staff', pg_temp.at(5, '09:30'));
select pg_temp.say('0000000005c2', '19900000-0000-4000-8000-000000000071', '19900000-0000-4000-8000-000000000074', 'member', pg_temp.at(5, '10:00'));
select pg_temp.mk_case('0000000005c3', '19900000-0000-4000-8000-000000000071', '19900000-0000-4000-8000-000000000075', 'payment', pg_temp.at(8, '10:00'));
select pg_temp.say('0000000005c3', '19900000-0000-4000-8000-000000000071', '19900000-0000-4000-8000-000000000072', 'staff', pg_temp.at(8, '10:30'));
update public.chat_conversations set state = 'resolved', resolved_at = pg_temp.at(8, '12:00')
 where id = '19900000-0000-4000-8000-0000000005c3';
select pg_temp.mk_case('0000000005c5', '19900000-0000-4000-8000-000000000071', '19900000-0000-4000-8000-000000000077', 'other', pg_temp.at(29, '00:00'));
update public.chat_conversations set staff_last_read_seq = last_seq where id = '19900000-0000-4000-8000-0000000005c5';
select pg_temp.mk_case('0000000005c8', '19900000-0000-4000-8000-000000000071', '19900000-0000-4000-8000-000000000078', 'account', now());
select pg_temp.mk_case('0000000005c4', '19900000-0000-4000-8000-000000000071', '19900000-0000-4000-8000-000000000076', 'account', pg_temp.at(12, '10:00'));
select pg_temp.close_case('0000000005c4', pg_temp.at(12, '11:00'));
select pg_temp.mk_case('0000000005c6', '19900000-0000-4000-8000-000000000071', '19900000-0000-4000-8000-000000000076', 'payment', pg_temp.at(30, '23:59:59'));
select pg_temp.close_case('0000000005c6', pg_temp.at(30, '23:59:59') + interval '1 hour');
select pg_temp.mk_case('0000000005c7', '19900000-0000-4000-8000-000000000071', '19900000-0000-4000-8000-000000000076', 'check_in', pg_temp.at(40, '10:00'));
select pg_temp.close_case('0000000005c7', pg_temp.at(40, '11:00'));
select pg_temp.mk_case('0000000005c9', '19900000-0000-4000-8000-000000000071', '19900000-0000-4000-8000-000000000076', 'check_in', pg_temp.at(2, '10:00'));
select pg_temp.close_case('0000000005c9', pg_temp.at(2, '11:00'));
select pg_temp.mk_case('00000000060d', '19900000-0000-4000-8000-000000000081', '19900000-0000-4000-8000-000000000083', 'check_in', pg_temp.at(2, '09:00'));

select is(pg_temp.build('19900000-0000-4000-8000-000000000071'), true, 'tenant C builds its yesterday');
select is(pg_temp.support_of('19900000-0000-4000-8000-000000000071') -> 'bySubject',
  '{"check_in": 2, "events": 1, "payment": 1, "account": 1, "other": 1}'::jsonb,
  'D-813 / CASE-22: cases opened in Window30 by category, all five keys: k1 and k9 check_in, k2 events, k3 payment, k4 account, k5 other; k6 (one second before the start), k7 (D-40) and k8 (today) are out');
select is((pg_temp.support_of('19900000-0000-4000-8000-000000000071') -> 'bySubject' ->> 'other')::int, 1,
  'window rules: a case opened exactly at local 00:00 of D-29 is counted');
select is((pg_temp.support_of('19900000-0000-4000-8000-000000000071') -> 'bySubject' ->> 'payment')::int, 1,
  'window rules: a case opened one second before the window start is not counted (only k3 is)');
select is(pg_temp.support_of('19900000-0000-4000-8000-000000000071') -> 'awaiting',
  jsonb_build_object('count', 3,
                     'oldestHours', floor(extract(epoch from now() - pg_temp.at(5, '10:00')) / 3600)::int),
  'D-815: the queue counts ACTIVE cases whose last message is the member''s and unread: k1, k2 (waiting since 10:00 of D-5) and k8; the closed k4 (member-last, unread), the resolved k3 and the read k5 do not');
select is(
  (select count(*)::int from public.chat_conversations c
    where c.tenant_id = '19900000-0000-4000-8000-000000000071' and c.kind = 'support'
      and c.state in ('open', 'in_progress') and c.last_message_side = 'member' and c.last_seq > c.staff_last_read_seq),
  3, 'the awaiting rule equals the staff badge rule on this fixture (open, in_progress, resolved and closed cases)');
select is(pg_temp.support_of('19900000-0000-4000-8000-000000000071') -> 'weeklyConversations',
  '[0, 0, 1, 2, 0, 0, 2, 3]'::jsonb,
  'weeklyConversations keeps its key and counts cases opened per week: k7 in block 2, k5 and k6 in block 3, k3 and k4 in block 6, k1, k2 and k9 in the last; k8 (today) is in no block');
select is(pg_temp.build('19900000-0000-4000-8000-000000000081'), true, 'tenant D2 builds its yesterday');
select is(pg_temp.support_of('19900000-0000-4000-8000-000000000081') -> 'bySubject',
  '{"check_in": 1, "events": 0, "payment": 0, "account": 0, "other": 0}'::jsonb,
  'CASE-23 positive control: D2''s own build counts its check_in case, and C''s five cases of that category did not leak in');
select is((pg_temp.support_of('19900000-0000-4000-8000-000000000081') -> 'awaiting' ->> 'count')::int, 1,
  'CASE-23: D2''s queue holds its own waiting case only, never C''s three');
select is((pg_temp.support_of('19900000-0000-4000-8000-000000000071') -> 'bySubject' ->> 'check_in')::int, 2,
  'CASE-23: C''s check_in count stayed at its own two although D2 holds a check_in case in the window');
select ok(pg_temp.support_of('19900000-0000-4000-8000-000000000071')::text not like '%Segredo%'
  and pg_temp.support_of('19900000-0000-4000-8000-000000000071')::text not like '%secreta%'
  and pg_temp.support_of('19900000-0000-4000-8000-000000000071')::text not like '%000000000073%',
  'T-12.4-47 / EP-073: bySubject carries counts only, no subject, message text or member id');
select is(
  (select array_agg(k order by k) from jsonb_object_keys(pg_temp.support_of('19900000-0000-4000-8000-000000000071') -> 'bySubject') as k),
  array['account', 'check_in', 'events', 'other', 'payment'],
  'EP-073: the category keys are the five exact lowercase codes');

-- ── 11. the first response per case (12.4-10, tenant P) ────────────────────────────────────────────
-- p1 (D-2): first member message 08:01, staff 09:31 (90 minutes), then member 10:00 answered 14:00 and
--   member again D-1 09:00 unanswered: ONE sample of 90 in week 7 (the old per-turn rule made three).
-- p2 (D-3): a member message nobody answered: no sample. p3 (D-9, week 6): answered after 20 minutes;
-- p4 (D-10, week 6): answered after 41 minutes: week 6's median of 20 and 41 is 30.5, which rounds to 31.
-- A case answered only by the member (p5, D-4: two member messages) yields none either.
select tests.tenant('pgtap-areas-p', 'Áreas P', '19900000-0000-4000-8000-000000000091');
update public.tenants set timezone = 'America/Sao_Paulo' where id = '19900000-0000-4000-8000-000000000091';
select tests.auth_user('admin@areas-p.local', '19900000-0000-4000-8000-000000000092');
select tests.auth_user('p1@areas-p.local', '19900000-0000-4000-8000-000000000093');
select tests.auth_user('p2@areas-p.local', '19900000-0000-4000-8000-000000000094');
select tests.auth_user('p3@areas-p.local', '19900000-0000-4000-8000-000000000095');
select tests.auth_user('p4@areas-p.local', '19900000-0000-4000-8000-000000000096');
select tests.auth_user('p5@areas-p.local', '19900000-0000-4000-8000-000000000097');
select tests.member('19900000-0000-4000-8000-000000000091', '19900000-0000-4000-8000-000000000092', 'admin_tenant');
select tests.member('19900000-0000-4000-8000-000000000091', '19900000-0000-4000-8000-000000000093');
select tests.member('19900000-0000-4000-8000-000000000091', '19900000-0000-4000-8000-000000000094');
select tests.member('19900000-0000-4000-8000-000000000091', '19900000-0000-4000-8000-000000000095');
select tests.member('19900000-0000-4000-8000-000000000091', '19900000-0000-4000-8000-000000000096');
select tests.member('19900000-0000-4000-8000-000000000091', '19900000-0000-4000-8000-000000000097');
update public.memberships set joined_at = pg_temp.at(100, '10:00')
 where tenant_id = '19900000-0000-4000-8000-000000000091';
select pg_temp.mk_case('0000000006a1', '19900000-0000-4000-8000-000000000091', '19900000-0000-4000-8000-000000000093', 'other', pg_temp.at(2, '08:00'));
select pg_temp.say('0000000006a1', '19900000-0000-4000-8000-000000000091', '19900000-0000-4000-8000-000000000092', 'staff', pg_temp.at(2, '09:31'));
select pg_temp.say('0000000006a1', '19900000-0000-4000-8000-000000000091', '19900000-0000-4000-8000-000000000093', 'member', pg_temp.at(2, '10:00'));
select pg_temp.say('0000000006a1', '19900000-0000-4000-8000-000000000091', '19900000-0000-4000-8000-000000000092', 'staff', pg_temp.at(2, '14:00'));
select pg_temp.say('0000000006a1', '19900000-0000-4000-8000-000000000091', '19900000-0000-4000-8000-000000000093', 'member', pg_temp.at(1, '09:00'));
select pg_temp.mk_case('0000000006a2', '19900000-0000-4000-8000-000000000091', '19900000-0000-4000-8000-000000000094', 'events', pg_temp.at(3, '08:00'));
select pg_temp.mk_case('0000000006a3', '19900000-0000-4000-8000-000000000091', '19900000-0000-4000-8000-000000000095', 'payment', pg_temp.at(9, '08:00'));
select pg_temp.say('0000000006a3', '19900000-0000-4000-8000-000000000091', '19900000-0000-4000-8000-000000000092', 'staff', pg_temp.at(9, '08:21'));
select pg_temp.mk_case('0000000006a4', '19900000-0000-4000-8000-000000000091', '19900000-0000-4000-8000-000000000096', 'account', pg_temp.at(10, '08:00'));
select pg_temp.say('0000000006a4', '19900000-0000-4000-8000-000000000091', '19900000-0000-4000-8000-000000000092', 'staff', pg_temp.at(10, '08:42'));
select pg_temp.mk_case('0000000006a5', '19900000-0000-4000-8000-000000000091', '19900000-0000-4000-8000-000000000097', 'check_in', pg_temp.at(4, '08:00'));
select pg_temp.say('0000000006a5', '19900000-0000-4000-8000-000000000091', '19900000-0000-4000-8000-000000000097', 'member', pg_temp.at(4, '08:30'));
select is(pg_temp.build('19900000-0000-4000-8000-000000000091'), true, 'tenant P builds its yesterday');
select is(pg_temp.support_of('19900000-0000-4000-8000-000000000091') -> 'weeklyMedianMinutes',
  '[null, null, null, null, null, null, 31, 90]'::jsonb,
  'D-815: p1''s three member turns make ONE sample of 90 minutes in week 7; p2 and p5 (nobody on the team answered) make none; p3 (20) and p4 (41) share week 6 and the median 30.5 rounds to 31');
select is(pg_temp.support_of('19900000-0000-4000-8000-000000000091') -> 'weeklyConversations',
  '[0, 0, 0, 0, 0, 0, 2, 3]'::jsonb,
  'weeklyConversations counts the cases opened per week (p3 and p4 in week 6; p1, p2 and p5 in week 7)');
select is(pg_temp.support_of('19900000-0000-4000-8000-000000000091') -> 'awaiting',
  jsonb_build_object('count', 3,
                     'oldestHours', floor(extract(epoch from now() - pg_temp.at(4, '08:01')) / 3600)::int),
  'the queue counts the member-last unread ACTIVE cases: p1 (waiting since D-1 09:00), p2 and p5 (waiting since D-4 08:01, the oldest); p3 and p4 end on a staff reply');

-- ── 12. the trend at 48 hours (quick 261203-l82, D3, tenant W) ────────────────────────────────────
-- 7a1 (D-5 noon): w1 likes it at 13:00 and w2 comments at D-4 12:30 (both inside its first 48 hours);
--   w2 likes it at D-2 10:00, after its 48 hours closed (D-3 noon): counted in the KPIs, not in the trend.
-- 7a2 (D-1 noon): its 48 hours end at D+1 noon, after the end of D, so it is not in the trend at all
--   (w1's like on it still counts in the KPIs). The heatmap keeps both window posts.
select tests.tenant('pgtap-areas-w', 'Áreas W', '19900000-0000-4000-8000-000000000101');
update public.tenants set timezone = 'America/Sao_Paulo' where id = '19900000-0000-4000-8000-000000000101';
select tests.auth_user('admin@areas-w.local', '19900000-0000-4000-8000-000000000102');
select tests.auth_user('w1@areas-w.local', '19900000-0000-4000-8000-000000000103');
select tests.auth_user('w2@areas-w.local', '19900000-0000-4000-8000-000000000104');
select tests.member('19900000-0000-4000-8000-000000000101', '19900000-0000-4000-8000-000000000102', 'admin_tenant');
select tests.member('19900000-0000-4000-8000-000000000101', '19900000-0000-4000-8000-000000000103');
select tests.member('19900000-0000-4000-8000-000000000101', '19900000-0000-4000-8000-000000000104');
update public.memberships set joined_at = pg_temp.at(100, '10:00')
 where tenant_id = '19900000-0000-4000-8000-000000000101';
select pg_temp.post('19900000-0000-4000-8000-000000000101', '19900000-0000-4000-8000-000000000102', '0000000007a1', pg_temp.at(5, '12:00'));
select pg_temp.post('19900000-0000-4000-8000-000000000101', '19900000-0000-4000-8000-000000000102', '0000000007a2', pg_temp.at(1, '12:00'));
insert into public.feed_likes (tenant_id, user_id, post_id, created_at) values
  ('19900000-0000-4000-8000-000000000101', '19900000-0000-4000-8000-000000000103', '19900000-0000-4000-8000-0000000007a1', pg_temp.at(5, '13:00')),
  ('19900000-0000-4000-8000-000000000101', '19900000-0000-4000-8000-000000000104', '19900000-0000-4000-8000-0000000007a1', pg_temp.at(2, '10:00')),
  ('19900000-0000-4000-8000-000000000101', '19900000-0000-4000-8000-000000000103', '19900000-0000-4000-8000-0000000007a2', pg_temp.at(1, '13:00'));
insert into public.feed_comments (id, tenant_id, post_id, author_user_id, body, depth, parent_id, parent_depth, parent_target_kind, created_at, deleted_at, deleted_by_user_id) values
  ('19900000-0000-4000-8000-0000000007c1', '19900000-0000-4000-8000-000000000101', '19900000-0000-4000-8000-0000000007a1', '19900000-0000-4000-8000-000000000104', 'Comentário W.', 0, null, null, null, pg_temp.at(4, '12:30'), null, null);
select is(pg_temp.build('19900000-0000-4000-8000-000000000101'), true, 'tenant W builds its yesterday');
select is(
  (select sum(v::int)::int from jsonb_array_elements_text(pg_temp.content_of('19900000-0000-4000-8000-000000000101') -> 'weeklyPerPost' -> 'posts') as v),
  1, 'D3: the trend counts only 7a1; 7a2''s first 48 hours end after the end of D');
select is(
  (select sum(v::int)::int from jsonb_array_elements_text(pg_temp.content_of('19900000-0000-4000-8000-000000000101') -> 'weeklyPerPost' -> 'interactions') as v),
  2, 'D3: 7a1 at 48 hours is w1''s like and w2''s comment; not w2''s like at D-2, not 7a2''s like');
select is(
  (select sum((x ->> 'posts')::int)::int from jsonb_array_elements(pg_temp.content_of('19900000-0000-4000-8000-000000000101') -> 'heatmap') as x),
  2, 'D3: the heatmap still holds both window posts');
select is(pg_temp.content_of('19900000-0000-4000-8000-000000000101') -> 'kpis' -> 'interactions' ->> 'current',
  '4', 'D3: kpis.interactions still counts every member like and live comment up to the end of D (3 likes + 1 comment)');

select * from finish();
rollback;
