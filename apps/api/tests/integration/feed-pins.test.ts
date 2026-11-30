import { sqlClient } from '@rede-social/core/db';
import { moduleFlags } from '@rede-social/core/server/modules/flags-cache';
import {
  FEED_MAX_PINNED_POSTS,
  FEED_PIN_LIMIT_REACHED,
  type FeedPost,
  feedPinResultSchema,
  feedPostSchema,
} from '@rede-social/module-feed/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  adminSql,
  api,
  createSharedIdentity,
  HOSTS,
  removeIdentitiesByPrefix,
  SEED_PASSWORD,
  signInAs,
  withCommunitiesEnabled,
  withSocialEnabled,
  withStoreEnabled,
} from './setup';

/**
 * 12.7 (PIN-04 to PIN-10, PIN-17; D-911 to D-917, D-924) against the live local stack and the real seed:
 * `PUT` and `DELETE /v1/feed/posts/{postId}/pin`, the write path of the pinned posts.
 *
 * FIXTURES. Throwaway members of the rede-lab tenant (`createSharedIdentity`), with `social` switched on for the
 * span and put back. Every post carries `PREFIX` and is removed by prefix (a crashed run) beside the identities.
 * The stored pin moment and the edit marker are read through `adminSql` in every case, never through the API: the
 * timestamp never leaves the server. Test ORDER is load-bearing (`fileParallelism: false`, declaration order).
 */

type Envelope = { error: { code: string; message?: string; details?: Record<string, unknown> } };

const PREFIX = 'Teste 12.7 ';
const SHARED = 'pin127';

type Person = { label: string; email: string; token: string; userId: string; membershipId: string };

const people: Record<
  | 'tracer'
  | 'author'
  | 'other'
  | 'admin2'
  | 'burst'
  | 'par1'
  | 'par2'
  | 'same'
  | 'vid'
  | 'cap'
  | 'lock'
  | 'edit'
  | 'pay'
  | 'fan'
  | 'payvid'
  | 'paycap'
  | 'paynosocial',
  Person
> = {
  tracer: blank('tracer'),
  // the author of the limit cases, another member, a SECOND admin_tenant of the lab, the burst author, the two parallel
  // authors, the same-post burst author, and one author each for the video, the communities-off, the locked-community
  // and the side-effect cases.
  author: blank('author'),
  other: blank('other'),
  admin2: blank('admin2'),
  burst: blank('burst'),
  par1: blank('par1'),
  par2: blank('par2'),
  same: blank('same'),
  vid: blank('vid'),
  cap: blank('cap'),
  lock: blank('lock'),
  edit: blank('edit'),
  // plan 12.7-05: the payload facts author, their follower, and one author each for the video, the communities-off and
  // the social-off cases.
  pay: blank('pay'),
  fan: blank('fan'),
  payvid: blank('payvid'),
  paycap: blank('paycap'),
  paynosocial: blank('paynosocial'),
};
const tokens = { labAdmin: '', labSupport: '', demoMember: '' };
let labTenantId = '';
let restoreSocialLab: () => Promise<void> = async () => {};

function blank(label: string): Person {
  return { label, email: '', token: '', userId: '', membershipId: '' };
}

const request = (path: string, token: string, init: RequestInit = {}, host = HOSTS.lab) =>
  api.request(path, {
    ...init,
    headers: {
      'x-tenant-host': host,
      authorization: `Bearer ${token}`,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
  });

const publish = async (token: string, caption: string): Promise<FeedPost> => {
  const res = await request('/v1/feed/posts', token, {
    method: 'POST',
    body: JSON.stringify({ caption }),
  });
  expect(res.status, `publish -> ${await res.clone().text()}`).toBe(201);
  return (await res.json()) as FeedPost;
};

const pin = (postId: string, token: string, host = HOSTS.lab) =>
  request(`/v1/feed/posts/${postId}/pin`, token, { method: 'PUT' }, host);
const unpin = (postId: string, token: string, host = HOSTS.lab) =>
  request(`/v1/feed/posts/${postId}/pin`, token, { method: 'DELETE' }, host);

/** What is stored for a post, read through the admin connection (never through the API). */
async function stored(
  postId: string,
): Promise<{ pinnedAt: string | null; editedAt: string | null }> {
  const [row] = await adminSql<{ pinned_at: string | null; edited_at: string | null }[]>`
    select pinned_at::text as pinned_at, edited_at::text as edited_at
      from public.feed_posts where id = ${postId}::uuid`;
  if (!row) throw new Error(`no post ${postId}`);
  return { pinnedAt: row.pinned_at, editedAt: row.edited_at };
}

/** The marker every video asset this file writes carries (the crash sweep's key for assets). */
const VIDEO_FILENAME = 'pin-12-7.mp4';

async function sweep(): Promise<void> {
  await adminSql`delete from public.feed_posts where caption like ${`${PREFIX}%`}`;
  await adminSql`delete from public.media_assets where filename = ${VIDEO_FILENAME}`;
  const products = adminSql`select id from public.store_products where name like ${`${PREFIX}%`}`;
  await adminSql`delete from public.store_entitlements where product_id in (${products})`;
  await adminSql`delete from public.store_orders where product_id in (${products})`;
  await adminSql`delete from public.store_products where name like ${`${PREFIX}%`}`;
  await adminSql`delete from public.communities where name like ${`${PREFIX}%`}`;
}

async function makePerson(label: keyof typeof people): Promise<void> {
  const person = people[label];
  const identity = await createSharedIdentity({
    prefix: SHARED,
    memberships: [
      {
        host: 'lab',
        displayName: `${PREFIX}${label}`,
        ...(label === 'admin2' ? { role: 'admin_tenant' as const } : {}),
      },
    ],
  });
  person.email = identity.email;
  person.userId = identity.userId;
  person.token = await signInAs(identity.email, SEED_PASSWORD);
  const [row] = await adminSql<{ id: string }[]>`
    select id::text as id from public.memberships
     where tenant_id = ${labTenantId}::uuid and user_id = ${identity.userId}::uuid`;
  if (!row) throw new Error(`no lab membership for ${label}`);
  person.membershipId = row.id;
}

beforeAll(async () => {
  if (!SEED_PASSWORD) throw new Error('SEED_PASSWORD is required (same value as `pnpm db:seed`)');
  restoreSocialLab = await withSocialEnabled('lab');
  await removeIdentitiesByPrefix(SHARED);
  await sweep();
  const [lab] = await adminSql<
    { id: string }[]
  >`select id::text as id from public.tenants where slug = 'rede-lab'`;
  labTenantId = lab?.id ?? '';
  tokens.labAdmin = await signInAs('admin@rede-lab.local', SEED_PASSWORD);
  tokens.labSupport = await signInAs('support@rede-lab.local', SEED_PASSWORD);
  tokens.demoMember = await signInAs('member@rede-demo.local', SEED_PASSWORD);
  for (const label of Object.keys(people) as (keyof typeof people)[]) await makePerson(label);
});

afterAll(async () => {
  await sweep();
  await removeIdentitiesByPrefix(SHARED);
  await restoreSocialLab();
  moduleFlags.invalidate(labTenantId);
  await adminSql.end();
  await sqlClient.end();
});

describe('pin tracer', () => {
  it('1. a MEMBER author pins and unpins their own post; the moment is stored, the edit marker is untouched, a repeat moves nothing', async () => {
    const post = await publish(people.tracer.token, `${PREFIX}post do tracer`);
    expect(await stored(post.id)).toEqual({ pinnedAt: null, editedAt: null });

    const first = await pin(post.id, people.tracer.token);
    expect(first.status, `pin -> ${await first.clone().text()}`).toBe(200);
    const firstBody = feedPinResultSchema.parse(await first.json());
    expect(firstBody).toEqual({ pinned: true });
    const afterPin = await stored(post.id);
    expect(afterPin.pinnedAt).not.toBeNull();
    // PIN-17: pinning never shows "editado".
    expect(afterPin.editedAt).toBeNull();

    // A repeat answers 200 and writes nothing: the stored moment is the same instant.
    const again = await pin(post.id, people.tracer.token);
    expect(again.status).toBe(200);
    expect(feedPinResultSchema.parse(await again.json())).toEqual({ pinned: true });
    expect((await stored(post.id)).pinnedAt).toBe(afterPin.pinnedAt);

    const removed = await unpin(post.id, people.tracer.token);
    expect(removed.status, `unpin -> ${await removed.clone().text()}`).toBe(200);
    expect(feedPinResultSchema.parse(await removed.json())).toEqual({ pinned: false });
    expect(await stored(post.id)).toEqual({ pinnedAt: null, editedAt: null });

    const removedAgain = await unpin(post.id, people.tracer.token);
    expect(removedAgain.status).toBe(200);
    expect(feedPinResultSchema.parse(await removedAgain.json())).toEqual({ pinned: false });
    expect((await stored(post.id)).pinnedAt).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Plan 12.7-02 Task 2: the refusal and concurrency matrix. Declaration order is load-bearing from here on.
// ---------------------------------------------------------------------------------------------------------------------

const UNKNOWN_UUID = '99999999-9999-4999-8999-999999999999';

/** The text of an answer with the per-request id taken out, so two refusals compare byte for byte. */
const bodyText = async (res: Response): Promise<string> =>
  (await res.text()).replace(/"requestId":"[^"]*"/g, '"requestId":"-"');

/** ONE bare 404: status 404, code `NOT_FOUND`, and no `details` at all. Returns the normalised text. */
async function bare404(res: Response, label: string): Promise<string> {
  expect(res.status, label).toBe(404);
  const text = await bodyText(res);
  const body = JSON.parse(text) as Envelope;
  expect(body.error.code, label).toBe('NOT_FOUND');
  expect(body.error.details, label).toBeUndefined();
  return text;
}

/** The typed limit refusal: 400 `VALIDATION_FAILED` and `details` EXACTLY `{ pin: 'limit_reached', limit: 3 }`. */
async function limitRefusal(res: Response, label: string): Promise<void> {
  expect(res.status, label).toBe(400);
  const body = (await res.json()) as Envelope;
  expect(body.error.code, label).toBe('VALIDATION_FAILED');
  expect(body.error.details, label).toEqual({
    pin: FEED_PIN_LIMIT_REACHED,
    limit: FEED_MAX_PINNED_POSTS,
  });
}

async function pinned200(res: Response, label: string, wanted = true): Promise<void> {
  expect(res.status, `${label} -> ${await res.clone().text()}`).toBe(200);
  expect(feedPinResultSchema.parse(await res.json())).toEqual({ pinned: wanted });
}

/** A plain text member post written straight into the table (the audience `followers`), so no publish limiter is in play. */
async function textPost(
  authorUserId: string,
  caption: string,
  createdAt?: string,
): Promise<string> {
  const [row] = await adminSql<{ id: string }[]>`
    insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, created_at)
    values (${labTenantId}::uuid, ${authorUserId}::uuid, ${caption}, 'followers',
            coalesce(${createdAt ?? null}::timestamptz, now()))
    returning id::text as id`;
  return row?.id ?? '';
}

async function pinnedCountOf(authorUserId: string): Promise<number> {
  const [row] = await adminSql<{ n: number }[]>`
    select count(*)::int as n from public.feed_posts
     where author_user_id = ${authorUserId}::uuid and caption like ${`${PREFIX}%`}
       and pinned_at is not null and deleted_at is null`;
  return row?.n ?? -1;
}

/** Turns a lab module on or off for a span (the way `withModuleEnabled` does) and returns the way back. */
async function setLabModule(key: string, enabled: boolean): Promise<() => Promise<void>> {
  const [previous] = await adminSql<{ enabled: boolean }[]>`
    select enabled from public.tenant_modules
     where tenant_id = ${labTenantId}::uuid and module_key = ${key}`;
  const write = async (value: boolean | null) => {
    if (value === null) {
      await adminSql`
        delete from public.tenant_modules
         where tenant_id = ${labTenantId}::uuid and module_key = ${key}`;
    } else {
      await adminSql`
        insert into public.tenant_modules (tenant_id, module_key, enabled)
        values (${labTenantId}::uuid, ${key}, ${value})
        on conflict (tenant_id, module_key) do update set enabled = ${value}, updated_at = now()`;
    }
    moduleFlags.invalidate(labTenantId);
  };
  await write(enabled);
  return () => write(previous ? previous.enabled : null);
}

describe('pin authorization', () => {
  it('1. D-912, PIN-06: a second admin_tenant cannot pin or unpin a colleague’s organization post; the admin who wrote it can', async () => {
    const post = await publish(tokens.labAdmin, `${PREFIX}org do admin`);
    // The other admin: the SAME bare 404 on both routes, nothing stored.
    await bare404(await pin(post.id, people.admin2.token), 'second admin pins');
    await bare404(await unpin(post.id, people.admin2.token), 'second admin unpins');
    expect((await stored(post.id)).pinnedAt).toBeNull();

    // Positive control, same test: the author pins and unpins their own organization post.
    await pinned200(await pin(post.id, tokens.labAdmin), 'admin pins own');
    const moment = (await stored(post.id)).pinnedAt;
    expect(moment).not.toBeNull();
    // The second admin cannot take it down either, and the moment is unchanged.
    await bare404(await unpin(post.id, people.admin2.token), 'second admin unpins a pinned post');
    expect((await stored(post.id)).pinnedAt).toBe(moment);
    await pinned200(await unpin(post.id, tokens.labAdmin), 'admin unpins own', false);
    expect((await stored(post.id)).pinnedAt).toBeNull();
  });

  it('2. D-912: the lab admin on a MEMBER’s post, another member on it, an unknown id, a deleted post and another tenant’s id are ONE bare 404', async () => {
    const memberPost = await textPost(people.author.userId, `${PREFIX}post da autora`);
    const deleted = await textPost(people.author.userId, `${PREFIX}post apagado`);
    expect(
      (await request(`/v1/feed/posts/${deleted}`, people.author.token, { method: 'DELETE' }))
        .status,
    ).toBe(200);
    // Another tenant's post (the demo tenant), written directly: the lab lane cannot see it.
    const [demo] = await adminSql<{ tenant_id: string; user_id: string }[]>`
      select m.tenant_id::text as tenant_id, m.user_id::text as user_id
        from public.memberships m join public.users u on u.id = m.user_id
       where u.email = 'member@rede-demo.local'`;
    if (!demo) throw new Error('no demo member');
    const [foreign] = await adminSql<{ id: string }[]>`
      insert into public.feed_posts (tenant_id, author_user_id, caption, visibility)
      values (${demo.tenant_id}::uuid, ${demo.user_id}::uuid, ${`${PREFIX}post da demo`}, 'tenant')
      returning id::text as id`;
    const foreignId = foreign?.id ?? '';

    const texts: string[] = [];
    for (const [who, token] of [
      ['lab admin', tokens.labAdmin],
      ['another member', people.other.token],
    ] as const) {
      texts.push(await bare404(await pin(memberPost, token), `${who} pins a member post`));
      texts.push(await bare404(await unpin(memberPost, token), `${who} unpins a member post`));
    }
    for (const [what, id] of [
      ['unknown', UNKNOWN_UUID],
      ['deleted', deleted],
      ['another tenant', foreignId],
    ] as const) {
      texts.push(await bare404(await pin(id, people.author.token), `pin ${what}`));
      texts.push(await bare404(await unpin(id, people.author.token), `unpin ${what}`));
    }
    // Every refusal reads exactly the same, byte for byte: nothing tells the reason apart.
    expect(new Set(texts).size).toBe(1);
    expect((await stored(memberPost)).pinnedAt).toBeNull();
    expect((await stored(foreignId)).pinnedAt).toBeNull();

    // Positive control: the author pins and unpins that member post.
    await pinned200(await pin(memberPost, people.author.token), 'author pins own member post');
    await pinned200(await unpin(memberPost, people.author.token), 'author unpins', false);
  });

  it('3. D-914, PIN-09: a support user and a member while social is off get 403 on both routes; an anonymous call gets 401', async () => {
    const post = await textPost(people.other.userId, `${PREFIX}post da outra`);
    for (const route of [pin, unpin]) {
      const res = await route(post, tokens.labSupport);
      expect(res.status, 'support').toBe(403);
    }
    const restore = await setLabModule('social', false);
    try {
      for (const route of [pin, unpin]) {
        const res = await route(post, people.other.token);
        expect(res.status, 'member with social off').toBe(403);
      }
    } finally {
      await restore();
    }
    // Back on: the same member pins their own post.
    await pinned200(await pin(post, people.other.token), 'member with social on');
    await pinned200(await unpin(post, people.other.token), 'member unpins', false);

    for (const method of ['PUT', 'DELETE']) {
      const res = await api.request(`/v1/feed/posts/${post}/pin`, {
        method,
        headers: { 'x-tenant-host': HOSTS.lab },
      });
      expect(res.status, `anonymous ${method}`).toBe(401);
    }
    expect((await stored(post)).pinnedAt).toBeNull();
  });
});

describe('pin limit', () => {
  it('1. D-915, D-916, PIN-07: three pins, the fourth is the typed refusal; re-pinning at the limit is 200 and a slot freed lets the fourth in', async () => {
    const posts: string[] = [];
    for (let n = 1; n <= 5; n += 1) {
      posts.push(await textPost(people.author.userId, `${PREFIX}limite ${n}`));
    }
    const [p1, p2, p3, p4, p5] = posts as [string, string, string, string, string];
    for (const id of [p1, p2, p3]) await pinned200(await pin(id, people.author.token), 'pin');
    const moments = await Promise.all([p1, p2, p3].map(async (id) => (await stored(id)).pinnedAt));
    expect(moments.every((m) => m !== null)).toBe(true);

    await limitRefusal(await pin(p4, people.author.token), 'fourth pin');
    // Nothing changed: the fourth is unpinned and the first three kept their moments, nothing was unpinned.
    expect((await stored(p4)).pinnedAt).toBeNull();
    expect(await Promise.all([p1, p2, p3].map(async (id) => (await stored(id)).pinnedAt))).toEqual(
      moments,
    );

    // Re-pinning an already pinned post AT the limit answers 200 and moves nothing (idempotence comes first).
    await pinned200(await pin(p1, people.author.token), 're-pin at the limit');
    expect((await stored(p1)).pinnedAt).toBe(moments[0]);

    // Unpinning one frees a slot for the fourth.
    await pinned200(await unpin(p2, people.author.token), 'unpin', false);
    await pinned200(await pin(p4, people.author.token), 'fourth after the slot freed');
    await limitRefusal(await pin(p5, people.author.token), 'the limit again');

    // A pinned post the author deletes frees its slot with no other step.
    expect(
      (await request(`/v1/feed/posts/${p4}`, people.author.token, { method: 'DELETE' })).status,
    ).toBe(200);
    await pinned200(await pin(p5, people.author.token), 'after the delete');
    expect(await pinnedCountOf(people.author.userId)).toBe(3);

    // Another member's pins and the admin's never count against the author: `other` fills three of their own and the
    // admin pins an organization post, and the author's count did not move.
    const others: string[] = [];
    for (let n = 1; n <= 3; n += 1)
      others.push(await textPost(people.other.userId, `${PREFIX}outra ${n}`));
    for (const id of others) await pinned200(await pin(id, people.other.token), 'other pins');
    const org = await publish(tokens.labAdmin, `${PREFIX}org fixado`);
    await pinned200(await pin(org.id, tokens.labAdmin), 'admin pins');
    expect(await pinnedCountOf(people.author.userId)).toBe(3);
    await pinned200(await unpin(org.id, tokens.labAdmin), 'admin unpins', false);
  });

  it('2. D-915, PIN-07: six parallel pins by one author leave exactly 3 stored pins, 3 answers 200 and 3 limit refusals; two authors in parallel never block each other', async () => {
    const posts: string[] = [];
    for (let n = 1; n <= 6; n += 1)
      posts.push(await textPost(people.burst.userId, `${PREFIX}rajada ${n}`));
    const results = await Promise.all(posts.map((id) => pin(id, people.burst.token)));
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 200, 200, 400, 400, 400]);
    for (const res of results.filter((r) => r.status === 400))
      await limitRefusal(res, 'burst refusal');
    expect(await pinnedCountOf(people.burst.userId)).toBe(3);

    // Two different authors, three posts each, all six in parallel: all succeed (the lock is per author).
    const mine: string[] = [];
    const theirs: string[] = [];
    for (let n = 1; n <= 3; n += 1) {
      mine.push(await textPost(people.par1.userId, `${PREFIX}paralela um ${n}`));
      theirs.push(await textPost(people.par2.userId, `${PREFIX}paralela dois ${n}`));
    }
    const both = await Promise.all([
      ...mine.map((id) => pin(id, people.par1.token)),
      ...theirs.map((id) => pin(id, people.par2.token)),
    ]);
    expect(both.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200]);
    expect(await pinnedCountOf(people.par1.userId)).toBe(3);
    expect(await pinnedCountOf(people.par2.userId)).toBe(3);
  });

  it('3. PIN-04: three parallel pins of the SAME post all answer 200 and leave one stored moment', async () => {
    const id = await textPost(people.same.userId, `${PREFIX}mesmo post`);
    const results = await Promise.all([1, 2, 3].map(() => pin(id, people.same.token)));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await pinnedCountOf(people.same.userId)).toBe(1);
    expect((await stored(id)).pinnedAt).not.toBeNull();
  });
});

type VideoStatus = 'pending' | 'processing' | 'ready' | 'failed';

/** A video post written straight into the tables (the `fake` provider posture), so the asset status is the one the case needs. */
async function videoPost(
  authorUserId: string,
  caption: string,
  status: VideoStatus,
): Promise<{ postId: string; assetId: string }> {
  const ready = status === 'ready';
  const [asset] = await adminSql<{ id: string }[]>`
    insert into public.media_assets
      (tenant_id, owner_user_id, kind, purpose, status, provider, provider_asset_id, playback_id,
       mime, bytes, width, height, duration_seconds, aspect_ratio, filename, ready_at)
    values (${labTenantId}::uuid, ${authorUserId}::uuid, 'video', 'post', ${status}, 'fake',
            ${`fake-${crypto.randomUUID()}`}, ${ready ? `pb-${crypto.randomUUID()}` : null},
            'video/mp4', 1048576, 1080, 1920, ${ready ? 15 : null}, '9:16', ${VIDEO_FILENAME},
            ${ready ? adminSql`now()` : null})
    returning id::text as id`;
  const assetId = asset?.id ?? '';
  const [post] = await adminSql<{ id: string }[]>`
    insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, media_kind)
    values (${labTenantId}::uuid, ${authorUserId}::uuid, ${caption}, 'followers', 'video')
    returning id::text as id`;
  const postId = post?.id ?? '';
  await adminSql`
    insert into public.feed_post_media
      (tenant_id, post_id, post_media_kind, media_asset_id, kind, position)
    values (${labTenantId}::uuid, ${postId}::uuid, 'video', ${assetId}::uuid, 'video', 0)`;
  return { postId, assetId };
}

describe('pin eligibility', () => {
  it('1. D-917, PIN-08: a video still processing or failed is the bare 404 to a NEW pin and succeeds once the asset is ready', async () => {
    const processing = await videoPost(
      people.vid.userId,
      `${PREFIX}vídeo processando`,
      'processing',
    );
    const failed = await videoPost(people.vid.userId, `${PREFIX}vídeo falhou`, 'failed');
    await bare404(await pin(processing.postId, people.vid.token), 'processing video');
    await bare404(await pin(failed.postId, people.vid.token), 'failed video');
    expect((await stored(processing.postId)).pinnedAt).toBeNull();

    await adminSql`
      update public.media_assets
         set status = 'ready', playback_id = ${`pb-${crypto.randomUUID()}`}, duration_seconds = 15, ready_at = now()
       where id = ${processing.assetId}::uuid`;
    await pinned200(await pin(processing.postId, people.vid.token), 'ready video');
    expect((await stored(processing.postId)).pinnedAt).not.toBeNull();
    await pinned200(await unpin(processing.postId, people.vid.token), 'unpin', false);
  });

  it('2. D-917: a community post while `communities` is off is the bare 404 to a new pin; with it on the same post pins', async () => {
    const restoreCommunities = await withCommunitiesEnabled('lab');
    try {
      const created = await request('/v1/communities', tokens.labAdmin, {
        method: 'POST',
        body: JSON.stringify({ name: `${PREFIX}comunidade da org` }),
      });
      expect(created.status, `community -> ${await created.clone().text()}`).toBe(201);
      const communityId = ((await created.json()) as { id: string }).id;
      const [row] = await adminSql<{ id: string }[]>`
        insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, community_id)
        values (${labTenantId}::uuid, ${people.cap.userId}::uuid, ${`${PREFIX}post na comunidade`}, 'tenant',
                ${communityId}::uuid)
        returning id::text as id`;
      const postId = row?.id ?? '';

      // Positive control: communities ON, an open organization community, the post is pinnable.
      await pinned200(await pin(postId, people.cap.token), 'communities on');
      await pinned200(await unpin(postId, people.cap.token), 'unpin', false);

      const restoreOff = await setLabModule('communities', false);
      try {
        await bare404(await pin(postId, people.cap.token), 'communities off');
        expect((await stored(postId)).pinnedAt).toBeNull();
      } finally {
        await restoreOff();
      }
    } finally {
      await restoreCommunities();
      moduleFlags.invalidate(labTenantId);
    }
  });

  // The community holds ONE post, so it is the sample the restrictive community gate keeps visible: that is the only
  // locked-community post the author can still unpin. Any other post of a locked community is hidden from its author
  // (bare 404 on the unpin) and this case cannot show that; it is a known edge recorded in docs/DEPLOY.md.
  it('3. A-UI-14: a pinned post in a community locked for its author is not pinnable, not counted, and (the sample post) may still be unpinned', async () => {
    const restoreStore = await withStoreEnabled('lab');
    const restoreCommunities = await withCommunitiesEnabled('lab');
    try {
      const created = await request('/v1/communities', tokens.labAdmin, {
        method: 'POST',
        body: JSON.stringify({ name: `${PREFIX}comunidade trancada` }),
      });
      expect(created.status, `community -> ${await created.clone().text()}`).toBe(201);
      const communityId = ((await created.json()) as { id: string }).id;
      const [row] = await adminSql<{ id: string }[]>`
        insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, community_id)
        values (${labTenantId}::uuid, ${people.lock.userId}::uuid, ${`${PREFIX}post na trancada`}, 'tenant',
                ${communityId}::uuid)
        returning id::text as id`;
      const lockedId = row?.id ?? '';
      // Open while no product holds the community: pinnable (positive control for the lock below).
      await pinned200(await pin(lockedId, people.lock.token), 'pin while open');

      // A product behind the community locks it for an author who holds no entitlement.
      const product = await request('/v1/store/products', tokens.labAdmin, {
        method: 'POST',
        body: JSON.stringify({
          name: `${PREFIX}produto trancado`,
          priceCents: 1990,
          communityIds: [communityId],
        }),
      });
      expect(product.status, `product -> ${await product.clone().text()}`).toBe(201);

      // Two ordinary pins plus the locked pinned one: the locked one is not listed on the grid, so it holds no slot and
      // a third ordinary pin still fits; only then is the limit reached.
      const ordinary: string[] = [];
      for (let n = 1; n <= 4; n += 1)
        ordinary.push(await textPost(people.lock.userId, `${PREFIX}normal ${n}`));
      const [o1, o2, o3, o4] = ordinary as [string, string, string, string];
      await pinned200(await pin(o1, people.lock.token), 'first ordinary');
      await pinned200(await pin(o2, people.lock.token), 'second ordinary');
      await pinned200(
        await pin(o3, people.lock.token),
        'third ordinary: the locked pin holds no slot',
      );
      await limitRefusal(await pin(o4, people.lock.token), 'fourth ordinary');
      expect(await pinnedCountOf(people.lock.userId)).toBe(4);

      // The unpin is allowed whenever the post is pinned; a NEW pin on it is the bare 404.
      await pinned200(await unpin(lockedId, people.lock.token), 'unpin a locked post', false);
      expect((await stored(lockedId)).pinnedAt).toBeNull();
      await pinned200(await unpin(o3, people.lock.token), 'free a slot', false);
      await bare404(await pin(lockedId, people.lock.token), 'new pin on a locked post');

      // Set directly (as when access went away after the pin): it still holds no slot.
      await adminSql`update public.feed_posts set pinned_at = now() where id = ${lockedId}::uuid`;
      await pinned200(
        await pin(o3, people.lock.token),
        'a slot is free with the locked pin stored',
      );
      await pinned200(
        await unpin(lockedId, people.lock.token),
        'unpin the stored locked pin',
        false,
      );
      expect((await stored(lockedId)).pinnedAt).toBeNull();
    } finally {
      await restoreCommunities();
      await restoreStore();
      moduleFlags.invalidate(labTenantId);
    }
  });
});

describe('pin side effects', () => {
  it('1. D-913, PIN-17: pinning and unpinning never set the edit marker, and the answers never carry the moment', async () => {
    const id = await textPost(people.edit.userId, `${PREFIX}sem editado`);
    const on = await pin(id, people.edit.token);
    const onText = await on.clone().text();
    await pinned200(on, 'pin');
    expect((await stored(id)).editedAt).toBeNull();
    const off = await unpin(id, people.edit.token);
    const offText = await off.clone().text();
    await pinned200(off, 'unpin', false);
    expect((await stored(id)).editedAt).toBeNull();
    for (const text of [onText, offText]) {
      expect(text).not.toContain('pinnedAt');
      expect(text).not.toContain('pinned_at');
    }
  });

  it('2. D-913: editing the caption of a pinned post sets the edit marker and keeps the pin moment', async () => {
    const id = await textPost(people.edit.userId, `${PREFIX}editar fixado`);
    await pinned200(await pin(id, people.edit.token), 'pin');
    const before = await stored(id);
    expect(before.pinnedAt).not.toBeNull();
    const patched = await request(`/v1/feed/posts/${id}`, people.edit.token, {
      method: 'PATCH',
      body: JSON.stringify({ caption: `${PREFIX}editar fixado, editado` }),
    });
    expect(patched.status, `patch -> ${await patched.clone().text()}`).toBe(200);
    const after = await stored(id);
    expect(after.editedAt).not.toBeNull();
    expect(after.pinnedAt).toBe(before.pinnedAt);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Plan 12.7-05: `canPin` and `pinned` on the post page (D-912, D-913, D-914; PIN-15, PIN-16).
// ---------------------------------------------------------------------------------------------------------------------

const readPost = (postId: string, token: string) =>
  request(`/v1/feed/posts/${postId}`, token, { method: 'GET' });

describe('pin payload facts', () => {
  it('1. tracer, PIN-15 and PIN-16: the author’s own post page carries canPin (and pinned once pinned); a follower’s read of the same post carries neither', async () => {
    const post = await publish(people.pay.token, `${PREFIX}fatos do tracer`);
    // The graph, wired through the API: the fan follows the author, so the followers-only post opens for them.
    expect(
      (
        await request(`/v1/social/follows/${people.pay.membershipId}`, people.fan.token, {
          method: 'PUT',
        })
      ).status,
    ).toBe(200);

    const before = await readPost(post.id, people.pay.token);
    expect(before.status, `read -> ${await before.clone().text()}`).toBe(200);
    const beforeBody = (await before.json()) as Record<string, unknown>;
    expect(feedPostSchema.parse(beforeBody).canPin).toBe(true);
    expect(beforeBody.canPin).toBe(true);
    expect('pinned' in beforeBody).toBe(false);

    const followerBefore = await readPost(post.id, people.fan.token);
    expect(followerBefore.status).toBe(200);
    const followerBeforeBody = (await followerBefore.json()) as Record<string, unknown>;
    expect('canPin' in followerBeforeBody).toBe(false);
    expect('pinned' in followerBeforeBody).toBe(false);

    await pinned200(await pin(post.id, people.pay.token), 'author pins');
    const after = await readPost(post.id, people.pay.token);
    const afterBody = (await after.json()) as Record<string, unknown>;
    expect(feedPostSchema.parse(afterBody)).toMatchObject({ pinned: true, canPin: true });

    // The follower's read is byte-identical to the one before the pin: the pin moves nothing for them.
    const followerAfter = (await (await readPost(post.id, people.fan.token)).json()) as Record<
      string,
      unknown
    >;
    expect(followerAfter).toEqual(followerBeforeBody);
    expect(JSON.stringify(afterBody)).not.toContain('pinnedAt');
    await pinned200(await unpin(post.id, people.pay.token), 'cleanup', false);
  });
});

type Read = { status: number; body: Record<string, unknown> };

async function readRaw(postId: string, token: string): Promise<Read> {
  const res = await readPost(postId, token);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

/** The keys of a payload with the two 12.7 keys taken out: what a pin must never change on the wire. */
const keysWithoutPinFacts = (body: Record<string, unknown>): string[] =>
  Object.keys(body)
    .filter((k) => k !== 'canPin' && k !== 'pinned')
    .sort();

/**
 * PIN-16, the loop: reads `postId` as `token`, then asks the ROUTE the same question. A read that carried `canPin` must
 * be accepted by the `PUT` (200; a pin the loop made is taken down again), a read that did not must be refused (the bare
 * 404, or 403 for a member whose `social` module is off). The expectation never reads `canManage`.
 */
async function agree(
  label: string,
  postId: string,
  token: string,
  refusal: 404 | 403 = 404,
): Promise<boolean> {
  const read = await readRaw(postId, token);
  const carried = read.status === 200 && read.body.canPin === true;
  const wasPinned = read.status === 200 && read.body.pinned === true;
  if (read.status === 200) feedPostSchema.parse(read.body);
  const res = await pin(postId, token);
  if (carried) {
    await pinned200(res, `${label}: canPin was offered, the write must accept`);
    if (!wasPinned) await pinned200(await unpin(postId, token), `${label}: undo`, false);
  } else if (refusal === 404) {
    await bare404(res, `${label}: no canPin, the write must refuse`);
  } else {
    expect(res.status, `${label}: no canPin, the write must refuse`).toBe(refusal);
  }
  // D-913: the datum never rides a read that does not carry canPin, and `pinned` only rides the author's own.
  if (!carried) expect(read.body.canPin, label).toBeUndefined();
  return carried;
}

/** An organization community, open to every member (communities must be on while this runs). */
async function openCommunity(name: string): Promise<string> {
  const created = await request('/v1/communities', tokens.labAdmin, {
    method: 'POST',
    body: JSON.stringify({ name: `${PREFIX}${name}` }),
  });
  expect(created.status, `community -> ${await created.clone().text()}`).toBe(201);
  return ((await created.json()) as { id: string }).id;
}

async function communityPost(
  authorUserId: string,
  communityId: string,
  caption: string,
): Promise<string> {
  const [row] = await adminSql<{ id: string }[]>`
    insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, community_id)
    values (${labTenantId}::uuid, ${authorUserId}::uuid, ${caption}, 'tenant', ${communityId}::uuid)
    returning id::text as id`;
  return row?.id ?? '';
}

describe('pin payload facts, authors', () => {
  it('1. D-912, D-913: a member author on their own post, a pinned post, and the admin on an organization post (also with social off) carry canPin; the key set moves only by the two keys', async () => {
    const own = await textPost(people.pay.userId, `${PREFIX}fatos do autor`);
    const before = await readRaw(own, people.pay.token);
    expect(before.status).toBe(200);
    expect(before.body.canPin).toBe(true);
    expect(before.body.pinned).toBeUndefined();

    await pinned200(await pin(own, people.pay.token), 'pin');
    const after = await readRaw(own, people.pay.token);
    expect(after.body.pinned).toBe(true);
    expect(after.body.canPin).toBe(true);
    // The pin changes nothing else on the wire: same keys beside the two, and no timestamp of the pin.
    expect(keysWithoutPinFacts(after.body)).toEqual(keysWithoutPinFacts(before.body));
    expect(Object.keys(after.body).sort()).toEqual(
      [...keysWithoutPinFacts(before.body), 'canPin', 'pinned'].sort(),
    );
    expect(JSON.stringify(after.body)).not.toMatch(/pinned_?[aA]t|pinnedMoment|pinned_moment/);
    feedPostSchema.parse(after.body);
    await pinned200(await unpin(own, people.pay.token), 'unpin', false);

    const org = await publish(tokens.labAdmin, `${PREFIX}org do autor`);
    const orgRead = await readRaw(org.id, tokens.labAdmin);
    expect(orgRead.body.canPin).toBe(true);
    expect(orgRead.body.pinned).toBeUndefined();
    // D-914: the admin is not a `member`, so switching `social` off keeps the datum.
    const restore = await setLabModule('social', false);
    try {
      const off = await readRaw(org.id, tokens.labAdmin);
      expect(off.status).toBe(200);
      expect(off.body.canPin).toBe(true);
    } finally {
      await restore();
    }
  });

  it('2. D-912: a pinned post carries pinned and canPin, and still does after its video went back to processing (unpinning stays offered)', async () => {
    const { postId, assetId } = await videoPost(
      people.payvid.userId,
      `${PREFIX}vídeo fixado`,
      'ready',
    );
    await pinned200(await pin(postId, people.payvid.token), 'pin a ready video');
    const ready = await readRaw(postId, people.payvid.token);
    expect(ready.body).toMatchObject({ pinned: true, canPin: true });

    await adminSql`update public.media_assets set status = 'processing' where id = ${assetId}::uuid`;
    const processing = await readRaw(postId, people.payvid.token);
    expect(processing.status, JSON.stringify(processing.body)).toBe(200);
    expect(processing.body).toMatchObject({ pinned: true, canPin: true });
    // The unpin is accepted for it (the datum and the route agree), and afterwards the post is not pinnable.
    await pinned200(await unpin(postId, people.payvid.token), 'unpin the processing video', false);
    const unpinned = await readRaw(postId, people.payvid.token);
    expect(unpinned.body.canPin).toBeUndefined();
    expect(unpinned.body.pinned).toBeUndefined();
    await bare404(await pin(postId, people.payvid.token), 'a new pin on a processing video');
  });
});

describe('pin payload facts, never', () => {
  it('1. UIC-05, T-12.7-22: two admins, a follower and a stranger on a member’s post carry neither key, even while the post is pinned', async () => {
    const post = await textPost(people.pay.userId, `${PREFIX}fatos de quem não é autor`);
    const orgPost = await publish(tokens.labAdmin, `${PREFIX}org lida por outro admin`);
    // `fan` already follows `pay` (the tracer); `other` does not and reads the organization post only.
    await pinned200(await pin(post, people.pay.token), 'author pins');
    await pinned200(await pin(orgPost.id, tokens.labAdmin), 'admin pins its own');
    const asAuthor = await readRaw(post, people.pay.token);
    try {
      for (const [who, token, id] of [
        ['lab admin on a member post', tokens.labAdmin, post],
        ['second admin on a member post', people.admin2.token, post],
        ['follower', people.fan.token, post],
        ['second admin on the admin’s organization post', people.admin2.token, orgPost.id],
        ['a member on the organization post', people.other.token, orgPost.id],
      ] as const) {
        const read = await readRaw(id, token);
        expect(read.status, `${who} -> ${JSON.stringify(read.body)}`).toBe(200);
        expect('canPin' in read.body, who).toBe(false);
        expect('pinned' in read.body, who).toBe(false);
        // The key set is the author's own minus the two keys: nothing else is new.
        if (id === post) {
          expect(Object.keys(read.body).sort(), who).toEqual(
            [
              ...keysWithoutPinFacts(asAuthor.body),
              ...(who === 'follower' ? [] : ['removal']),
            ].sort(),
          );
        }
      }
    } finally {
      await pinned200(await unpin(post, people.pay.token), 'unpin', false);
      await pinned200(
        await unpin(orgPost.id, tokens.labAdmin),
        'unpin the organization post',
        false,
      );
    }
  });

  it('2. UIC-05: a post another member reads through the community gate carries neither key for them', async () => {
    const restoreCommunities = await withCommunitiesEnabled('lab');
    try {
      const communityId = await openCommunity('comunidade aberta');
      const post = await communityPost(people.paycap.userId, communityId, `${PREFIX}post aberto`);
      const other = await readRaw(post, people.other.token);
      expect(other.status, JSON.stringify(other.body)).toBe(200);
      expect('canPin' in other.body).toBe(false);
      expect('pinned' in other.body).toBe(false);
      // Positive control: the author of the same post is offered the pin.
      expect((await readRaw(post, people.paycap.token)).body.canPin).toBe(true);
    } finally {
      await restoreCommunities();
      moduleFlags.invalidate(labTenantId);
    }
  });
});

describe('pin payload facts, refusals', () => {
  it('1. D-914: a video post still processing carries no canPin and the write is the bare 404', async () => {
    const processing = await videoPost(
      people.payvid.userId,
      `${PREFIX}vídeo em processamento`,
      'processing',
    );
    const read = await readRaw(processing.postId, people.payvid.token);
    expect(read.status, JSON.stringify(read.body)).toBe(200);
    expect('canPin' in read.body).toBe(false);
    await bare404(await pin(processing.postId, people.payvid.token), 'pin a processing video');
  });

  it('2. D-914: a community post while `communities` is off carries no canPin and the write is the bare 404', async () => {
    const restoreCommunities = await withCommunitiesEnabled('lab');
    let postId = '';
    try {
      postId = await communityPost(
        people.paycap.userId,
        await openCommunity('comunidade desligada'),
        `${PREFIX}post na comunidade desligada`,
      );
      expect((await readRaw(postId, people.paycap.token)).body.canPin).toBe(true);
      const restoreOff = await setLabModule('communities', false);
      try {
        const off = await readRaw(postId, people.paycap.token);
        // Either the page is gone with the module or it is served without the datum; never with it.
        expect('canPin' in off.body).toBe(false);
        await bare404(await pin(postId, people.paycap.token), 'pin with communities off');
      } finally {
        await restoreOff();
      }
    } finally {
      await restoreCommunities();
      moduleFlags.invalidate(labTenantId);
    }
  });

  it('3. D-914: a member author with `social` switched off carries no canPin (the write is 403)', async () => {
    const own = await textPost(people.paynosocial.userId, `${PREFIX}post sem social`);
    expect((await readRaw(own, people.paynosocial.token)).body.canPin).toBe(true);
    const restore = await setLabModule('social', false);
    try {
      const off = await readRaw(own, people.paynosocial.token);
      // With `social` off the member's own post page is the bare 404 (RLS hides member posts), so the literal false of
      // `can_pin` is defence in depth: the datum cannot ride a page that is not served.
      expect(off.status, JSON.stringify(off.body)).toBe(404);
      expect('canPin' in off.body, JSON.stringify(off.body)).toBe(false);
      expect('pinned' in off.body).toBe(false);
      expect((await pin(own, people.paynosocial.token)).status).toBe(403);
    } finally {
      await restore();
    }
    expect((await readRaw(own, people.paynosocial.token)).body.canPin).toBe(true);
  });
});

describe('pin payload facts, datum equals write', () => {
  it('1. PIN-16: for every fixture, canPin is present exactly when the PUT succeeds, and absent exactly when it is refused', async () => {
    const restoreCommunities = await withCommunitiesEnabled('lab');
    const created: string[] = [];
    try {
      const memberPost = await textPost(people.pay.userId, `${PREFIX}laço post do membro`);
      const pinnedPost = await textPost(people.pay.userId, `${PREFIX}laço post fixado`);
      await adminSql`update public.feed_posts set pinned_at = now() where id = ${pinnedPost}::uuid`;
      const orgPost = (await publish(tokens.labAdmin, `${PREFIX}laço post da organização`)).id;
      const processing = await videoPost(
        people.payvid.userId,
        `${PREFIX}laço vídeo processando`,
        'processing',
      );
      const readyVideo = await videoPost(
        people.payvid.userId,
        `${PREFIX}laço vídeo pronto`,
        'ready',
      );
      const communityId = await openCommunity('comunidade do laço');
      const communityPostId = await communityPost(
        people.paycap.userId,
        communityId,
        `${PREFIX}laço post de comunidade`,
      );
      created.push(memberPost);

      // (label, post, reader token, expected)
      const fixtures: [string, string, string, boolean][] = [
        ['member post, its author', memberPost, people.pay.token, true],
        ['pinned post, its author', pinnedPost, people.pay.token, true],
        ['admin organization post, the admin', orgPost, tokens.labAdmin, true],
        ['processing video, its author', processing.postId, people.payvid.token, false],
        ['ready video, its author', readyVideo.postId, people.payvid.token, true],
        ['community post, communities on, its author', communityPostId, people.paycap.token, true],
        ['admin on a member post', memberPost, tokens.labAdmin, false],
        ['second admin on a member post', memberPost, people.admin2.token, false],
        ['second admin on the organization post', orgPost, people.admin2.token, false],
        ['follower on a member post', memberPost, people.fan.token, false],
        ['another member on the community post', communityPostId, people.other.token, false],
      ];
      for (const [label, id, token, expected] of fixtures) {
        expect(await agree(label, id, token), label).toBe(expected);
      }

      // The community post while `communities` is off.
      const restoreOff = await setLabModule('communities', false);
      try {
        expect(
          await agree(
            'community post, communities off, its author',
            communityPostId,
            people.paycap.token,
          ),
        ).toBe(false);
      } finally {
        await restoreOff();
      }

      // A member with `social` off: the datum is absent and the write is the 403.
      const restoreSocial = await setLabModule('social', false);
      try {
        expect(await agree('member, social off', memberPost, people.pay.token, 403)).toBe(false);
        // An admin keeps both with social off.
        expect(await agree('admin, social off', orgPost, tokens.labAdmin)).toBe(true);
      } finally {
        await restoreSocial();
      }
      // The pinned post was left as the fixture made it (the loop never unpins what it did not pin).
      expect((await stored(pinnedPost)).pinnedAt).not.toBeNull();
    } finally {
      await restoreCommunities();
      moduleFlags.invalidate(labTenantId);
    }
  });
});
