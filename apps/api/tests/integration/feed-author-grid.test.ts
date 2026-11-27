import { sqlClient } from '@rede-social/core/db';
import { moduleFlags } from '@rede-social/core/server/modules/flags-cache';
import { type FeedPage, type FeedPost, feedPageSchema } from '@rede-social/module-feed/contracts';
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
} from './setup';

/**
 * 12.6 (GRID-01 to GRID-03, GRID-07 to GRID-11, GRID-16; D-897, D-898, D-900, D-901, D-902, D-909) against the live
 * local stack and the real seed: `GET /v1/feed?authorId=<membershipId>`, the author's posts that THIS viewer may open,
 * on the feed's own projection, ordering and cursor.
 *
 * FIXTURES. Throwaway members of the rede-lab tenant (`createSharedIdentity`; the seeded members carry follows other
 * suites read, and the follow, unfollow and block cases below change the graph), with `social` switched on for the span
 * and put back. Every post carries `PREFIX` and is removed by prefix (a crashed run) beside the identities. Test ORDER
 * is load-bearing (`fileParallelism: false`, declaration order): the tracer publishes, the access describe wires the
 * follows once and walks the decision table, the last describe proves the contract and the tenant lane.
 */

type Envelope = { error: { code: string; message?: string; details?: Record<string, unknown> } };

const PREFIX = 'Teste 12.6 ';
const SHARED = 'grid126';

type Person = { label: string; email: string; token: string; userId: string; membershipId: string };

const people: Record<
  | 'author'
  | 'follower'
  | 'stranger'
  | 'other'
  | 'empty'
  | 'x'
  | 'vid'
  | 'vfan'
  | 'buyer'
  | 'reader'
  | 'blk'
  | 'blkfan'
  | 'pager'
  | 'pfan',
  Person
> = {
  author: blank('author'),
  follower: blank('follower'),
  stranger: blank('stranger'),
  other: blank('other'),
  empty: blank('empty'),
  x: blank('x'),
  // plan 12.6-04: the video author and their follower, the locked-community buyer and reader, the block pair, and the
  // paging author with their follower.
  vid: blank('vid'),
  vfan: blank('vfan'),
  buyer: blank('buyer'),
  reader: blank('reader'),
  blk: blank('blk'),
  blkfan: blank('blkfan'),
  pager: blank('pager'),
  pfan: blank('pfan'),
};
const tokens = { labAdmin: '', labSupport: '', demoMember: '' };
const staff = { adminUserId: '', adminMembershipId: '', supportMembershipId: '' };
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

const publish = (token: string, caption: string) =>
  request('/v1/feed/posts', token, { method: 'POST', body: JSON.stringify({ caption }) });

/** `GET /v1/feed?authorId=` as `token`, on the lab host unless told otherwise. */
const grid = (membershipId: string, token: string, extra = '', host = HOSTS.lab) =>
  request(`/v1/feed?authorId=${membershipId}${extra}`, token, {}, host);

const ids = (posts: FeedPost[]): string[] => posts.map((post) => post.id);

/** The text of an answer with the per-request id taken out, so two refusals compare byte for byte. */
const bodyText = async (res: Response): Promise<string> =>
  (await res.text()).replace(/"requestId":"[^"]*"/g, '"requestId":"-"');

async function pageOf(res: Response, label: string): Promise<FeedPage> {
  expect(res.status, label).toBe(200);
  // The published contract parses it: the grid answers in the feed's own shape, with no new key.
  return feedPageSchema.parse(await res.json()) as FeedPage;
}

/** The marker every video asset this file writes carries (the crash sweep's key for assets). */
const VIDEO_FILENAME = 'grid-12-6.mp4';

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
    memberships: [{ host: 'lab', displayName: `${PREFIX}${label}` }],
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
  const [admin] = await adminSql<{ user_id: string; id: string }[]>`
    select m.user_id::text as user_id, m.id::text as id from public.memberships m
      join public.users u on u.id = m.user_id
     where m.tenant_id = ${labTenantId}::uuid and u.email = 'admin@rede-lab.local'`;
  const [support] = await adminSql<{ id: string }[]>`
    select m.id::text as id from public.memberships m
      join public.users u on u.id = m.user_id
     where m.tenant_id = ${labTenantId}::uuid and u.email = 'support@rede-lab.local'`;
  staff.adminUserId = admin?.user_id ?? '';
  staff.adminMembershipId = admin?.id ?? '';
  staff.supportMembershipId = support?.id ?? '';
});

afterAll(async () => {
  await sweep();
  await removeIdentitiesByPrefix(SHARED);
  await restoreSocialLab();
  moduleFlags.invalidate(labTenantId);
  await adminSql.end();
  await sqlClient.end();
});

describe('author grid tracer', () => {
  it('1. the author publishes two posts and reads them back through authorId, newest first, in the feed shape', async () => {
    const first = await publish(people.author.token, `${PREFIX}primeira da autora`);
    expect(first.status).toBe(201);
    const firstPost = (await first.json()) as FeedPost;
    const second = await publish(people.author.token, `${PREFIX}segunda da autora`);
    expect(second.status).toBe(201);
    const secondPost = (await second.json()) as FeedPost;

    const res = await grid(people.author.membershipId, people.author.token, '&limit=24');
    const page = await pageOf(res, 'the author reads their own grid');
    expect(ids(page.items)).toEqual([secondPost.id, firstPost.id]);
    // Nothing of another author in the page, and the filter id is the author's own membership id.
    for (const item of page.items) {
      expect(item.author.membershipId).toBe(people.author.membershipId);
    }
    const stamps = page.items.map((item) => item.createdAt);
    expect([...stamps].sort().reverse()).toEqual(stamps);
    expect(page.nextCursor).toBeNull();
  });
});

/** Every table the feed module reads: the budget regex of `feed-query-budget.test.ts`. */
const FEED_TABLES_PATTERN = 'feed_(posts|post_media|comments|likes|link_previews)';

/**
 * Runs one request and counts the statements it cost against the feed tables (`pg_stat_statements`, summed over `calls`
 * and never over rows). `pg_stat_statements_reset()` needs the superuser connection; the API's own role must not have it.
 */
async function measured(
  run: () => Response | Promise<Response>,
): Promise<{ res: Response; calls: number }> {
  await adminSql`select pg_stat_statements_reset()`;
  const res = await run();
  const [row] = await adminSql<{ calls: number }[]>`
    select coalesce(sum(calls), 0)::int as calls
      from pg_stat_statements
     where query ~ ${FEED_TABLES_PATTERN}`;
  return { res, calls: row?.calls ?? -1 };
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

const follow = (from: Person, target: Person) =>
  request(`/v1/social/follows/${target.membershipId}`, from.token, { method: 'PUT' });
const unfollow = (from: Person, target: Person) =>
  request(`/v1/social/follows/${target.membershipId}`, from.token, { method: 'DELETE' });

async function lockOf(res: Response, label: string): Promise<Envelope> {
  expect(res.status, label).toBe(403);
  const body = (await res.json()) as Envelope;
  expect(body.error.code, label).toBe('FORBIDDEN');
  return body;
}

const UNKNOWN_UUID = '99999999-9999-4999-8999-999999999999';

describe('author grid access', () => {
  const posted: { orgPostId: string; authorPostIds: string[] } = {
    orgPostId: '',
    authorPostIds: [],
  };

  beforeAll(async () => {
    // The follow graph, wired once through the API. follower follows author and the empty author; other follows
    // x (a DIFFERENT author); author follows stranger (the reverse relation, which opens nothing for the stranger).
    expect((await follow(people.follower, people.author)).status).toBe(200);
    expect((await follow(people.follower, people.empty)).status).toBe(200);
    expect((await follow(people.other, people.x)).status).toBe(200);
    expect((await follow(people.author, people.stranger)).status).toBe(200);

    const [org] = await adminSql<{ id: string }[]>`
      insert into public.feed_posts (tenant_id, author_user_id, caption, visibility)
      values (${labTenantId}::uuid, ${staff.adminUserId}::uuid, ${`${PREFIX}aviso da diretoria`}, 'tenant')
      returning id`;
    posted.orgPostId = org?.id ?? '';
    const mine = await adminSql<{ id: string }[]>`
      select id::text as id from public.feed_posts
       where author_user_id = ${people.author.userId}::uuid and caption like ${`${PREFIX}%`}`;
    posted.authorPostIds = mine.map((row) => row.id);
    expect(posted.authorPostIds).toHaveLength(2);
  });

  it('1. D-902: a stranger gets 403 whose details are EXACTLY { access: "follow_required" }, and learns nothing else', async () => {
    const res = await grid(people.author.membershipId, people.stranger.token);
    const text = await res.clone().text();
    const body = await lockOf(res, 'stranger asks the author');
    expect(body.error.details).toEqual({ access: 'follow_required' });
    expect(Object.keys(body.error.details ?? {})).toEqual(['access']);
    // No author, item, count, caption or display name anywhere in the serialized body.
    expect(text).not.toContain(PREFIX);
    expect(text).not.toContain('items');
    expect(text).not.toContain('author');
    expect(text).not.toContain('count');
    expect(text).not.toContain('nextCursor');
  });

  it('2. T-12.6-11: the lock is the same status, code and details for an author with posts and an author with none', async () => {
    const withPosts = await grid(people.author.membershipId, people.stranger.token);
    const without = await grid(people.empty.membershipId, people.stranger.token);
    expect(withPosts.status).toBe(without.status);
    expect(await bodyText(withPosts)).toBe(await bodyText(without));
  });

  it('3. EP-021: only "viewer follows author" opens the grid; the reverse relation and another follow give the lock', async () => {
    // author follows stranger (reverse): the stranger reading the author still gets the lock.
    await lockOf(await grid(people.author.membershipId, people.stranger.token), 'reverse follow');
    // other follows x, not the author: the lock.
    await lockOf(
      await grid(people.author.membershipId, people.other.token),
      'follows another author',
    );
    // the author reading their own posts is open (the seam holds the caller's own id).
    const own = await pageOf(await grid(people.author.membershipId, people.author.token), 'self');
    expect(ids(own.items)).toHaveLength(2);
    // The relation is directional: the author follows the stranger, so the AUTHOR reads the stranger's grid (open,
    // and empty), while the stranger reading the author stays locked (asserted above).
    const reverse = await pageOf(
      await grid(people.stranger.membershipId, people.author.token),
      'author asks the stranger they follow',
    );
    expect(reverse).toEqual({ items: [], nextCursor: null });
  });

  it('4. GRID-07: a refusal costs ZERO feed statements (lock, 404 miss, 404 staff target, bare 403), with a positive control', async () => {
    const lock = await measured(() => grid(people.author.membershipId, people.stranger.token));
    expect(lock.res.status).toBe(403);
    expect(lock.calls).toBe(0);
    await lock.res.text();

    const miss = await measured(() => grid(UNKNOWN_UUID, people.stranger.token));
    expect(miss.res.status).toBe(404);
    expect(miss.calls).toBe(0);
    await miss.res.text();

    const staffTarget = await measured(() => grid(staff.adminMembershipId, people.stranger.token));
    expect(staffTarget.res.status).toBe(404);
    expect(staffTarget.calls).toBe(0);
    await staffTarget.res.text();

    const support = await measured(() => grid(people.author.membershipId, tokens.labSupport));
    expect(support.res.status).toBe(403);
    expect(support.calls).toBe(0);
    await support.res.text();

    // Positive control: an OPEN read measures above zero, so the sum above is not a vacuous 0.
    const open = await measured(() => grid(people.author.membershipId, people.follower.token));
    expect(open.res.status).toBe(200);
    expect(open.calls).toBeGreaterThan(0);
    await open.res.text();
  });

  it('5. GRID-09: the follower, the moderator and the author list the same posts in the same order (EP-023), with no extra key for the moderator', async () => {
    const asFollower = await pageOf(
      await grid(people.author.membershipId, people.follower.token),
      'follower',
    );
    const asModerator = await pageOf(
      await grid(people.author.membershipId, tokens.labAdmin),
      'moderator',
    );
    const asAuthor = await pageOf(
      await grid(people.author.membershipId, people.author.token),
      'author',
    );
    expect(ids(asFollower.items)).toHaveLength(2);
    expect([...ids(asFollower.items)].sort()).toEqual([...posted.authorPostIds].sort());
    expect(ids(asModerator.items)).toEqual(ids(asFollower.items));
    expect(ids(asAuthor.items)).toEqual(ids(asFollower.items));
    for (const [index, item] of asModerator.items.entries()) {
      const same = asFollower.items[index];
      expect(Object.keys(item).sort()).toEqual(Object.keys(same ?? {}).sort());
    }
    // The page carries no moderator mark: the grid has no menu.
    for (const item of asModerator.items) expect('removal' in item).toBe(false);
  });

  it('6. EP-022: a follower, the moderator and the author themself read an author with no post as 200 empty, never 404', async () => {
    const empty = { items: [], nextCursor: null };
    const asFollower = await pageOf(
      await grid(people.empty.membershipId, people.follower.token),
      'follower',
    );
    expect(asFollower).toEqual(empty);
    const asModerator = await pageOf(
      await grid(people.empty.membershipId, tokens.labAdmin),
      'moderator',
    );
    expect(asModerator).toEqual(empty);
    const asSelf = await pageOf(await grid(people.empty.membershipId, people.empty.token), 'self');
    expect(asSelf).toEqual(empty);
  });

  it('7. GRID-10: a member asking an admin or a support membership gets the bare 404 of an unknown uuid; staff read their OWN grid', async () => {
    const unknown = await grid(UNKNOWN_UUID, people.stranger.token);
    expect(unknown.status).toBe(404);
    const unknownText = await bodyText(unknown);
    const unknownEnvelope = JSON.parse(unknownText) as Envelope;
    expect(unknownEnvelope.error.code).toBe('NOT_FOUND');
    expect(unknownEnvelope.error.details).toBeUndefined();

    const asksAdmin = await grid(staff.adminMembershipId, people.stranger.token);
    expect(asksAdmin.status).toBe(404);
    expect(await bodyText(asksAdmin)).toBe(unknownText);
    const asksSupport = await grid(staff.supportMembershipId, people.stranger.token);
    expect(asksSupport.status).toBe(404);
    expect(await bodyText(asksSupport)).toBe(unknownText);
    // Even the moderator cannot read a staff grid that is not their own: the support membership is a 404 for the admin.
    const adminAsksSupport = await grid(staff.supportMembershipId, tokens.labAdmin);
    expect(adminAsksSupport.status).toBe(404);
    expect(await bodyText(adminAsksSupport)).toBe(unknownText);

    // D-897: the admin's own grid is open and carries the organization posts only.
    const own = await pageOf(await grid(staff.adminMembershipId, tokens.labAdmin), 'admin own');
    expect(ids(own.items)).toContain(posted.orgPostId);
    for (const item of own.items) {
      expect(item.author.membershipId).toBe(staff.adminMembershipId);
      expect(item.audience).toBeUndefined();
    }
    for (const id of posted.authorPostIds) expect(ids(own.items)).not.toContain(id);
    // The support user's own membership is served too.
    const supportOwn = await pageOf(
      await grid(staff.supportMembershipId, tokens.labSupport),
      'support own',
    );
    for (const item of supportOwn.items) {
      expect(item.author.membershipId).toBe(staff.supportMembershipId);
    }
  });

  it('8. a real support session asking a MEMBER gets the bare 403 (it cannot follow), not the lock', async () => {
    const res = await grid(people.author.membershipId, tokens.labSupport);
    expect(res.status).toBe(403);
    const body = (await res.json()) as Envelope;
    expect(body.error.code).toBe('FORBIDDEN');
    expect(body.error.details).toBeUndefined();
  });

  it('9. D-900, EP-025, EP-026, EP-027: with social off a member target is 404 MODULE_DISABLED in the ROLE-06 order; the admin grid stays open', async () => {
    const [emptyAdmin] = await Promise.all([
      createSharedIdentity({
        prefix: SHARED,
        memberships: [{ host: 'lab', role: 'admin_tenant', displayName: `${PREFIX}admin vazio` }],
      }),
    ]);
    const emptyAdminToken = await signInAs(emptyAdmin.email, SEED_PASSWORD);
    const [emptyAdminMembership] = await adminSql<{ id: string }[]>`
      select id::text as id from public.memberships
       where tenant_id = ${labTenantId}::uuid and user_id = ${emptyAdmin.userId}::uuid`;
    const emptyAdminId = emptyAdminMembership?.id ?? '';

    const restore = await setLabModule('social', false);
    try {
      const codeOf = async (res: Response) => ((await res.json()) as Envelope).error.code;
      const selfMember = await grid(people.author.membershipId, people.author.token);
      expect(selfMember.status).toBe(404);
      expect(await codeOf(selfMember)).toBe('MODULE_DISABLED');
      const follower = await grid(people.author.membershipId, people.follower.token);
      expect(follower.status).toBe(404);
      expect(await codeOf(follower)).toBe('MODULE_DISABLED');
      const moderator = await grid(people.author.membershipId, tokens.labAdmin);
      expect(moderator.status).toBe(404);
      expect(await codeOf(moderator)).toBe('MODULE_DISABLED');
      // EP-027: the module answer comes BEFORE the permission, so a support user is told 404, never 403.
      const support = await grid(people.author.membershipId, tokens.labSupport);
      expect(support.status).toBe(404);
      expect(await codeOf(support)).toBe('MODULE_DISABLED');

      // The admin's own grid answers 200 with organization posts only (admin posts exist without the module).
      const adminOwn = await pageOf(
        await grid(staff.adminMembershipId, tokens.labAdmin),
        'admin own, social off',
      );
      expect(ids(adminOwn.items)).toContain(posted.orgPostId);
      // EP-026: an admin with no organization post reads 200 empty, never 404.
      const emptyOwn = await pageOf(
        await grid(emptyAdminId, emptyAdminToken),
        'empty admin, social off',
      );
      expect(emptyOwn).toEqual({ items: [], nextCursor: null });
    } finally {
      await restore();
    }
    // Back on: the same member answer is the lock/open decision again.
    expect((await grid(people.author.membershipId, people.follower.token)).status).toBe(200);
  });

  it('10. D-900: with the feed module off every grid route is the module 404, whatever social says', async () => {
    const restore = await setLabModule('feed', false);
    try {
      for (const [membershipId, token] of [
        [people.author.membershipId, people.author.token],
        [people.author.membershipId, people.follower.token],
        [staff.adminMembershipId, tokens.labAdmin],
      ] as const) {
        const res = await grid(membershipId, token);
        expect(res.status).toBe(404);
        expect(((await res.json()) as Envelope).error.code).toBe('MODULE_DISABLED');
      }
    } finally {
      await restore();
    }
  });

  it('11. GRID-08 (EP-020): follow opens, unfollow locks again, and a block between the pair locks both sides with no "blocked" signal', async () => {
    // The plain stranger answer to compare against.
    const plain = await bodyText(await grid(people.author.membershipId, people.other.token));
    expect(JSON.parse(plain).error.details).toEqual({ access: 'follow_required' });

    await lockOf(await grid(people.author.membershipId, people.stranger.token), 'before following');
    expect((await follow(people.stranger, people.author)).status).toBe(200);
    const open = await pageOf(
      await grid(people.author.membershipId, people.stranger.token),
      'followed',
    );
    expect(ids(open.items)).toHaveLength(2);
    expect((await unfollow(people.stranger, people.author)).status).toBe(200);
    await lockOf(
      await grid(people.author.membershipId, people.stranger.token),
      'after unfollowing',
    );

    // A block between the pair (the author blocks the stranger) deletes the follow rows both ways: both are strangers.
    expect((await follow(people.stranger, people.author)).status).toBe(200);
    expect((await follow(people.author, people.stranger)).status).toBe(200);
    const block = await request('/v1/blocks', people.author.token, {
      method: 'POST',
      body: JSON.stringify({ userId: people.stranger.userId }),
    });
    expect(block.status).toBeLessThan(300);
    try {
      const fromBlocked = await grid(people.author.membershipId, people.stranger.token);
      const fromBlocker = await grid(people.stranger.membershipId, people.author.token);
      expect(fromBlocked.status).toBe(403);
      expect(fromBlocker.status).toBe(403);
      // The same body a plain unfollowing stranger gets: nothing says "blocked" or "blocked me".
      expect(await bodyText(fromBlocked)).toBe(plain);
      expect(await bodyText(fromBlocker)).toBe(plain);
      expect(plain.toLowerCase()).not.toContain('block');
    } finally {
      const unblock = await request(`/v1/blocks/${people.stranger.userId}`, people.author.token, {
        method: 'DELETE',
      });
      expect(unblock.status).toBeLessThan(300);
    }
    // The unblock restores nothing: the stranger is still a stranger.
    await lockOf(
      await grid(people.author.membershipId, people.stranger.token),
      'after the unblock',
    );
  });
});

describe('author grid contract and isolation', () => {
  const issueOf = async (res: Response) =>
    ((await res.json()) as Envelope & { error: { details?: { issues?: unknown[] } } }).error.details
      ?.issues?.[0];

  it('1. GRID-02: authorId with communityId, media or scope is 400 author_conflict and reads no feed table', async () => {
    for (const extra of [`&communityId=${UNKNOWN_UUID}`, '&media=video', '&scope=explorar']) {
      const { res, calls } = await measured(() =>
        grid(people.author.membershipId, people.follower.token, extra),
      );
      expect(res.status, extra).toBe(400);
      const body = (await res.clone().json()) as Envelope;
      expect(body.error.code, extra).toBe('VALIDATION_FAILED');
      expect(await issueOf(res), extra).toEqual({ path: 'authorId', message: 'author_conflict' });
      expect(calls, `${extra} reads no feed table`).toBe(0);
    }
  });

  it('2. EP-002: an empty authorId is a 400, never "no filter"; the key absent is the ordinary feed', async () => {
    const empty = await request('/v1/feed?authorId=', people.follower.token);
    expect(empty.status).toBe(400);
    expect(((await empty.json()) as Envelope).error.code).toBe('VALIDATION_FAILED');

    const ordinary = await request('/v1/feed?limit=25', people.follower.token);
    const page = await pageOf(ordinary, 'the ordinary feed');
    // The ordinary feed never lists a member post, even for a follower: no filter was applied by accident.
    for (const id of ids(page.items)) expect(id).not.toBe('');
    const authorIds = page.items.map((item) => item.author.membershipId);
    expect(authorIds).not.toContain(people.author.membershipId);
    expect(page.items.map((item) => item.audience)).not.toContain('followers');
  });

  it('3. EP-003: whitespace, braces, a trailing newline and a non-ASCII digit are 400; an uppercase uuid is the SAME membership', async () => {
    const id = people.author.membershipId;
    const nonAscii = id.replace(/\d/, '١');
    for (const bad of [` ${id}`, `${id} `, `${id}\n`, `{${id}}`, nonAscii, `${id}%00`]) {
      const res = await request(
        `/v1/feed?authorId=${encodeURIComponent(bad)}`,
        people.follower.token,
      );
      expect(res.status, JSON.stringify(bad)).toBe(400);
      expect(((await res.json()) as Envelope).error.code).toBe('VALIDATION_FAILED');
    }
    // Pinned to what the strict schema does: an uppercase uuid parses, and Postgres reads uuid case-insensitively, so it
    // resolves to the SAME membership as its lowercase form (never another one).
    const lower = await pageOf(await grid(id.toLowerCase(), people.follower.token), 'lowercase');
    const upper = await pageOf(await grid(id.toUpperCase(), people.follower.token), 'uppercase');
    expect(ids(upper.items)).toEqual(ids(lower.items));
    expect(ids(upper.items).length).toBeGreaterThan(0);
  });

  it('4. GRID-16 (EP-046, EP-047): another tenant’s membership id is the bare 404 of an unknown uuid; its own tenant resolves it; the host mismatch is refused first', async () => {
    const [demoTenant] = await adminSql<{ id: string }[]>`
      select id::text as id from public.tenants where slug = 'rede-demo'`;
    const [demo] = await adminSql<{ id: string; user_id: string }[]>`
      select m.id::text as id, m.user_id::text as user_id from public.memberships m
        join public.users u on u.id = m.user_id
       where m.tenant_id = ${demoTenant?.id ?? ''}::uuid and u.email = 'member@rede-demo.local'`;
    const demoMembershipId = demo?.id ?? '';
    expect(demoMembershipId).not.toBe('');
    await adminSql`
      insert into public.feed_posts (tenant_id, author_user_id, caption, visibility)
      values (${demoTenant?.id ?? ''}::uuid, ${demo?.user_id ?? ''}::uuid,
              ${`${PREFIX}segredo da demo`}, 'followers')`;

    const restoreDemo = await withSocialEnabled('demo');
    try {
      const seen: string[] = [];
      const unknown = await grid(UNKNOWN_UUID, people.follower.token);
      expect(unknown.status).toBe(404);
      const unknownText = await bodyText(unknown);
      seen.push(unknownText);

      // The lab session asking the demo tenant's membership id on the lab host: a miss identical to the unknown uuid.
      const foreign = await grid(demoMembershipId, people.follower.token);
      expect(foreign.status).toBe(404);
      const foreignText = await bodyText(foreign);
      expect(foreignText).toBe(unknownText);
      const envelope = JSON.parse(foreignText) as Envelope;
      expect(envelope.error.code).toBe('NOT_FOUND');
      expect(envelope.error.details).toBeUndefined();
      seen.push(foreignText);

      // Same for the moderator: no staff privilege crosses the tenant lane.
      const foreignAsAdmin = await grid(demoMembershipId, tokens.labAdmin);
      expect(foreignAsAdmin.status).toBe(404);
      seen.push(await bodyText(foreignAsAdmin));

      // Positive control: the SAME id on the demo host with the demo member's token resolves there.
      const own = await grid(demoMembershipId, tokens.demoMember, '', HOSTS.demo);
      const ownText = await own.clone().text();
      const ownPage = await pageOf(own, 'demo member on the demo host');
      expect(ownPage.items.length).toBeGreaterThan(0);
      expect(ownText).toContain('segredo da demo');

      // A lab session presented on the demo host is refused before anything is read.
      const mismatch = await grid(demoMembershipId, people.follower.token, '', HOSTS.demo);
      expect(mismatch.status).toBe(403);
      const mismatchText = await mismatch.text();
      expect(JSON.parse(mismatchText).error.code).toBe('TENANT_HOST_MISMATCH');
      seen.push(mismatchText);

      // And the other way round: the demo token on the lab host.
      const crossHost = await grid(people.author.membershipId, tokens.demoMember);
      expect(crossHost.status).toBe(403);
      const crossText = await crossHost.text();
      expect(JSON.parse(crossText).error.code).toBe('TENANT_HOST_MISMATCH');
      seen.push(crossText);

      // No refused answer carries the other tenant's caption or its tenant name.
      for (const text of seen) {
        expect(text).not.toContain('segredo da demo');
        expect(text).not.toContain('rede-demo');
        expect(text).not.toContain(demoMembershipId);
      }
    } finally {
      await restoreDemo();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Plan 12.6-04: what the grid LISTS (D-901, D-903, D-907). Declaration order is load-bearing from here on.
// ---------------------------------------------------------------------------------------------------------------------

type AssetStatus = 'pending' | 'processing' | 'ready' | 'failed' | 'rejected';

/**
 * A video post written straight into the tables (the `fake` provider posture of `feed-social.test.ts`), so the asset
 * status, the author, the audience and the `created_at` are exactly the ones the case needs. `deletedAsset` soft-deletes
 * the asset row (RLS then hides it, so the projection carries `media: []` while `media_kind` stays `video`).
 */
async function videoPost(input: {
  authorUserId: string;
  caption: string;
  status: AssetStatus;
  createdAt?: string;
  deletedAsset?: boolean;
}): Promise<{ postId: string; assetId: string }> {
  const ready = input.status === 'ready';
  const [asset] = await adminSql<{ id: string }[]>`
    insert into public.media_assets
      (tenant_id, owner_user_id, kind, purpose, status, provider, provider_asset_id, playback_id,
       mime, bytes, width, height, duration_seconds, aspect_ratio, filename, ready_at, deleted_at)
    values (${labTenantId}::uuid, ${input.authorUserId}::uuid, 'video', 'post', ${input.status}, 'fake',
            ${`fake-${crypto.randomUUID()}`}, ${ready ? `pb-${crypto.randomUUID()}` : null},
            'video/mp4', 1048576, 1080, 1920, ${ready ? 15 : null}, '9:16', ${VIDEO_FILENAME},
            ${ready ? adminSql`now()` : null}, ${input.deletedAsset ? adminSql`now()` : null})
    returning id::text as id`;
  const assetId = asset?.id ?? '';
  const [post] = await adminSql<{ id: string }[]>`
    insert into public.feed_posts
      (tenant_id, author_user_id, caption, visibility, media_kind, created_at)
    values (${labTenantId}::uuid, ${input.authorUserId}::uuid, ${input.caption}, 'followers',
            'video', coalesce(${input.createdAt ?? null}::timestamptz, now()))
    returning id::text as id`;
  const postId = post?.id ?? '';
  await adminSql`
    insert into public.feed_post_media
      (tenant_id, post_id, post_media_kind, media_asset_id, kind, position)
    values (${labTenantId}::uuid, ${postId}::uuid, 'video', ${assetId}::uuid, 'video', 0)`;
  return { postId, assetId };
}

/** A plain text member post (audience followers) at a fixed instant. */
async function textPost(authorUserId: string, caption: string, createdAt: string): Promise<string> {
  const [row] = await adminSql<{ id: string }[]>`
    insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, created_at)
    values (${labTenantId}::uuid, ${authorUserId}::uuid, ${caption}, 'followers', ${createdAt}::timestamptz)
    returning id::text as id`;
  return row?.id ?? '';
}

const hoursAgo = (hours: number): string => new Date(Date.now() - hours * 3_600_000).toISOString();

type VideoFixture = { textNew: string; processing: string; ready: string; textOld: string };
let videoFixtureOnce: Promise<VideoFixture> | undefined;

/**
 * The video author's four posts, built once for the file (the tracer and the exclusions describe both read it, so either
 * runs alone): newest first they are a text post, a PROCESSING video, a READY video and an older text post, all for
 * followers, and `vfan` follows the author.
 */
function videoFixture(): Promise<VideoFixture> {
  videoFixtureOnce ??= (async () => {
    expect((await follow(people.vfan, people.vid)).status).toBe(200);
    const author = people.vid.userId;
    const textOld = await textPost(author, `${PREFIX}vídeo autor texto antigo`, hoursAgo(4));
    const ready = (
      await videoPost({
        authorUserId: author,
        caption: `${PREFIX}vídeo pronto`,
        status: 'ready',
        createdAt: hoursAgo(3),
      })
    ).postId;
    const processing = (
      await videoPost({
        authorUserId: author,
        caption: `${PREFIX}vídeo processando`,
        status: 'processing',
        createdAt: hoursAgo(2),
      })
    ).postId;
    const textNew = await textPost(author, `${PREFIX}vídeo autor texto novo`, hoursAgo(1));
    return { textNew, processing, ready, textOld };
  })();
  return videoFixtureOnce;
}

describe('author grid exclusions tracer', () => {
  it('1. D-907, GRID-13: a follower and the moderator never see the author’s processing video; the author sees it with media[].status', async () => {
    const fx = await videoFixture();

    const asFollower = await pageOf(
      await grid(people.vid.membershipId, people.vfan.token),
      'the follower reads the video author',
    );
    expect(ids(asFollower.items)).toContain(fx.ready);
    expect(ids(asFollower.items)).not.toContain(fx.processing);

    const asModerator = await pageOf(
      await grid(people.vid.membershipId, tokens.labAdmin),
      'the moderator reads the video author',
    );
    expect(ids(asModerator.items)).toContain(fx.ready);
    expect(ids(asModerator.items)).not.toContain(fx.processing);

    const asAuthor = await pageOf(
      await grid(people.vid.membershipId, people.vid.token),
      'the author reads their own grid',
    );
    expect(ids(asAuthor.items)).toContain(fx.ready);
    expect(ids(asAuthor.items)).toContain(fx.processing);
    const own = asAuthor.items.find((item) => item.id === fx.processing);
    expect(own?.mediaKind).toBe('video');
    expect(own?.media[0]?.status).toBe('processing');
  });
});
