import { sqlClient } from '@rede-social/core/db';
import { moduleFlags } from '@rede-social/core/server/modules/flags-cache';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  adminSql,
  api,
  createSharedIdentity,
  HOSTS,
  removeIdentitiesByPrefix,
  SEED_PASSWORD,
  signInAs,
  withSocialEnabled,
  withStoriesEnabled,
} from './setup';

/**
 * Criterion 4's query budget: **one `GET /v1/feed` page costs at most ONE statement against the feed
 * tables.** The author's display name and avatar asset id come back in the same hydrated statement,
 * never one query per row (Pitfall 3 / PITFALLS §10 — six queries per post is 121 round trips for a
 * 20-post page).
 *
 * Two things make this measurable rather than decorative:
 *
 *  - **The budget is a FILTERED SUM, not a total.** `pg_stat_statements.track_utility` is `on` in
 *    the local stack, so `BEGIN`, `COMMIT`, `SET LOCAL ROLE authenticated` and the `set_config`
 *    call are all counted — and `withTenantTx` issues four of them on EVERY request. A total would
 *    be a number nobody can reason about. The regex names the feed tables and nothing else.
 *  - **It sums `calls`, and never counts ROWS.** Statement text is normalised, so two executions of
 *    the same statement collapse into ONE row with `calls = 2`. Counting matching rows instead would
 *    score a ten-post N+1 as a 1 and pass.
 *
 * The number has a name so a future regression is a diff rather than a mystery.
 */
// The budget is DELIBERATELY colocated with the assertion that enforces it: a shared constants
// module would let the number drift away from the only place that can prove it, and 04-03/04-04
// must raise it HERE when they widen the statement.
// biome-ignore lint/suspicious/noExportsInTest: colocated with the only assertion that proves it
export const FEED_LIST_STATEMENT_BUDGET = 1;

/**
 * The POST PAGE's budget (04-03, RESEARCH Open Question 4): one `GET /v1/feed/posts/{id}` plus one
 * `GET /v1/feed/posts/{id}/comments` together. Three, and here is what each one is:
 *   1. the hydrated post — author, counters and `viewerLiked` in ONE statement;
 *   2. the comment route's visibility check on the post, which is what makes a foreign-tenant post
 *      answer the same bare 404 the detail read gives instead of an empty list;
 *   3. the hydrated ROOT page — author, `viewerLiked` and `replyCount` in ONE statement, never one
 *      query per root.
 * Replies are not in this number: they load on "Ver N respostas" (D-60) and cost one statement of
 * their own, which the second test pins.
 */
// biome-ignore lint/suspicious/noExportsInTest: colocated with the only assertion that proves it
export const FEED_DETAIL_STATEMENT_BUDGET = 3;

/** A "ver respostas" tap is ONE statement, however many replies come back. */
// biome-ignore lint/suspicious/noExportsInTest: colocated with the only assertion that proves it
export const FEED_REPLIES_STATEMENT_BUDGET = 1;

/**
 * `GET /v1/communities` (05-01): ONE statement against the community tables, cover hydration
 * included. The cover's variant ladder is a `left join media_assets` inside the SAME statement the
 * community rows come from, never one lookup per card — which is the whole reason the join is in
 * `communityProjection` rather than in a loop over the page.
 */
// biome-ignore lint/suspicious/noExportsInTest: colocated with the only assertion that proves it
export const COMMUNITY_LIST_STATEMENT_BUDGET = 1;

/**
 * `GET /v1/stories` (05-05): ONE statement against the story tables, media hydration AND
 * `viewerLiked` included (Pitfall 11).
 *
 * The strip is the widget at the TOP of `/inicio`, so it pays on every home-screen render for every
 * member — a per-circle lookup for the thumbnail ladder would be the most-executed N+1 in the
 * product. `storyProjection` does the `join media_assets` and the `feed_likes` existence check in
 * the same statement the story rows come from, and this budget is what keeps it there.
 */
// biome-ignore lint/suspicious/noExportsInTest: colocated with the only assertion that proves it
export const STORY_LIST_STATEMENT_BUDGET = 1;

/**
 * `GET /v1/stories/highlights` (05.2): EXACTLY one statement against the story tables — the place's
 * row with each highlight's read-time cover (a lateral over the uploaded asset, the chosen story and
 * the most recently added image item) and its member-visible `itemCount`, all in the statement the
 * highlight rows come from. The row renders on `/inicio` and on every community page, so a lookup per
 * circle would be paid by every member on every visit.
 */
// biome-ignore lint/suspicious/noExportsInTest: colocated with the only assertion that proves it
export const STORY_HIGHLIGHT_ROW_STATEMENT_BUDGET = 1;

/**
 * Every table the feed module reads. `feed_comments` and `feed_likes` are now real (04-03) and the
 * list budget still holds at ONE: `viewerLiked`'s `feed_likes` join landed in the SAME statement,
 * which is exactly what this regex was written in 04-01 to force. `feed_post_media` and
 * `feed_link_previews` do not exist yet (04-04 adds them) and are named for the same reason.
 */
const FEED_TABLES_PATTERN = 'feed_(posts|post_media|comments|likes|link_previews)';

/**
 * The community module's own tables. `community_members` is named although V1 never reads it
 * (COMM-02 is a policy value): the day a join against it appears in the list, this budget is what
 * turns that into a red build rather than a silently more expensive page.
 */
const COMMUNITY_TABLES_PATTERN = 'communit(ies|y_members)';

/**
 * The story module's own table. `feed_likes` is deliberately NOT named here even though
 * `storyProjection` reads it: the feed regex already covers it, and naming it twice would let a
 * story page borrow the feed's budget headroom.
 */
const STORY_TABLES_PATTERN = 'stories';

/**
 * The highlight tables AND `stories`: the row read's cover and `itemCount` join `stories`, so a
 * per-highlight lookup against either would be counted.
 */
const STORY_HIGHLIGHT_TABLES_PATTERN = 'stor(ies|y_highlights|y_highlight_items)';

/**
 * 06-03: `GET /v1/events` — ONE statement per page, the viewer's own attendance and the two D-219
 * counts included. The counts come from a lateral aggregate inside `eventSource`, so a per-poster
 * count lookup would show up here as 10 statements instead of 1.
 */
const EVENT_LIST_STATEMENT_BUDGET = 1;

/**
 * `events` as a whole word (never `media_provider_events`, whose `_` is a word character) and
 * `event_attendances`: every statement that touches either table is counted.
 */
const EVENT_TABLES_PATTERN = '\\yevents\\y|event_attendances';

let token = '';
/**
 * The demo ADMIN (05.1-02): the archived community list is a manager read (D-89), so its budget is
 * measured with a session that holds `communities.community.manage`. Every other case keeps the
 * member token — the budgets that matter most are the ones every member pays.
 */
let adminToken = '';
let tenantId = '';
const created: string[] = [];
/** The post the detail/comments budget is measured against, plus its root comment. */
let detailPostId = '';
let detailRootId = '';

beforeAll(async () => {
  if (!SEED_PASSWORD) throw new Error('SEED_PASSWORD is required (same value as `pnpm db:seed`)');
  token = await signInAs('member@rede-demo.local', SEED_PASSWORD);
  adminToken = await signInAs('admin@rede-demo.local', SEED_PASSWORD);

  const [tenant] = await adminSql<{ id: string }[]>`
    select id from public.tenants where slug = 'rede-demo'`;
  tenantId = tenant?.id ?? '';

  const [author] = await adminSql<{ id: string }[]>`
    select u.id from public.users u
      join public.memberships m on m.user_id = u.id
     where m.tenant_id = ${tenantId}::uuid and m.role = 'admin_tenant' limit 1`;

  // At least 12 posts, so a `?limit=10` page is genuinely full and an N+1 would have 10 chances to
  // show up rather than one or two.
  const base = Date.now();
  for (let i = 0; i < 12; i++) {
    const rows = await adminSql<{ id: string }[]>`
      insert into public.feed_posts (tenant_id, caption, author_user_id, created_at)
      values (
        ${tenantId}::uuid,
        ${`Orcamento de consultas ${i}`},
        ${author?.id ?? null}::uuid,
        ${new Date(base - (12 - i) * 60_000).toISOString()}::timestamptz
      )
      returning id`;
    const id = rows[0]?.id;
    if (id) created.push(id);
  }

  // A post with a real thread on it: 12 root comments and 5 replies under one of them, so an N+1 in
  // either list has plenty of chances to show up rather than one or two.
  //
  // The roots carry EXPLICIT timestamps and the one that has replies is the NEWEST, so it lands on
  // the first `?limit=10` page. Without that the vacuity guard below ("some root on this page has
  // replies") would be measuring insertion order rather than the thing it is guarding against.
  detailPostId = created[0] ?? '';
  for (let i = 0; i < 11; i++) {
    await adminSql`
      insert into public.feed_comments (tenant_id, post_id, author_user_id, body, depth, parent_id, parent_depth, created_at)
      values (${tenantId}::uuid, ${detailPostId}::uuid, ${author?.id ?? null}::uuid,
              ${`Orcamento raiz ${i}`}, 0, null, null,
              ${new Date(base - (12 - i) * 60_000).toISOString()}::timestamptz)`;
  }
  const [root] = await adminSql<{ id: string }[]>`
    insert into public.feed_comments (tenant_id, post_id, author_user_id, body, depth, parent_id, parent_depth, created_at)
    values (${tenantId}::uuid, ${detailPostId}::uuid, ${author?.id ?? null}::uuid,
            'Orcamento raiz com respostas', 0, null, null, now())
    returning id`;
  detailRootId = root?.id ?? '';
  for (let i = 0; i < 5; i++) {
    await adminSql`
      insert into public.feed_comments (tenant_id, post_id, author_user_id, body, depth, parent_id, parent_depth, parent_target_kind)
      values (${tenantId}::uuid, ${detailPostId}::uuid, ${author?.id ?? null}::uuid,
              ${`Orcamento resposta ${i}`}, 1, ${detailRootId}::uuid, 0, 'post')`;
  }
});

afterAll(async () => {
  if (created.length > 0) {
    await adminSql`delete from public.feed_posts where id = any(${created}::uuid[])`;
  }
  await adminSql`delete from public.feed_posts where caption like 'Orcamento de consultas %'`;
  // Crash sweep for the 05.3-02 Reels fixture: its post went with the line above, so its container
  // can go now (`feed_posts.community_id` has no cascade).
  await adminSql`delete from public.communities where name = 'Orcamento de consultas reels'`;
  await adminSql`delete from public.feed_comments where body like 'Orcamento %'`;
  await adminSql.end();
  await sqlClient.end();
});

describe('GET /v1/feed — the CI query budget (criterion 4)', () => {
  it(`costs at most ${FEED_LIST_STATEMENT_BUDGET} statement against the feed tables`, async () => {
    // `pg_stat_statements_reset()` needs the superuser connection; the API's own `api_user` may not
    // (and must not) reset it.
    await adminSql`select pg_stat_statements_reset()`;

    const res = await api.request('/v1/feed?limit=10', {
      headers: { authorization: `Bearer ${token}`, 'x-tenant-host': HOSTS.demo },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: unknown[] };
    // Guard against the budget passing vacuously on an empty feed.
    expect(body.items.length).toBe(10);

    const [measured] = await adminSql<{ calls: number }[]>`
      select coalesce(sum(calls), 0)::int as calls
        from pg_stat_statements
       where query ~ ${FEED_TABLES_PATTERN}`;

    // BIDIRECTIONAL. The ceiling alone is one-directional: if FEED_TABLES_PATTERN ever stops
    // matching any statement (a table renamed, the regex edited, pg_stat_statements not loaded) the
    // sum is 0 and the budget passes while measuring NOTHING. The floor makes a vacuous measurement
    // red, so this assertion fails both when the cost rises and when it stops being measured.
    expect(measured?.calls ?? 0).toBeGreaterThan(0);
    expect(measured?.calls ?? 0).toBeLessThanOrEqual(FEED_LIST_STATEMENT_BUDGET);
  });

  /**
   * 05-03 / D-71 — the community label is FREE, and this is where that claim is checked.
   *
   * `postProjection` gained a `left join public.communities`, which is the only way the "em
   * {Comunidade}" segment can cost nothing: a lookup per labelled post would be a ten-post page
   * paying ten extra round trips, and it would be invisible in every functional assertion because
   * the payload would be identical. The budget above already holds the FEED tables at one; this
   * holds the COMMUNITY tables at one for the same page, so the join really is inside the same
   * statement rather than beside it.
   *
   * Bidirectional again, and the floor here has real work to do: the regex must match the merged
   * feed's statement, and it can only match it if the join is actually in it. A zero would mean the
   * label had quietly stopped being hydrated, not that the page got cheaper.
   */
  it(`hydrates the D-71 community label inside the SAME statement (at most ${COMMUNITY_LIST_STATEMENT_BUDGET})`, async () => {
    await adminSql`select pg_stat_statements_reset()`;

    // A FULL page (the contract's maximum), so the page is wide enough to contain both sources —
    // this file's own 12 tenant-wide fixtures sit on top of the seed's community posts.
    const res = await api.request('/v1/feed?limit=25', {
      headers: { authorization: `Bearer ${token}`, 'x-tenant-host': HOSTS.demo },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { community: { name: string } | null }[] };
    expect(body.items.length).toBe(25);
    // Guard against the budget passing vacuously on a page whose posts are all tenant-wide — the
    // label's hydration is the thing under measurement, so a labelled post has to be on the page.
    expect(body.items.some((item) => item.community !== null)).toBe(true);

    const calls = await communityCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(COMMUNITY_LIST_STATEMENT_BUDGET);
  });
});

/** Sum of `calls` over the feed tables since the last reset — the filtered measure, never a total. */
async function feedCalls(): Promise<number> {
  const [measured] = await adminSql<{ calls: number }[]>`
    select coalesce(sum(calls), 0)::int as calls
      from pg_stat_statements
     where query ~ ${FEED_TABLES_PATTERN}`;
  return measured?.calls ?? 0;
}

/** Sum of `calls` over the COMMUNITY tables since the last reset — filtered, never a total. */
async function communityCalls(): Promise<number> {
  const [measured] = await adminSql<{ calls: number }[]>`
    select coalesce(sum(calls), 0)::int as calls
      from pg_stat_statements
     where query ~ ${COMMUNITY_TABLES_PATTERN}`;
  return measured?.calls ?? 0;
}

/** Sum of `calls` over the EVENT tables since the last reset — filtered, never a total. */
async function eventCalls(): Promise<number> {
  const [measured] = await adminSql<{ calls: number }[]>`
    select coalesce(sum(calls), 0)::int as calls
      from pg_stat_statements
     where query ~ ${EVENT_TABLES_PATTERN}`;
  return measured?.calls ?? 0;
}

describe('GET /v1/events — the events list query budget (06-03)', () => {
  it(`costs at most ${EVENT_LIST_STATEMENT_BUDGET} statement against the event tables, counts included`, async () => {
    await adminSql`select pg_stat_statements_reset()`;

    const res = await api.request('/v1/events?period=upcoming&limit=10', {
      headers: { authorization: `Bearer ${token}`, 'x-tenant-host': HOSTS.demo },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: { confirmedCount: number | null; presentCount: number | null }[];
    };
    // Guard against a vacuous pass: the seeded upcoming events are on the page, each carrying both
    // counts, and at least one of them is non-zero (the seeded answers), so the aggregate really ran.
    expect(body.items.length).toBeGreaterThan(0);
    for (const item of body.items) {
      expect(item.confirmedCount).not.toBeNull();
      expect(item.presentCount).not.toBeNull();
    }
    expect(body.items.some((item) => (item.confirmedCount ?? 0) > 0)).toBe(true);

    // Floor AND ceiling: a zero would mean the regex matched nothing, not that the page got cheaper.
    const calls = await eventCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(EVENT_LIST_STATEMENT_BUDGET);
  });
});

/** Sum of `calls` over the STORY table since the last reset — filtered, never a total. */
async function storyCalls(): Promise<number> {
  const [measured] = await adminSql<{ calls: number }[]>`
    select coalesce(sum(calls), 0)::int as calls
      from pg_stat_statements
     where query ~ ${STORY_TABLES_PATTERN}`;
  return measured?.calls ?? 0;
}

describe('GET /v1/communities — the community list query budget (05-01)', () => {
  it(`costs at most ${COMMUNITY_LIST_STATEMENT_BUDGET} statement against the community tables`, async () => {
    await adminSql`select pg_stat_statements_reset()`;

    const res = await api.request('/v1/communities?limit=10', {
      headers: { authorization: `Bearer ${token}`, 'x-tenant-host': HOSTS.demo },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { coverAssetId: string | null }[] };
    // Guard against the budget passing vacuously on an empty list, and against it passing on a page
    // whose covers all happened to be null — the hydration join is the thing under measurement.
    expect(body.items.length).toBeGreaterThan(0);
    expect(body.items.some((item) => item.coverAssetId !== null)).toBe(true);

    // BIDIRECTIONAL, for the same reason the feed budgets are: a zero here would mean the regex
    // matched nothing (a table renamed, pg_stat_statements not loaded), not that the page got
    // cheaper. The floor is what stops an empty measurement passing at zero.
    const calls = await communityCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(COMMUNITY_LIST_STATEMENT_BUDGET);
  });

  it(`05.1 / D-91: the ARCHIVED list (status=archived) also costs at most ${COMMUNITY_LIST_STATEMENT_BUDGET} statement, covers hydrated`, async () => {
    // The archived branch has NO dedicated index, by decision (D-91): the set is small and only
    // managers read it. What it may not do is cost more than one statement — its cover ladder comes
    // from the same `communityProjection` join, and its cursor key rides the same row.
    await adminSql`select pg_stat_statements_reset()`;

    const res = await api.request('/v1/communities?status=archived&limit=10', {
      headers: { authorization: `Bearer ${adminToken}`, 'x-tenant-host': HOSTS.demo },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: { coverAssetId: string | null; status: string }[];
    };
    // The seed's archived community carries a cover (`scripts/seed.ts`, `coverIndex: 0`), so this
    // page is non-empty AND runs the hydration join — the budget cannot pass vacuously.
    expect(body.items.length).toBeGreaterThan(0);
    expect(body.items.every((item) => item.status === 'archived')).toBe(true);
    expect(body.items.some((item) => item.coverAssetId !== null)).toBe(true);

    const calls = await communityCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(COMMUNITY_LIST_STATEMENT_BUDGET);
  });
});

describe('GET /v1/stories — the strip query budget (05-05, Pitfall 11)', () => {
  it(`costs at most ${STORY_LIST_STATEMENT_BUDGET} statement against the story tables`, async () => {
    await adminSql`select pg_stat_statements_reset()`;

    const res = await api.request('/v1/stories?limit=10', {
      headers: { authorization: `Bearer ${token}`, 'x-tenant-host': HOSTS.demo },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: {
        mediaAssetId: string;
        mediaVariantWidths: number[];
        viewerLiked: boolean;
        viewerSeen: boolean;
      }[];
    };
    // Guard against the budget passing vacuously on an empty strip, and against it passing on a
    // page whose ladders all happened to be empty — the hydration join is the thing under
    // measurement, so a circle that really needs a thumbnail has to be on the page.
    expect(body.items.length).toBeGreaterThan(0);
    expect(body.items.some((item) => item.mediaVariantWidths.length > 0)).toBe(true);
    // `viewerLiked` is in the same statement or it is an N+1; a page where the field is missing
    // entirely would satisfy the count while having stopped being answered.
    expect(body.items.every((item) => typeof item.viewerLiked === 'boolean')).toBe(true);
    // 05.2-10 (HIGHLIGHT-06): `viewer_seen` — the tenant ring — RIDES THE SAME STATEMENT, as one more
    // `exists` column of `storyProjection` over `story_views_uq`. The ceiling below stays 1, and a
    // statement that read `story_views` on its own (a second round trip for the ring) is refused
    // explicitly, because the `stories` regex would not count it.
    expect(body.items.every((item) => typeof item.viewerSeen === 'boolean')).toBe(true);

    // BIDIRECTIONAL, for the same reason every budget above is: a zero here would mean the regex
    // matched nothing (the table renamed, pg_stat_statements not loaded), not that the strip got
    // cheaper. The floor is what stops an empty measurement passing at zero (B-WR-06).
    const calls = await storyCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(STORY_LIST_STATEMENT_BUDGET);
    // Read AFTER the ceiling, so this measurement can never be counted by it.
    const [separateViewReads] = await adminSql<{ calls: number }[]>`
      select coalesce(sum(calls), 0)::int as calls
        from pg_stat_statements
       where query ~ 'story_views' and query !~ 'stories'`;
    expect(separateViewReads?.calls ?? 0).toBe(0);
  });
});

/** Sum of `calls` over the story AND highlight tables since the last reset — filtered, never a total. */
async function storyHighlightCalls(): Promise<number> {
  const [measured] = await adminSql<{ calls: number }[]>`
    select coalesce(sum(calls), 0)::int as calls
      from pg_stat_statements
     where query ~ ${STORY_HIGHLIGHT_TABLES_PATTERN}`;
  return measured?.calls ?? 0;
}

describe('GET /v1/stories/highlights — the row read budget (05.2)', () => {
  it(`costs exactly ${STORY_HIGHLIGHT_ROW_STATEMENT_BUDGET} statement against the story tables, covers and counts included`, async () => {
    await adminSql`select pg_stat_statements_reset()`;

    const res = await api.request('/v1/stories/highlights', {
      headers: { authorization: `Bearer ${token}`, 'x-tenant-host': HOSTS.demo },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: { coverAssetId: string | null; itemCount: number }[];
    };
    // Guard against a vacuous pass: the seeded `Bastidores` is on the member's row with an automatic
    // image cover, so the cover lateral and the count really ran.
    expect(body.items.length).toBeGreaterThan(0);
    expect(body.items.some((item) => item.coverAssetId !== null)).toBe(true);
    expect(body.items.every((item) => item.itemCount > 0)).toBe(true);

    // Ceiling AND floor, as the strip case: a zero would mean the regex matched nothing.
    const calls = await storyHighlightCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBe(STORY_HIGHLIGHT_ROW_STATEMENT_BUDGET);
  });
});

describe('the post page — the detail query budget (04-03, criterion 4)', () => {
  it(`costs at most ${FEED_DETAIL_STATEMENT_BUDGET} statements for the post plus its comments`, async () => {
    await adminSql`select pg_stat_statements_reset()`;

    const headers = { authorization: `Bearer ${token}`, 'x-tenant-host': HOSTS.demo };
    const post = await api.request(`/v1/feed/posts/${detailPostId}`, { headers });
    expect(post.status).toBe(200);
    const list = await api.request(`/v1/feed/posts/${detailPostId}/comments?limit=10`, { headers });
    expect(list.status).toBe(200);

    // Guard against the budget passing vacuously on a post with no thread on it.
    const body = (await list.json()) as { items: { replyCount: number }[] };
    expect(body.items.length).toBe(10);
    expect(body.items.some((c) => c.replyCount > 0)).toBe(true);

    // Bidirectional, same reason as the list budget: a zero here would mean the regex matched
    // nothing, not that the post page got cheaper.
    const calls = await feedCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(FEED_DETAIL_STATEMENT_BUDGET);
  });

  it(`a "ver respostas" tap costs at most ${FEED_REPLIES_STATEMENT_BUDGET} statement`, async () => {
    await adminSql`select pg_stat_statements_reset()`;

    const res = await api.request(`/v1/feed/comments/${detailRootId}/replies`, {
      headers: { authorization: `Bearer ${token}`, 'x-tenant-host': HOSTS.demo },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: unknown[] };
    expect(body.items.length).toBe(5);

    // Bidirectional: a vacuous measurement is a failure, not a free pass.
    const calls = await feedCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(FEED_REPLIES_STATEMENT_BUDGET);
  });
});

/**
 * `GET /v1/feed?media=video` (05.3-02, REELS-03): EXACTLY one statement against the feed tables. The
 * ready-video narrowing is an `exists` probe appended to the SAME keyset statement Início runs
 * (`READY_VIDEO_POST`), never a second query that filters the page afterwards — a per-post "is the
 * video ready?" lookup would be the N+1 the Reels pager pays on every swipe.
 */
// biome-ignore lint/suspicious/noExportsInTest: colocated with the only assertion that proves it
export const REELS_LIST_STATEMENT_BUDGET = 1;

/**
 * `GET /v1/feed/video-communities` (05.3-02, REELS-04): EXACTLY one statement — the active
 * communities AND the per-community "holds a ready video" `exists` in the statement the rows come
 * from. It is counted twice, once over the feed tables and once over the community tables, because
 * it reads both: a lookup per community on either side would move one of the two numbers.
 */
// biome-ignore lint/suspicious/noExportsInTest: colocated with the only assertion that proves it
export const REELS_LANES_STATEMENT_BUDGET = 1;

describe('Reels — the video list and the lanes query budgets (05.3-02)', () => {
  /** A fresh demo community holding one READY video post, so neither read is measured empty. */
  const fixture = { communityId: '', postId: '', assetId: '' };

  beforeAll(async () => {
    const [author] = await adminSql<{ id: string }[]>`
      select u.id from public.users u
        join public.memberships m on m.user_id = u.id
       where m.tenant_id = ${tenantId}::uuid and m.role = 'admin_tenant' limit 1`;
    const [community] = await adminSql<{ id: string }[]>`
      insert into public.communities (tenant_id, created_by_user_id, name, slug)
      values (${tenantId}::uuid, ${author?.id ?? null}::uuid, 'Orcamento de consultas reels',
              ${`orcamento-reels-${Date.now()}`})
      returning id`;
    const [asset] = await adminSql<{ id: string }[]>`
      insert into public.media_assets
        (tenant_id, owner_user_id, kind, purpose, status, provider, provider_asset_id, playback_id,
         mime, bytes, width, height, duration_seconds, aspect_ratio, filename, ready_at)
      values (${tenantId}::uuid, ${author?.id ?? null}::uuid, 'video', 'post', 'ready', 'fake',
              ${`fake-budget-${crypto.randomUUID()}`}, ${`pb-budget-${crypto.randomUUID()}`},
              'video/mp4', 1048576, 1080, 1920, 15, '9:16', 'orcamento.mp4', now())
      returning id`;
    const [post] = await adminSql<{ id: string }[]>`
      insert into public.feed_posts (tenant_id, author_user_id, caption, media_kind, community_id)
      values (${tenantId}::uuid, ${author?.id ?? null}::uuid, 'Orcamento de consultas reels',
              'video', ${community?.id ?? null}::uuid)
      returning id`;
    await adminSql`
      insert into public.feed_post_media
        (tenant_id, post_id, post_media_kind, media_asset_id, kind, position)
      values (${tenantId}::uuid, ${post?.id ?? null}::uuid, 'video', ${asset?.id ?? null}::uuid,
              'video', 0)`;
    fixture.communityId = community?.id ?? '';
    fixture.postId = post?.id ?? '';
    fixture.assetId = asset?.id ?? '';
  });

  afterAll(async () => {
    // Post first (`feed_posts.community_id` has no cascade), then its container and its asset.
    if (fixture.postId)
      await adminSql`delete from public.feed_posts where id = ${fixture.postId}::uuid`;
    if (fixture.communityId) {
      await adminSql`delete from public.communities where id = ${fixture.communityId}::uuid`;
    }
    if (fixture.assetId) {
      await adminSql`delete from public.media_assets where id = ${fixture.assetId}::uuid`;
    }
  });

  it(`GET /v1/feed?media=video costs exactly ${REELS_LIST_STATEMENT_BUDGET} statement against the feed tables`, async () => {
    await adminSql`select pg_stat_statements_reset()`;

    const res = await api.request('/v1/feed?media=video&limit=10', {
      headers: { authorization: `Bearer ${token}`, 'x-tenant-host': HOSTS.demo },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { id: string; mediaKind: string }[] };
    // Guard against a vacuous pass: the fixture's ready video is on the page, and only videos are.
    expect(body.items.map((item) => item.id)).toContain(fixture.postId);
    expect(body.items.every((item) => item.mediaKind === 'video')).toBe(true);

    // Floor AND exact: a zero would mean the regex matched nothing, not that the page got cheaper.
    const calls = await feedCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBe(REELS_LIST_STATEMENT_BUDGET);
  });

  it(`GET /v1/feed/video-communities costs exactly ${REELS_LANES_STATEMENT_BUDGET} statement, over the feed AND the community tables`, async () => {
    await adminSql`select pg_stat_statements_reset()`;

    const res = await api.request('/v1/feed/video-communities', {
      headers: { authorization: `Bearer ${token}`, 'x-tenant-host': HOSTS.demo },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { id: string }[] };
    // Guard against a vacuous pass: the fixture community is a lane, so the `exists` really ran.
    expect(body.items.map((item) => item.id)).toContain(fixture.communityId);

    const feed = await feedCalls();
    expect(feed).toBeGreaterThan(0);
    expect(feed).toBe(REELS_LANES_STATEMENT_BUDGET);
    const community = await communityCalls();
    expect(community).toBeGreaterThan(0);
    expect(community).toBe(REELS_LANES_STATEMENT_BUDGET);
  });
});

/**
 * 09-04 (EXPL-02, SOCIAL-10, T-09-11) — `GET /v1/feed?scope=explorar` is ONE statement against the
 * feed tables for a member AND for a moderator, with the seam functions (the visible-author set,
 * `social_enabled`) running INSIDE it. The fixture is rede-lab (`social` on): Helena writes the
 * member posts, Alvaro follows her (the seed's graph), and the lab admin is the moderator. Each case
 * asserts the page is non-empty and FULL first, so a budget of 1 cannot be met vacuously by an empty
 * page, and floors the count above zero for the same reason as the cases above.
 */
describe('GET /v1/feed?scope=explorar — the CI query budget (09-04)', () => {
  const CAPTION = 'Orcamento explorar ';
  let labTenantId = '';
  let alvaro = '';
  let labAdmin = '';
  let restoreSocial: () => Promise<void> = async () => {};

  beforeAll(async () => {
    restoreSocial = await withSocialEnabled('lab');
    alvaro = await signInAs('alvaro.pinheiro@rede-lab.local', SEED_PASSWORD);
    labAdmin = await signInAs('admin@rede-lab.local', SEED_PASSWORD);
    const [tenant] = await adminSql<{ id: string }[]>`
      select id from public.tenants where slug = 'rede-lab'`;
    labTenantId = tenant?.id ?? '';
    const [helena] = await adminSql<{ id: string }[]>`
      select u.id from public.users u where u.email = 'helena.kuster@rede-lab.local'`;
    await adminSql`delete from public.feed_posts where caption like ${`${CAPTION}%`}`;
    const base = Date.now();
    for (let i = 0; i < 12; i++) {
      await adminSql`
        insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, created_at)
        values (${labTenantId}::uuid, ${helena?.id ?? null}::uuid, ${`${CAPTION}${i}`}, 'followers',
                ${new Date(base - (12 - i) * 1_000).toISOString()}::timestamptz)`;
    }
  });

  afterAll(async () => {
    await adminSql`delete from public.feed_posts where caption like ${`${CAPTION}%`}`;
    await restoreSocial();
  });

  it(`a member's explorar page costs exactly ${FEED_LIST_STATEMENT_BUDGET} statement against the feed tables`, async () => {
    await adminSql`select pg_stat_statements_reset()`;
    const res = await api.request('/v1/feed?scope=explorar&limit=10', {
      headers: { authorization: `Bearer ${alvaro}`, 'x-tenant-host': HOSTS.lab },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { caption: string }[]; followsAnyone?: boolean };
    // Not vacuous: a FULL page of the followed member's posts, and no empty-state key on it.
    expect(body.items.length).toBe(10);
    expect(body.items.every((item) => item.caption.startsWith(CAPTION))).toBe(true);
    expect(body.followsAnyone).toBeUndefined();

    const calls = await feedCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBe(FEED_LIST_STATEMENT_BUDGET);
  });

  it(`a moderator's explorar page costs exactly ${FEED_LIST_STATEMENT_BUDGET} statement against the feed tables`, async () => {
    await adminSql`select pg_stat_statements_reset()`;
    const res = await api.request('/v1/feed?scope=explorar&limit=10', {
      headers: { authorization: `Bearer ${labAdmin}`, 'x-tenant-host': HOSTS.lab },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: unknown[] };
    expect(body.items.length).toBe(10);

    const calls = await feedCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBe(FEED_LIST_STATEMENT_BUDGET);
  });

  it(`the Reels 'Todos' page (member fragment on the video path) costs exactly ${FEED_LIST_STATEMENT_BUDGET} statement`, async () => {
    await adminSql`select pg_stat_statements_reset()`;
    const res = await api.request('/v1/feed?media=video&limit=10', {
      headers: { authorization: `Bearer ${alvaro}`, 'x-tenant-host': HOSTS.lab },
    });
    expect(res.status).toBe(200);
    const calls = await feedCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBe(FEED_LIST_STATEMENT_BUDGET);
  });
});

/**
 * 10-08 (D-714, D-717, A10, T-10-32) — the Explorar story row is ONE statement per page against the story
 * tables, and one author's group is ONE statement, whatever the number of circles and stories: the seen flag
 * (`story_views`), the author's name and photo and the media ladder ride the statement the circles come from
 * (the feed-table budget of 1 style). Fixture: rede-lab (`social` on, `stories` turned on here): Helena and
 * Marcos write the member stories, Alvaro follows Helena in the seed, Helena follows Marcos, the lab admin is the
 * moderator. Each case asserts a non-empty page first (a budget of 1 cannot pass vacuously on an empty one).
 */
describe('GET /v1/stories/authors — the Explorar story row query budget (10-08)', () => {
  const CAPTION = 'Orcamento autores ';
  let labTenantId = '';
  let alvaro = '';
  let labAdmin = '';
  let helenaMembership = '';
  const assets: string[] = [];
  let restoreSocial: () => Promise<void> = async () => {};
  let restoreStories: () => Promise<void> = async () => {};

  const sweep = async () => {
    await adminSql`delete from public.stories where caption like ${`${CAPTION}%`}`;
    if (assets.length > 0) {
      await adminSql`delete from public.media_assets where id = any (${assets}::uuid[])`;
      assets.length = 0;
    }
  };

  beforeAll(async () => {
    restoreSocial = await withSocialEnabled('lab');
    restoreStories = await withStoriesEnabled('lab');
    alvaro = await signInAs('alvaro.pinheiro@rede-lab.local', SEED_PASSWORD);
    labAdmin = await signInAs('admin@rede-lab.local', SEED_PASSWORD);
    const [tenant] = await adminSql<{ id: string }[]>`
      select id from public.tenants where slug = 'rede-lab'`;
    labTenantId = tenant?.id ?? '';
    await sweep();
    for (const [email, count] of [
      ['helena.kuster@rede-lab.local', 3],
      ['marcos.vinicius@rede-lab.local', 2],
    ] as const) {
      const [author] = await adminSql<{ id: string }[]>`
        select u.id from public.users u where u.email = ${email}`;
      for (let i = 0; i < count; i++) {
        const [asset] = await adminSql<{ id: string }[]>`
          insert into public.media_assets (tenant_id, owner_user_id, kind, purpose, status, provider, mime, bytes, variant_widths)
          values (${labTenantId}::uuid, ${author?.id ?? null}::uuid, 'image', 'story', 'ready', 'supabase', 'image/webp', 1024, '{640,1080}'::int[])
          returning id`;
        assets.push(asset?.id ?? '');
        await adminSql`
          insert into public.stories (tenant_id, author_user_id, media_asset_id, media_kind, caption, visibility, published_at, expires_at)
          values (${labTenantId}::uuid, ${author?.id ?? null}::uuid, ${asset?.id ?? null}::uuid, 'image',
                  ${`${CAPTION}${email}-${i}`}, 'followers', now() - ${i * 60 + 60} * interval '1 second', now() + interval '23 hours')`;
      }
    }
    const [helena] = await adminSql<{ id: string }[]>`
      select m.id from public.memberships m join public.users u on u.id = m.user_id
       where m.tenant_id = ${labTenantId}::uuid and u.email = 'helena.kuster@rede-lab.local'`;
    helenaMembership = helena?.id ?? '';
  });

  afterAll(async () => {
    await sweep();
    await restoreStories();
    await restoreSocial();
  });

  const get = (path: string, token: string) =>
    api.request(path, {
      headers: { authorization: `Bearer ${token}`, 'x-tenant-host': HOSTS.lab },
    });

  it(`a member's authors page costs exactly ${STORY_LIST_STATEMENT_BUDGET} statement against the story tables, however many circles`, async () => {
    await adminSql`select pg_stat_statements_reset()`;
    const res = await get('/v1/stories/authors', alvaro);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { storyCount: number }[] };
    // Not vacuous: Helena's circle, with her three stories, is on the page.
    expect(body.items.length).toBeGreaterThan(0);
    expect(body.items.some((item) => item.storyCount === 3)).toBe(true);
    const calls = await storyCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBe(STORY_LIST_STATEMENT_BUDGET);
  });

  it(`a moderator's authors page costs exactly ${STORY_LIST_STATEMENT_BUDGET} statement against the story tables`, async () => {
    await adminSql`select pg_stat_statements_reset()`;
    const res = await get('/v1/stories/authors?limit=1', labAdmin);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: unknown[]; nextCursor: string | null };
    expect(body.items).toHaveLength(1);
    expect(body.nextCursor).not.toBeNull();
    const calls = await storyCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBe(STORY_LIST_STATEMENT_BUDGET);
  });

  it(`one author's group read costs exactly ${STORY_LIST_STATEMENT_BUDGET} statement against the story tables`, async () => {
    await adminSql`select pg_stat_statements_reset()`;
    const res = await get(`/v1/stories/authors/${helenaMembership}`, alvaro);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: { viewerSeen: boolean; mediaVariantWidths: number[] }[];
    };
    expect(body.items).toHaveLength(3);
    expect(body.items.every((item) => item.mediaVariantWidths.length > 0)).toBe(true);
    const calls = await storyCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBe(STORY_LIST_STATEMENT_BUDGET);
    // `story_views` is never read on its own: it rides the statement the stories come from.
    const [separateViewReads] = await adminSql<{ calls: number }[]>`
      select coalesce(sum(calls), 0)::int as calls
        from pg_stat_statements
       where query ~ 'story_views' and query !~ 'stories'`;
    expect(separateViewReads?.calls ?? 0).toBe(0);
  });
});

/**
 * 09-05 (SOCIAL-06, D-469, planning decision 2) — the miss path may cost more statements, the HIT path
 * may not: a follower opening a member post and its first comments pays the same budget as an
 * organization post. The guard is still one statement (`assertPostInteractive`) and the detail read
 * is one; the definers are asked only on a refusal. The fixture is rede-lab: Helena's followers-only
 * post with a thread, Alvaro (who follows her in the seed) as the reader.
 */
describe('the member post page — the detail query budget (09-05)', () => {
  const CAPTION = 'Orcamento post de membro ';
  let labTenantId = '';
  let alvaro = '';
  let memberPostId = '';
  let restoreSocial: () => Promise<void> = async () => {};

  beforeAll(async () => {
    restoreSocial = await withSocialEnabled('lab');
    alvaro = await signInAs('alvaro.pinheiro@rede-lab.local', SEED_PASSWORD);
    const [tenant] = await adminSql<{ id: string }[]>`
      select id from public.tenants where slug = 'rede-lab'`;
    labTenantId = tenant?.id ?? '';
    const [helena] = await adminSql<{ id: string }[]>`
      select u.id from public.users u where u.email = 'helena.kuster@rede-lab.local'`;
    await adminSql`delete from public.feed_posts where caption like ${`${CAPTION}%`}`;
    const [post] = await adminSql<{ id: string }[]>`
      insert into public.feed_posts (tenant_id, author_user_id, caption, visibility)
      values (${labTenantId}::uuid, ${helena?.id ?? null}::uuid, ${`${CAPTION}com conversa`}, 'followers')
      returning id`;
    memberPostId = post?.id ?? '';
    const base = Date.now();
    for (let i = 0; i < 11; i++) {
      await adminSql`
        insert into public.feed_comments (tenant_id, post_id, author_user_id, body, depth, parent_id, parent_depth, created_at)
        values (${labTenantId}::uuid, ${memberPostId}::uuid, ${helena?.id ?? null}::uuid,
                ${`${CAPTION}raiz ${i}`}, 0, null, null,
                ${new Date(base - (12 - i) * 60_000).toISOString()}::timestamptz)`;
    }
    const [root] = await adminSql<{ id: string }[]>`
      insert into public.feed_comments (tenant_id, post_id, author_user_id, body, depth, parent_id, parent_depth, created_at)
      values (${labTenantId}::uuid, ${memberPostId}::uuid, ${helena?.id ?? null}::uuid,
              ${`${CAPTION}raiz com respostas`}, 0, null, null, now())
      returning id`;
    await adminSql`
      insert into public.feed_comments (tenant_id, post_id, author_user_id, body, depth, parent_id, parent_depth, parent_target_kind)
      values (${labTenantId}::uuid, ${memberPostId}::uuid, ${helena?.id ?? null}::uuid,
              ${`${CAPTION}resposta`}, 1, ${root?.id ?? null}::uuid, 0, 'post')`;
  });

  afterAll(async () => {
    await adminSql`delete from public.feed_posts where caption like ${`${CAPTION}%`}`;
    await restoreSocial();
  });

  it(`a follower's detail read plus comment list of a member post costs at most ${FEED_DETAIL_STATEMENT_BUDGET} statements`, async () => {
    await adminSql`select pg_stat_statements_reset()`;
    const headers = { authorization: `Bearer ${alvaro}`, 'x-tenant-host': HOSTS.lab };
    const post = await api.request(`/v1/feed/posts/${memberPostId}`, { headers });
    expect(post.status).toBe(200);
    expect(((await post.json()) as { audience?: string }).audience).toBe('followers');
    const list = await api.request(`/v1/feed/posts/${memberPostId}/comments?limit=10`, {
      headers,
    });
    expect(list.status).toBe(200);

    // Not vacuous: a FULL page with a thread on it.
    const body = (await list.json()) as { items: { replyCount: number }[] };
    expect(body.items.length).toBe(10);
    expect(body.items.some((c) => c.replyCount > 0)).toBe(true);

    const calls = await feedCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(FEED_DETAIL_STATEMENT_BUDGET);
  });

  it(`12.7-05 (PIN-14): the AUTHOR's own pinned post, with canPin and pinned on the answer, still costs at most ${FEED_DETAIL_STATEMENT_BUDGET} statements`, async () => {
    // The author's token. The pin is written through the owner connection (the write route has its own cases).
    const helena = await signInAs('helena.kuster@rede-lab.local', SEED_PASSWORD);
    await adminSql`update public.feed_posts set pinned_at = now() where id = ${memberPostId}::uuid`;
    try {
      await adminSql`select pg_stat_statements_reset()`;
      const headers = { authorization: `Bearer ${helena}`, 'x-tenant-host': HOSTS.lab };
      const post = await api.request(`/v1/feed/posts/${memberPostId}`, { headers });
      expect(post.status).toBe(200);
      // Not vacuous: the two facts ride the answer the budget measured.
      expect(await post.json()).toMatchObject({ canPin: true, pinned: true });
      const list = await api.request(`/v1/feed/posts/${memberPostId}/comments?limit=10`, {
        headers,
      });
      expect(list.status).toBe(200);

      const calls = await feedCalls();
      expect(calls).toBeGreaterThan(0);
      expect(calls).toBeLessThanOrEqual(FEED_DETAIL_STATEMENT_BUDGET);
    } finally {
      await adminSql`update public.feed_posts set pinned_at = null where id = ${memberPostId}::uuid`;
    }
  });
});

/**
 * 12.6-04 (GRID-04, D-909, T-12.6-26; EP-009 to EP-013) — `GET /v1/feed?authorId=` costs at most ONE statement against
 * the feed tables, for a full page of 24, a page of one and an empty page; a refused read (the lock) costs ZERO because
 * the target is resolved from `memberships` before any feed table is read. The budget REUSES `FEED_TABLES_PATTERN`,
 * `feedCalls` (a SUM of `calls`, never a count of rows) and `FEED_LIST_STATEMENT_BUDGET` above, untouched.
 *
 * Fixture: the demo admin authored this file's 12 `Orcamento de consultas` posts, so its own grid is a real page; 14
 * more organization posts make it at least 26, so a `limit=24` page is FULL and has a next cursor. The empty page and
 * the refusal use two throwaway rede-lab members (`social` on for the span, put back).
 */
describe('GET /v1/feed?authorId= — the author grid list query budget (12.6-04)', () => {
  const CAPTION = 'Orcamento grade ';
  const SHARED = 'budget126';
  let adminMembershipId = '';
  const lab = { a: { token: '', membershipId: '' }, b: { token: '', membershipId: '' } };
  let restoreSocial: () => Promise<void> = async () => {};
  let demoTenantId = '';

  const gridAs = (membershipId: string, bearer: string, host: string, extra = '') =>
    api.request(`/v1/feed?authorId=${membershipId}${extra}`, {
      headers: { authorization: `Bearer ${bearer}`, 'x-tenant-host': host },
    });

  beforeAll(async () => {
    await removeIdentitiesByPrefix(SHARED);
    await adminSql`delete from public.feed_posts where caption like ${`${CAPTION}%`}`;
    const [tenant] = await adminSql<{ id: string }[]>`
      select id::text as id from public.tenants where slug = 'rede-demo'`;
    demoTenantId = tenant?.id ?? '';
    const [admin] = await adminSql<{ id: string; user_id: string }[]>`
      select m.id::text as id, m.user_id::text as user_id from public.memberships m
        join public.users u on u.id = m.user_id
       where m.tenant_id = ${demoTenantId}::uuid and u.email = 'admin@rede-demo.local'`;
    adminMembershipId = admin?.id ?? '';
    const base = Date.now() - 3_600_000;
    for (let i = 0; i < 14; i++) {
      await adminSql`
        insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, created_at)
        values (${demoTenantId}::uuid, ${admin?.user_id ?? null}::uuid, ${`${CAPTION}${i}`}, 'tenant',
                ${new Date(base - i * 1_000).toISOString()}::timestamptz)`;
    }

    restoreSocial = await withSocialEnabled('lab');
    for (const key of ['a', 'b'] as const) {
      const identity = await createSharedIdentity({
        prefix: SHARED,
        memberships: [{ host: 'lab' }],
      });
      lab[key].token = await signInAs(identity.email, identity.password);
      const [row] = await adminSql<{ id: string }[]>`
        select m.id::text as id from public.memberships m
          join public.tenants t on t.id = m.tenant_id
         where m.user_id = ${identity.userId}::uuid and t.slug = 'rede-lab'`;
      lab[key].membershipId = row?.id ?? '';
    }
  });

  afterAll(async () => {
    await adminSql`delete from public.feed_posts where caption like ${`${CAPTION}%`}`;
    await removeIdentitiesByPrefix(SHARED);
    await restoreSocial();
  });

  it(`a full page of 24 costs at most ${FEED_LIST_STATEMENT_BUDGET} statement against the feed tables, floor above zero (EP-009, EP-013)`, async () => {
    await adminSql`select pg_stat_statements_reset()`;
    const res = await gridAs(adminMembershipId, adminToken, HOSTS.demo, '&limit=24');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: unknown[]; nextCursor: string | null };
    // Not vacuous: the page is FULL and another post exists, so 24 posts were hydrated by ONE statement.
    expect(body.items.length).toBe(24);
    expect(body.nextCursor).not.toBeNull();

    const calls = await feedCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(FEED_LIST_STATEMENT_BUDGET);
  });

  it(`a page of one costs at most ${FEED_LIST_STATEMENT_BUDGET} statement, floor above zero (EP-009)`, async () => {
    await adminSql`select pg_stat_statements_reset()`;
    const res = await gridAs(adminMembershipId, adminToken, HOSTS.demo, '&limit=1');
    expect(res.status).toBe(200);
    expect(((await res.json()) as { items: unknown[] }).items.length).toBe(1);

    const calls = await feedCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(FEED_LIST_STATEMENT_BUDGET);
  });

  it(`12.7-03 (PIN-14): a full first page of an author with two pins costs at most ${FEED_LIST_STATEMENT_BUDGET} statement against the feed tables, and the cursor page that follows costs at most one, floor above zero`, async () => {
    // Two of the admin's posts are pinned through the owner connection (the later pin first); the page stays full.
    await adminSql`
      update public.feed_posts set pinned_at = now() - interval '60 seconds'
       where caption = ${`${CAPTION}12`}`;
    await adminSql`
      update public.feed_posts set pinned_at = now() - interval '30 seconds'
       where caption = ${`${CAPTION}13`}`;
    try {
      await adminSql`select pg_stat_statements_reset()`;
      const first = await gridAs(adminMembershipId, adminToken, HOSTS.demo, '&limit=24');
      expect(first.status).toBe(200);
      const body = (await first.json()) as {
        items: { id: string; caption: string; pinned?: true }[];
        nextCursor: string | null;
      };
      // Not vacuous: two pinned items lead a FULL page that has a next cursor, all of it from ONE statement.
      expect(body.items.length).toBe(24);
      expect(body.items.map((item) => item.caption).slice(0, 2)).toEqual([
        `${CAPTION}13`,
        `${CAPTION}12`,
      ]);
      expect(body.items.filter((item) => item.pinned === true)).toHaveLength(2);
      expect(body.nextCursor).not.toBeNull();
      const firstCalls = await feedCalls();
      expect(firstCalls).toBeGreaterThan(0);
      expect(firstCalls).toBeLessThanOrEqual(FEED_LIST_STATEMENT_BUDGET);

      await adminSql`select pg_stat_statements_reset()`;
      const next = await gridAs(
        adminMembershipId,
        adminToken,
        HOSTS.demo,
        `&limit=24&cursor=${encodeURIComponent(body.nextCursor ?? '')}`,
      );
      expect(next.status).toBe(200);
      const more = (await next.json()) as { items: { pinned?: true }[] };
      expect(more.items.length).toBeGreaterThan(0);
      expect(more.items.some((item) => item.pinned === true)).toBe(false);
      const nextCalls = await feedCalls();
      expect(nextCalls).toBeGreaterThan(0);
      expect(nextCalls).toBeLessThanOrEqual(FEED_LIST_STATEMENT_BUDGET);
    } finally {
      await adminSql`
        update public.feed_posts set pinned_at = null where caption like ${`${CAPTION}%`}`;
    }
  });

  it(`an empty own grid still costs exactly ${FEED_LIST_STATEMENT_BUDGET} statement, the floor proving it was measured (EP-011)`, async () => {
    await adminSql`select pg_stat_statements_reset()`;
    const res = await gridAs(lab.a.membershipId, lab.a.token, HOSTS.lab, '&limit=24');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items: [], nextCursor: null });

    const calls = await feedCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBe(FEED_LIST_STATEMENT_BUDGET);
  });

  it('a refused read costs ZERO feed statements and an open read exactly one: the target resolution reads `memberships` only (EP-010)', async () => {
    // lab.b does not follow lab.a: the lock.
    await adminSql`select pg_stat_statements_reset()`;
    const refused = await gridAs(lab.a.membershipId, lab.b.token, HOSTS.lab);
    expect(refused.status).toBe(403);
    expect(await feedCalls()).toBe(0);

    // Positive control, same test: the open read of the author's own grid is measured above zero, so the 0 above is
    // the refusal and not a pattern that matches nothing.
    await adminSql`select pg_stat_statements_reset()`;
    const open = await gridAs(lab.a.membershipId, lab.a.token, HOSTS.lab);
    expect(open.status).toBe(200);
    expect(await feedCalls()).toBe(FEED_LIST_STATEMENT_BUDGET);
  });
});

/**
 * 12.6-05 (GRID-04, GRID-14, D-910, T-12.6-33; EP-011 for the count) — `GET /v1/feed/authors/{membershipId}/count` costs at
 * most ONE statement against the feed tables for an author with a page worth of posts and for an empty own grid, with the
 * floor above zero; a refused count (the lock) costs ZERO because the target is resolved from `memberships` before any feed
 * table is read. REUSES `FEED_TABLES_PATTERN`, `feedCalls` and `FEED_LIST_STATEMENT_BUDGET` above, untouched.
 *
 * Fixture: 26 organization posts of the demo admin (a full page of 24 plus two), and two throwaway rede-lab members (`social`
 * on for the span, put back): `a` has no post and `b` does not follow `a`.
 */
describe('GET /v1/feed/authors/{membershipId}/count — the author grid count query budget (12.6-05)', () => {
  const CAPTION = 'Orcamento contagem ';
  const SHARED = 'budget126c';
  let adminMembershipId = '';
  const lab = { a: { token: '', membershipId: '' }, b: { token: '', membershipId: '' } };
  let restoreSocial: () => Promise<void> = async () => {};

  const countAs = (membershipId: string, bearer: string, host: string) =>
    api.request(`/v1/feed/authors/${membershipId}/count`, {
      headers: { authorization: `Bearer ${bearer}`, 'x-tenant-host': host },
    });

  beforeAll(async () => {
    await removeIdentitiesByPrefix(SHARED);
    await adminSql`delete from public.feed_posts where caption like ${`${CAPTION}%`}`;
    const [tenant] = await adminSql<{ id: string }[]>`
      select id::text as id from public.tenants where slug = 'rede-demo'`;
    const demoTenantId = tenant?.id ?? '';
    const [admin] = await adminSql<{ id: string; user_id: string }[]>`
      select m.id::text as id, m.user_id::text as user_id from public.memberships m
        join public.users u on u.id = m.user_id
       where m.tenant_id = ${demoTenantId}::uuid and u.email = 'admin@rede-demo.local'`;
    adminMembershipId = admin?.id ?? '';
    await adminSql`
      insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, created_at)
      select ${demoTenantId}::uuid, ${admin?.user_id ?? null}::uuid, ${CAPTION} || g, 'tenant',
             now() - (g * interval '1 second') - interval '1 hour'
        from generate_series(1, 26) g`;

    restoreSocial = await withSocialEnabled('lab');
    for (const key of ['a', 'b'] as const) {
      const identity = await createSharedIdentity({
        prefix: SHARED,
        memberships: [{ host: 'lab' }],
      });
      lab[key].token = await signInAs(identity.email, identity.password);
      const [row] = await adminSql<{ id: string }[]>`
        select m.id::text as id from public.memberships m
          join public.tenants t on t.id = m.tenant_id
         where m.user_id = ${identity.userId}::uuid and t.slug = 'rede-lab'`;
      lab[key].membershipId = row?.id ?? '';
    }
  });

  afterAll(async () => {
    await adminSql`delete from public.feed_posts where caption like ${`${CAPTION}%`}`;
    await removeIdentitiesByPrefix(SHARED);
    await restoreSocial();
  });

  it(`the count of a grid holding more than a page costs at most ${FEED_LIST_STATEMENT_BUDGET} statement against the feed tables, floor above zero (GRID-04)`, async () => {
    await adminSql`select pg_stat_statements_reset()`;
    const res = await countAs(adminMembershipId, adminToken, HOSTS.demo);
    expect(res.status).toBe(200);
    // Not vacuous: more than one page of posts was counted by that one statement.
    expect(((await res.json()) as { count: number }).count).toBeGreaterThanOrEqual(26);

    const calls = await feedCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(FEED_LIST_STATEMENT_BUDGET);
  });

  it(`12.7-03: the count route is unchanged by pins: still exactly ${FEED_LIST_STATEMENT_BUDGET} statement and the same number (D-920)`, async () => {
    const before = await countAs(adminMembershipId, adminToken, HOSTS.demo);
    const expected = ((await before.json()) as { count: number }).count;
    await adminSql`
      update public.feed_posts set pinned_at = now() where caption in (${`${CAPTION}1`}, ${`${CAPTION}2`})`;
    try {
      await adminSql`select pg_stat_statements_reset()`;
      const res = await countAs(adminMembershipId, adminToken, HOSTS.demo);
      expect(res.status).toBe(200);
      expect(((await res.json()) as { count: number }).count).toBe(expected);
      const calls = await feedCalls();
      expect(calls).toBeGreaterThan(0);
      expect(calls).toBe(FEED_LIST_STATEMENT_BUDGET);
    } finally {
      await adminSql`
        update public.feed_posts set pinned_at = null where caption like ${`${CAPTION}%`}`;
    }
  });

  it(`an empty own grid still costs exactly ${FEED_LIST_STATEMENT_BUDGET} statement, the floor proving it was measured (EP-011)`, async () => {
    await adminSql`select pg_stat_statements_reset()`;
    const res = await countAs(lab.a.membershipId, lab.a.token, HOSTS.lab);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ count: 0 });

    const calls = await feedCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBe(FEED_LIST_STATEMENT_BUDGET);
  });

  it('a refused count costs ZERO feed statements and an open count exactly one: the target resolution reads `memberships` only', async () => {
    // lab.b does not follow lab.a: the lock.
    await adminSql`select pg_stat_statements_reset()`;
    const refused = await countAs(lab.a.membershipId, lab.b.token, HOSTS.lab);
    expect(refused.status).toBe(403);
    expect(await feedCalls()).toBe(0);

    // Positive control, same test: the open count is measured above zero, so the 0 above is the refusal and not a pattern
    // that matches nothing.
    await adminSql`select pg_stat_statements_reset()`;
    const open = await countAs(lab.a.membershipId, lab.a.token, HOSTS.lab);
    expect(open.status).toBe(200);
    expect(await feedCalls()).toBe(FEED_LIST_STATEMENT_BUDGET);
  });
});

/**
 * 12.8-04 (SRCH-03, SRCH-14; D-932, T-12.8-07) — `GET /v1/feed?q=` costs at most ONE statement against the feed tables for
 * every shape of page: a full page, a page of one, a page with zero matches, a cursor page and a moderator's page. The
 * refusals (a term under three characters, the `search_conflict`, the module off) cost ZERO because the 400 and the module
 * 404 are decided before any read. REUSES `FEED_TABLES_PATTERN`, `feedCalls` (a SUM of `calls`, never a count of rows) and
 * `FEED_LIST_STATEMENT_BUDGET` above, untouched, with the floor above zero on every read (a vacuous zero is a failure).
 *
 * The term never appears in `pg_stat_statements`: the statement text is normalised and the needle travels as a bound
 * parameter, so nothing here asserts on text. Plan 12.8-02 pins the plan SHAPE; this pins the statement COUNT. Neither
 * proves wall-clock cost on a hosted project (a row of the owner's ledger).
 *
 * Fixture: 14 organization posts of the demo admin whose captions hold a shared accented word, so a `limit=10` page is full
 * and has a next cursor. The `feed` module is switched off for the demo tenant only inside the refusal case, in a `finally`.
 */
describe('GET /v1/feed?q= — the search list query budget (12.8)', () => {
  const CAPTION = 'Orcamento busca ';
  const RUN = Date.now().toString(36);
  // The captions say `ação<run>`; the term is its upper-cased, accent-stripped form, so the fold is in the statement.
  const WORD = `ação${RUN}`;
  const TERM = `ACAO${RUN.toUpperCase()}`;
  const NOBODY = `ninguem${Date.now().toString(36)}zz`;
  const UNKNOWN_UUID = '99999999-9999-4999-8999-999999999999';

  const searchAs = (term: string, bearer: string, extra = '') =>
    api.request(`/v1/feed?q=${encodeURIComponent(term)}${extra}`, {
      headers: { authorization: `Bearer ${bearer}`, 'x-tenant-host': HOSTS.demo },
    });

  beforeAll(async () => {
    await adminSql`delete from public.feed_posts where caption like ${`${CAPTION}%`}`;
    const [admin] = await adminSql<{ user_id: string }[]>`
      select m.user_id::text as user_id from public.memberships m
        join public.users u on u.id = m.user_id
       where m.tenant_id = ${tenantId}::uuid and u.email = 'admin@rede-demo.local'`;
    const base = Date.now() - 3_600_000;
    for (let i = 0; i < 14; i++) {
      await adminSql`
        insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, created_at)
        values (${tenantId}::uuid, ${admin?.user_id ?? null}::uuid, ${`${CAPTION}${WORD} ${i}`}, 'tenant',
                ${new Date(base - i * 1_000).toISOString()}::timestamptz)`;
    }
  });

  afterAll(async () => {
    await adminSql`delete from public.feed_posts where caption like ${`${CAPTION}%`}`;
  });

  it(`a full page of 10 costs at most ${FEED_LIST_STATEMENT_BUDGET} statement against the feed tables, floor above zero (SRCH-03)`, async () => {
    await adminSql`select pg_stat_statements_reset()`;
    const res = await searchAs(TERM, token, '&limit=10');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: unknown[]; nextCursor: string | null };
    // Not vacuous: the page is FULL and another match exists, so 10 posts were hydrated by ONE statement.
    expect(body.items.length).toBe(10);
    expect(body.nextCursor).not.toBeNull();

    const calls = await feedCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(FEED_LIST_STATEMENT_BUDGET);
  });

  it(`a page of one costs at most ${FEED_LIST_STATEMENT_BUDGET} statement, floor above zero`, async () => {
    await adminSql`select pg_stat_statements_reset()`;
    const res = await searchAs(TERM, token, '&limit=1');
    expect(res.status).toBe(200);
    expect(((await res.json()) as { items: unknown[] }).items.length).toBe(1);

    const calls = await feedCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(FEED_LIST_STATEMENT_BUDGET);
  });

  it(`a page with zero matches costs the same: exactly ${FEED_LIST_STATEMENT_BUDGET} statement, the floor proving it was measured (EDGE-SRCH-03)`, async () => {
    await adminSql`select pg_stat_statements_reset()`;
    const res = await searchAs(NOBODY, token, '&limit=10');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items: [], nextCursor: null });

    const calls = await feedCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBe(FEED_LIST_STATEMENT_BUDGET);
  });

  it(`the cursor page that follows a full page costs at most ${FEED_LIST_STATEMENT_BUDGET} statement, floor above zero`, async () => {
    const first = await searchAs(TERM, token, '&limit=10');
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as {
      items: { id: string }[];
      nextCursor: string | null;
    };
    expect(firstBody.nextCursor).not.toBeNull();

    await adminSql`select pg_stat_statements_reset()`;
    const next = await searchAs(
      TERM,
      token,
      `&limit=10&cursor=${encodeURIComponent(firstBody.nextCursor ?? '')}`,
    );
    expect(next.status).toBe(200);
    const more = (await next.json()) as { items: { id: string }[]; nextCursor: string | null };
    // Not vacuous: the 14 fixture posts leave four for the second page, none of them on the first.
    expect(more.items.length).toBe(4);
    const seen = new Set(firstBody.items.map((item) => item.id));
    expect(more.items.every((item) => !seen.has(item.id))).toBe(true);

    const calls = await feedCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(FEED_LIST_STATEMENT_BUDGET);
  });

  it(`a moderator's page (the removal rider in the statement) costs at most ${FEED_LIST_STATEMENT_BUDGET} statement, floor above zero`, async () => {
    await adminSql`select pg_stat_statements_reset()`;
    const res = await searchAs(TERM, adminToken, '&limit=10');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: unknown[]; nextCursor: string | null };
    expect(body.items.length).toBe(10);
    expect(body.nextCursor).not.toBeNull();

    const calls = await feedCalls();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(FEED_LIST_STATEMENT_BUDGET);
  });

  it('a term under three characters, a search_conflict and the feed module off cost ZERO feed statements, each beside an open read above zero', async () => {
    // The refused short term: the 400 is decided from the query string alone.
    await adminSql`select pg_stat_statements_reset()`;
    const short = await searchAs('ab', token);
    expect(short.status).toBe(400);
    expect(await feedCalls()).toBe(0);

    // The conflict: `q` with `authorId` is decided in the route, before the target is resolved or a table is read.
    await adminSql`select pg_stat_statements_reset()`;
    const conflict = await searchAs(TERM, token, `&authorId=${UNKNOWN_UUID}`);
    expect(conflict.status).toBe(400);
    expect(await feedCalls()).toBe(0);

    // The module off for the demo tenant: the module 404 happens before any read. Restored in a `finally`.
    const [previous] = await adminSql<{ enabled: boolean }[]>`
      select enabled from public.tenant_modules where tenant_id = ${tenantId}::uuid and module_key = 'feed'`;
    const write = async (value: boolean | null) => {
      if (value === null) {
        await adminSql`
          delete from public.tenant_modules where tenant_id = ${tenantId}::uuid and module_key = 'feed'`;
      } else {
        await adminSql`
          insert into public.tenant_modules (tenant_id, module_key, enabled)
          values (${tenantId}::uuid, 'feed', ${value})
          on conflict (tenant_id, module_key) do update set enabled = ${value}, updated_at = now()`;
      }
      moduleFlags.invalidate(tenantId);
    };
    try {
      await write(false);
      await adminSql`select pg_stat_statements_reset()`;
      const off = await searchAs(TERM, token);
      expect(off.status).toBe(404);
      expect(await feedCalls()).toBe(0);
    } finally {
      await write(previous ? previous.enabled : null);
    }

    // Positive control, same test: the open read is measured above zero, so the zeros above are the refusals and not a
    // pattern that matches nothing.
    await adminSql`select pg_stat_statements_reset()`;
    const open = await searchAs(TERM, token, '&limit=10');
    expect(open.status).toBe(200);
    expect(await feedCalls()).toBe(FEED_LIST_STATEMENT_BUDGET);
  });
});
