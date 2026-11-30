import { sqlClient } from '@rede-social/core/db';
import { rootLogger } from '@rede-social/core/server/logging';
import { moduleFlags } from '@rede-social/core/server/modules/flags-cache';
import {
  type FeedPage,
  type FeedPost,
  feedAuthorCountSchema,
  feedPageSchema,
} from '@rede-social/module-feed/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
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
// plan 12.7-03: the pinned describes use their own caption and identity prefixes, swept beside the 12.6 ones.
const PIN_PREFIX = 'Teste 12.7-03 ';
const PIN_SHARED = 'grid127';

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
  | 'pfan'
  | 'stat'
  | 'tie'
  | 'micro'
  | 'cnt'
  | 'cfan'
  | 'cstr'
  | 'czero'
  | 'cone'
  | 'cmany'
  | 'csz'
  | 'cvol'
  | 'cmix'
  | 'cbuy',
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
  stat: blank('stat'),
  tie: blank('tie'),
  micro: blank('micro'),
  // plan 12.6-05: the count's author (three posts, one a processing video), its follower, a stranger, authors with zero,
  // one and many posts, the size ladder's author, the volume author, the mixed author and the entitled reader.
  cnt: blank('cnt'),
  cfan: blank('cfan'),
  cstr: blank('cstr'),
  czero: blank('czero'),
  cone: blank('cone'),
  cmany: blank('cmany'),
  csz: blank('csz'),
  cvol: blank('cvol'),
  cmix: blank('cmix'),
  cbuy: blank('cbuy'),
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
  await adminSql`delete from public.feed_posts where caption like ${`${PREFIX}%`} or caption like ${`${PIN_PREFIX}%`}`;
  await adminSql`delete from public.media_assets where filename = ${VIDEO_FILENAME}`;
  const products = adminSql`select id from public.store_products where name like ${`${PREFIX}%`}`;
  await adminSql`delete from public.store_entitlements where product_id in (${products})`;
  await adminSql`delete from public.store_orders where product_id in (${products})`;
  await adminSql`delete from public.store_products where name like ${`${PREFIX}%`}`;
  await adminSql`delete from public.communities where name like ${`${PREFIX}%`} or name like ${`${PIN_PREFIX}%`}`;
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
  await removeIdentitiesByPrefix(PIN_SHARED);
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
  await removeIdentitiesByPrefix(PIN_SHARED);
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

/** Every id of an author's grid, walked page by page at `limit` until the cursor runs out. */
async function walk(membershipId: string, token: string, limit = 2): Promise<string[]> {
  const all: string[] = [];
  let cursor: string | null = null;
  for (let guard = 0; guard < 60; guard += 1) {
    const extra: string = `&limit=${limit}${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`;
    const page: FeedPage = await pageOf(await grid(membershipId, token, extra), 'walk');
    all.push(...ids(page.items));
    cursor = page.nextCursor;
    if (cursor === null) return all;
  }
  throw new Error('the walk did not end: the cursor never ran out');
}

/** `GET /v1/feed/posts/{id}` as `token`: the post page, the rule every tile must satisfy for the SAME viewer. */
const postPage = (postId: string, token: string) => request(`/v1/feed/posts/${postId}`, token);

describe('author grid exclusions', () => {
  const fx = {
    orgA: '',
    orgB: '',
    productA: '',
    productB: '',
    member: '',
    outside: '',
    c1: '',
    c2: '',
    d1: '',
    m1: '',
    xOnly: '',
    supportOrg: '',
  };
  let restoreStore: () => Promise<void> = async () => {};
  let restoreCommunities: () => Promise<void> = async () => {};
  let supportUserId = '';

  const communityPost = async (
    authorUserId: string,
    communityId: string,
    caption: string,
    createdAt: string,
    visibility: 'community' | 'tenant' = 'community',
  ): Promise<string> => {
    const [row] = await adminSql<{ id: string }[]>`
      insert into public.feed_posts
        (tenant_id, author_user_id, caption, visibility, community_id, created_at)
      values (${labTenantId}::uuid, ${authorUserId}::uuid, ${caption}, ${visibility},
              ${communityId}::uuid, ${createdAt}::timestamptz)
      returning id::text as id`;
    return row?.id ?? '';
  };

  const gridIds = async (membershipId: string, token: string, label: string): Promise<string[]> =>
    ids((await pageOf(await grid(membershipId, token, '&limit=25'), label)).items);

  const entitle = async (who: Person): Promise<void> => {
    const res = await request(`/v1/store/products/${fx.productA}/purchase`, who.token, {
      method: 'POST',
      body: JSON.stringify({ expectedAmountCents: 1990 }),
    });
    expect(res.status, `purchase -> ${await res.clone().text()}`).toBe(200);
  };
  const setEntitlement = (who: Person, status: 'active' | 'revoked') =>
    adminSql`
      update public.store_entitlements set status = ${status}
       where product_id = ${fx.productA}::uuid and user_id = ${who.userId}::uuid`;

  beforeAll(async () => {
    restoreStore = await withStoreEnabled('lab');
    restoreCommunities = await withCommunitiesEnabled('lab');
    await videoFixture();
    const [support] = await adminSql<{ user_id: string }[]>`
      select user_id::text as user_id from public.memberships where id = ${staff.supportMembershipId}::uuid`;
    supportUserId = support?.user_id ?? '';

    // Two ORGANIZATION communities of the lab admin, each behind its own product; `buyer` holds the first only.
    for (const [key, name] of [
      ['orgA', 'orgA'],
      ['orgB', 'orgB'],
    ] as const) {
      const created = await request('/v1/communities', tokens.labAdmin, {
        method: 'POST',
        body: JSON.stringify({ name: `${PREFIX}${name}` }),
      });
      expect(created.status, `community ${name}`).toBe(201);
      fx[key] = ((await created.json()) as { id: string }).id;
    }
    for (const [key, name, community, cents] of [
      ['productA', 'produto A', fx.orgA, 1990],
      ['productB', 'produto B', fx.orgB, 990],
    ] as const) {
      const product = await request('/v1/store/products', tokens.labAdmin, {
        method: 'POST',
        body: JSON.stringify({
          name: `${PREFIX}${name}`,
          priceCents: cents,
          communityIds: [community],
        }),
      });
      expect(product.status, `product ${name} -> ${await product.clone().text()}`).toBe(201);
      fx[key] = ((await product.json()) as { id: string }).id;
    }
    await entitle(people.buyer);
    // A MEMBER community of the buyer (never locked by the store).
    const member = await request('/v1/communities', people.buyer.token, {
      method: 'POST',
      body: JSON.stringify({ name: `${PREFIX}comunidade do comprador` }),
    });
    expect(member.status, `member community -> ${await member.clone().text()}`).toBe(201);
    fx.member = ((await member.json()) as { id: string }).id;

    // reader follows the buyer and `x`; `vfan` is the second reader that holds nothing either.
    expect((await follow(people.reader, people.buyer)).status).toBe(200);
    expect((await follow(people.reader, people.x)).status).toBe(200);
    expect((await follow(people.vfan, people.buyer)).status).toBe(200);

    fx.outside = await textPost(
      people.buyer.userId,
      `${PREFIX}comprador fora da comunidade`,
      hoursAgo(5),
    );
    fx.c1 = await communityPost(
      people.buyer.userId,
      fx.orgA,
      `${PREFIX}comprador na org A, 1`,
      hoursAgo(3),
    );
    // The NEWEST organization-voiced post (`visibility = 'tenant'`) of each community: the one RLS admits as the free
    // sample to a locked viewer (`app.feed_sample_post_ids`), the case where only `NOT_LOCKED` keeps it off the grid. A
    // member whose past posts carry that audience (an author later demoted from admin) is how a grid can meet one.
    fx.c2 = await communityPost(
      people.buyer.userId,
      fx.orgA,
      `${PREFIX}comprador na org A, amostra`,
      hoursAgo(2),
      'tenant',
    );
    fx.d1 = await communityPost(
      people.buyer.userId,
      fx.orgB,
      `${PREFIX}comprador na org B, única`,
      hoursAgo(2),
      'tenant',
    );
    fx.m1 = await communityPost(
      people.buyer.userId,
      fx.member,
      `${PREFIX}comprador na comunidade de membros`,
      hoursAgo(1),
    );
    fx.xOnly = await communityPost(people.x.userId, fx.orgA, `${PREFIX}x só na org A`, hoursAgo(1));
    const [org] = await adminSql<{ id: string }[]>`
      insert into public.feed_posts (tenant_id, author_user_id, caption, visibility)
      values (${labTenantId}::uuid, ${supportUserId}::uuid, ${`${PREFIX}aviso do suporte`}, 'tenant')
      returning id::text as id`;
    fx.supportOrg = org?.id ?? '';
  });

  afterAll(async () => {
    await restoreCommunities();
    await restoreStore();
  });

  it('1. D-903, GRID-12, EP-029: a locked community’s posts, the sample included, are absent for the locked reader; an entitlement shows both, its revocation hides both again', async () => {
    const before = await gridIds(people.buyer.membershipId, people.reader.token, 'locked reader');
    expect(before).toContain(fx.outside);
    expect(before).toContain(fx.m1);
    expect(before).not.toContain(fx.c1);
    expect(before).not.toContain(fx.c2);
    expect(before).not.toContain(fx.d1);

    // Positive control, same test: the buyer, who holds the product, lists every one of them.
    const owner = await gridIds(people.buyer.membershipId, people.buyer.token, 'buyer');
    for (const id of [fx.outside, fx.c1, fx.c2, fx.m1]) expect(owner).toContain(id);
    // orgB is behind a product the buyer does not hold: locked for the author too, so it is never a tile of theirs.
    expect(owner).not.toContain(fx.d1);

    await entitle(people.reader);
    const granted = await gridIds(people.buyer.membershipId, people.reader.token, 'entitled');
    expect(granted).toContain(fx.c1);
    expect(granted).toContain(fx.c2);
    expect(granted).not.toContain(fx.d1);

    await setEntitlement(people.reader, 'revoked');
    const revoked = await gridIds(people.buyer.membershipId, people.reader.token, 'revoked');
    expect(revoked).not.toContain(fx.c1);
    expect(revoked).not.toContain(fx.c2);
    expect(revoked).toContain(fx.outside);
  });

  it('2. EP-030, UIC-18: no marker of any hidden post: no lockedCount, no sample, no access key, no extra key, one hidden post or many alike', async () => {
    const res = await grid(people.buyer.membershipId, people.reader.token, '&limit=25');
    const text = await res.clone().text();
    const page = await pageOf(res, 'locked reader');
    expect(Object.keys(page).sort()).toEqual(['items', 'nextCursor']);
    for (const word of ['lockedCount', 'sample', '"access"', 'locked']) {
      expect(text, word).not.toContain(word);
    }
    for (const item of page.items) expect('access' in item).toBe(false);
    // orgA hides two posts, orgB hides one: the page lists neither and carries nothing that tells them apart.
    const listed = ids(page.items);
    expect(listed.filter((id) => [fx.c1, fx.c2, fx.d1].includes(id))).toEqual([]);
    // The keys of a tile equal the keys of a tile on the owner's own page.
    const own = await pageOf(await grid(people.buyer.membershipId, people.buyer.token), 'buyer');
    expect(Object.keys(page.items[0] ?? {}).sort()).toEqual(Object.keys(own.items[0] ?? {}).sort());
  });

  it('3. UIC-18, EP-006: a person whose only posts are in the locked community reads 200 { items: [], nextCursor: null }', async () => {
    const res = await grid(people.x.membershipId, people.reader.token, '&limit=25');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items: [], nextCursor: null });
    // Positive control: the post exists and is listed once the author holds the product (so the empty page above was
    // the lock, not a missing fixture); the reader, who holds nothing, still reads the empty page.
    await entitle(people.x);
    expect(await gridIds(people.x.membershipId, people.reader.token, 'x entitled, reader')).toEqual(
      [],
    );
    expect(await gridIds(people.x.membershipId, people.x.token, 'x own, entitled')).toEqual([
      fx.xOnly,
    ]);
    await setEntitlement(people.x, 'revoked');
    expect(await gridIds(people.x.membershipId, people.x.token, 'x own, revoked')).toEqual([]);
  });

  it('4. D-903, D-74: with communities ON a member community’s post stays; with communities OFF every community post goes and a plain post stays', async () => {
    const on = await gridIds(people.buyer.membershipId, people.vfan.token, 'communities on');
    expect(on).toContain(fx.m1);
    expect(on).toContain(fx.outside);

    const restore = await setLabModule('communities', false);
    try {
      const off = await gridIds(people.buyer.membershipId, people.vfan.token, 'communities off');
      expect(off).not.toContain(fx.m1);
      expect(off).not.toContain(fx.c1);
      expect(off).not.toContain(fx.c2);
      expect(off).toContain(fx.outside);
      // The buyer's own page follows the same rule: community posts simply stop being listed.
      const own = await gridIds(people.buyer.membershipId, people.buyer.token, 'buyer, off');
      expect(own).toEqual([fx.outside]);
    } finally {
      await restore();
    }
    expect(
      await gridIds(people.buyer.membershipId, people.vfan.token, 'communities back on'),
    ).toContain(fx.m1);
  });

  it('5. GRID-13, EP-031, EP-033, EP-034, EP-035: every asset status, a soft-deleted asset, the true position and readiness read at request time', async () => {
    expect((await follow(people.vfan, people.stat)).status).toBe(200);
    const statuses: AssetStatus[] = ['pending', 'processing', 'ready', 'failed', 'rejected'];
    const byStatus = new Map<string, string>();
    for (const [index, status] of statuses.entries()) {
      const { postId } = await videoPost({
        authorUserId: people.stat.userId,
        caption: `${PREFIX}status ${status}`,
        status,
        createdAt: hoursAgo(20 - index),
      });
      byStatus.set(status, postId);
    }
    const deleted = await videoPost({
      authorUserId: people.stat.userId,
      caption: `${PREFIX}status apagado`,
      status: 'ready',
      createdAt: hoursAgo(10),
      deletedAsset: true,
    });
    const mid = await textPost(people.stat.userId, `${PREFIX}status texto`, hoursAgo(8));

    const asFollower = await gridIds(people.stat.membershipId, people.vfan.token, 'follower');
    const asModerator = await gridIds(people.stat.membershipId, tokens.labAdmin, 'moderator');
    const asAuthorPage = await pageOf(
      await grid(people.stat.membershipId, people.stat.token, '&limit=25'),
      'author',
    );
    const asAuthor = ids(asAuthorPage.items);
    // Open viewers list `ready` and the text post only; the moderator is not the author.
    for (const list of [asFollower, asModerator]) {
      expect(list).toContain(byStatus.get('ready'));
      expect(list).toContain(mid);
      for (const status of ['pending', 'processing', 'failed', 'rejected']) {
        expect(list, status).not.toContain(byStatus.get(status));
      }
      expect(list).not.toContain(deleted.postId);
    }
    // The author lists every one, with the status on the asset.
    for (const [status, id] of byStatus) {
      const item = asAuthorPage.items.find((entry) => entry.id === id);
      expect(item, status).toBeDefined();
      expect(item?.media[0]?.status, status).toBe(status);
    }
    const gone = asAuthorPage.items.find((entry) => entry.id === deleted.postId);
    expect(gone?.mediaKind).toBe('video');
    expect(gone?.media).toEqual([]);
    // EP-034: the author's list is the true order by created_at desc, not "own posts first".
    const stamps = asAuthorPage.items.map((item) => item.createdAt);
    expect([...stamps].sort().reverse()).toEqual(stamps);
    expect(asAuthor.indexOf(mid)).toBeLessThan(asAuthor.indexOf(deleted.postId));
    expect(asAuthor.indexOf(deleted.postId)).toBeLessThan(
      asAuthor.indexOf(byStatus.get('rejected') ?? ''),
    );

    // EP-035: the asset turns ready and the VERY NEXT follower read lists the post, no cache between.
    const processing = byStatus.get('processing') ?? '';
    expect(
      await gridIds(people.stat.membershipId, people.vfan.token, 'before ready'),
    ).not.toContain(processing);
    await adminSql`
      update public.media_assets
         set status = 'ready', ready_at = now(), playback_id = ${`pb-${crypto.randomUUID()}`}, duration_seconds = 15
       where id in (select media_asset_id from public.feed_post_media where post_id = ${processing}::uuid)`;
    expect(await gridIds(people.stat.membershipId, people.vfan.token, 'after ready')).toContain(
      processing,
    );
  });

  it('6. EP-032, EP-034: one ready and one processing video: the follower lists one tile, the author two, differing by exactly the processing post, at its true position', async () => {
    const video = await videoFixture();
    const follower = await gridIds(people.vid.membershipId, people.vfan.token, 'follower');
    const author = await gridIds(people.vid.membershipId, people.vid.token, 'author');
    expect(follower).toEqual([video.textNew, video.ready, video.textOld]);
    expect(author).toEqual([video.textNew, video.processing, video.ready, video.textOld]);
    expect(author.filter((id) => !follower.includes(id))).toEqual([video.processing]);
    // The post page serves the author's processing video: a tap never lands on a 404.
    expect((await postPage(video.processing, people.vid.token)).status).toBe(200);
  });

  it('7. GRID-17, EP-048, EP-049, T-12.6-23: the block instant: the lock for the blocker, identical to the blocked member’s and a stranger’s, the post page 404 for the blocker', async () => {
    const [first, second] = [
      await textPost(people.blk.userId, `${PREFIX}blk um`, hoursAgo(2)),
      await textPost(people.blk.userId, `${PREFIX}blk dois`, hoursAgo(1)),
    ];
    // A post inside a MEMBER community is readable by the whole tenant (D-701): the post page answers it with no
    // follow, so the only thing that can turn it into a 404 for the blocker is `NOT_BLOCKED_AUTHOR`.
    const inCommunity = await communityPost(
      people.blk.userId,
      fx.member,
      `${PREFIX}blk na comunidade`,
      hoursAgo(0.5),
    );
    expect((await follow(people.blkfan, people.blk)).status).toBe(200);
    const before = await gridIds(people.blk.membershipId, people.blkfan.token, 'before the block');
    expect(before).toEqual([inCommunity, second, first]);
    for (const id of before) expect((await postPage(id, people.blkfan.token)).status).toBe(200);

    const block = await request('/v1/blocks', people.blkfan.token, {
      method: 'POST',
      body: JSON.stringify({ userId: people.blk.userId }),
    });
    expect(block.status).toBeLessThan(300);
    try {
      const blocker = await grid(people.blk.membershipId, people.blkfan.token);
      const blocked = await grid(people.blkfan.membershipId, people.blk.token);
      const stranger = await grid(people.blk.membershipId, people.stranger.token);
      for (const res of [blocker, blocked, stranger]) expect(res.status).toBe(403);
      const headerNames = [blocker, blocked, stranger].map((res) =>
        JSON.stringify(
          [...res.headers.entries()].filter(([name]) => name !== 'x-request-id').sort(),
        ),
      );
      const blockerText = await bodyText(blocker);
      expect(await bodyText(blocked)).toBe(blockerText);
      expect(await bodyText(stranger)).toBe(blockerText);
      expect(JSON.parse(blockerText).error.details).toEqual({ access: 'follow_required' });
      expect(blockerText.toLowerCase()).not.toContain('block');
      for (const headers of headerNames) expect(headers.toLowerCase()).not.toContain('block');
      // The post page answers the blocker the bare 404 for the post the follow does not gate (NOT_BLOCKED_AUTHOR is
      // what turns it into a miss), and for the followers-audience posts the SAME 403 an ordinary stranger gets.
      const hiddenPage = await postPage(inCommunity, people.blkfan.token);
      expect(hiddenPage.status).toBe(404);
      const hiddenBody = (await hiddenPage.json()) as Envelope;
      expect(hiddenBody.error.code).toBe('NOT_FOUND');
      expect(hiddenBody.error.details).toBeUndefined();
      for (const id of [first, second]) {
        const asBlocker = await postPage(id, people.blkfan.token);
        const asStranger = await postPage(id, people.stranger.token);
        expect(asBlocker.status, id).toBe(403);
        expect(await bodyText(asBlocker)).toBe(await bodyText(asStranger));
      }
    } finally {
      const unblock = await request(`/v1/blocks/${people.blk.userId}`, people.blkfan.token, {
        method: 'DELETE',
      });
      expect(unblock.status).toBeLessThan(300);
    }
  });

  it('8. D-901, GRID-06, EP-016, EP-017, EP-018: every tile is served by the post page for the SAME viewer; the excluded posts are not tiles; no viewer kind lists nothing vacuously', async () => {
    const video = await videoFixture();
    // [grid owner, viewer, a tile is expected]. The stranger gets the lock and no id; the support session reads its OWN grid.
    const matrix: { name: string; membershipId: string; token: string; expectTiles: boolean }[] = [
      {
        name: 'author (video)',
        membershipId: people.vid.membershipId,
        token: people.vid.token,
        expectTiles: true,
      },
      {
        name: 'follower (video)',
        membershipId: people.vid.membershipId,
        token: people.vfan.token,
        expectTiles: true,
      },
      {
        name: 'moderator (video)',
        membershipId: people.vid.membershipId,
        token: tokens.labAdmin,
        expectTiles: true,
      },
      {
        name: 'author (community)',
        membershipId: people.buyer.membershipId,
        token: people.buyer.token,
        expectTiles: true,
      },
      {
        name: 'follower, locked (community)',
        membershipId: people.buyer.membershipId,
        token: people.reader.token,
        expectTiles: true,
      },
      {
        name: 'moderator (community)',
        membershipId: people.buyer.membershipId,
        token: tokens.labAdmin,
        expectTiles: true,
      },
      {
        name: 'support, own',
        membershipId: staff.supportMembershipId,
        token: tokens.labSupport,
        expectTiles: true,
      },
    ];
    for (const row of matrix) {
      const walked = await walk(row.membershipId, row.token, 2);
      expect(new Set(walked).size, `${row.name}: no repeat`).toBe(walked.length);
      if (row.expectTiles)
        expect(walked.length, `${row.name}: at least one tile`).toBeGreaterThan(0);
      for (const id of walked) {
        const res = await postPage(id, row.token);
        expect(res.status, `${row.name}: tile ${id} served by the post page`).toBe(200);
      }
    }
    // The relation is a SUBSET, not equality: excluded posts are not tiles for the viewer that must not see them.
    const followerWalk = await walk(people.vid.membershipId, people.vfan.token, 2);
    expect(followerWalk).not.toContain(video.processing);
    expect((await postPage(video.processing, people.vid.token)).status).toBe(200);
    const lockedWalk = await walk(people.buyer.membershipId, people.reader.token, 2);
    expect(lockedWalk).not.toContain(fx.c2);
    expect(lockedWalk).not.toContain(fx.d1);
    // ...and the sample IS served by the post page to that same viewer (marked, read-only): excluded by design, not
    // by accident, so the grid is a strict subset of what the post page serves.
    const sample = await postPage(fx.c2, people.reader.token);
    expect(sample.status).toBe(200);
    expect(((await sample.json()) as { access?: string }).access).toBe('sample');
    // The stranger gets the lock and no id at all.
    const lock = await grid(people.vid.membershipId, people.stranger.token);
    await lockOf(lock, 'stranger');
  });
});

describe('author grid paging', () => {
  /** `count` live posts of `authorUserId`, one second apart, newest first by index 0. Returns their ids newest first. */
  const manyPosts = async (authorUserId: string, count: number, tag: string): Promise<string[]> => {
    const rows = await adminSql<{ id: string }[]>`
      insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, created_at)
      select ${labTenantId}::uuid, ${authorUserId}::uuid, ${`${PREFIX}${tag} `} || g, 'followers',
             now() - (g * interval '1 second') - interval '1 hour'
        from generate_series(1, ${count}::int) g
      returning id::text as id`;
    return rows.map((row) => row.id);
  };

  const pageAt = async (membershipId: string, token: string, extra: string) =>
    pageOf(await grid(membershipId, token, extra), `limit page ${extra}`);

  beforeAll(async () => {
    for (const author of [people.pager, people.tie, people.micro, people.empty, people.other]) {
      expect((await follow(people.pfan, author)).status).toBe(200);
    }
  });

  it('1. D-909, EP-004: 26 posts page as 24 + 2, and a page of exactly 24 with no 25th has a null cursor; with a 25th it is non-null', async () => {
    const all = await manyPosts(people.pager.userId, 26, 'pager');
    const first = await pageAt(people.pager.membershipId, people.pfan.token, '&limit=24');
    expect(first.items).toHaveLength(24);
    expect(first.nextCursor).not.toBeNull();
    const second = await pageAt(
      people.pager.membershipId,
      people.pfan.token,
      `&limit=24&cursor=${encodeURIComponent(first.nextCursor ?? '')}`,
    );
    expect(second.items).toHaveLength(2);
    expect(second.nextCursor).toBeNull();
    expect([...ids(first.items), ...ids(second.items)].sort()).toEqual([...all].sort());

    // Exactly 24 and no 25th: a null cursor, so no "load more" ever comes back empty.
    const exact = await manyPosts(people.empty.userId, 24, 'empty');
    const full = await pageAt(people.empty.membershipId, people.pfan.token, '&limit=24');
    expect(full.items).toHaveLength(24);
    expect(full.nextCursor).toBeNull();
    // With a 25th the cursor appears, and it leads to exactly that one post.
    const [extra] = await manyPosts(people.empty.userId, 1, 'empty extra');
    expect(extra).toBeDefined();
    await adminSql`update public.feed_posts set created_at = now() - interval '2 hours' where id = ${extra ?? ''}::uuid`;
    const over = await pageAt(people.empty.membershipId, people.pfan.token, '&limit=24');
    expect(over.items).toHaveLength(24);
    expect(over.nextCursor).not.toBeNull();
    const rest = await pageAt(
      people.empty.membershipId,
      people.pfan.token,
      `&limit=24&cursor=${encodeURIComponent(over.nextCursor ?? '')}`,
    );
    expect(ids(rest.items)).toEqual([extra]);
    expect(exact).toHaveLength(24);
  });

  it('2. EP-004: limit=1 and limit=25 answer 200, limit=0 and limit=26 answer 400', async () => {
    for (const limit of [1, 25]) {
      expect(
        (await grid(people.pager.membershipId, people.pfan.token, `&limit=${limit}`)).status,
      ).toBe(200);
    }
    for (const limit of [0, 26]) {
      const res = await grid(people.pager.membershipId, people.pfan.token, `&limit=${limit}`);
      expect(res.status, `limit=${limit}`).toBe(400);
      expect(((await res.json()) as Envelope).error.code).toBe('VALIDATION_FAILED');
    }
  });

  it('3. EP-005: two posts with the IDENTICAL created_at come out in id desc order and a limit=1 walk returns each exactly once', async () => {
    const stamp = new Date(Date.now() - 7_200_000).toISOString();
    const rows = await adminSql<{ id: string }[]>`
      insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, created_at)
      select ${labTenantId}::uuid, ${people.tie.userId}::uuid, ${`${PREFIX}tie `} || g, 'followers', ${stamp}::timestamptz
        from generate_series(1, 2) g
      returning id::text as id`;
    const expected = rows
      .map((row) => row.id)
      .sort()
      .reverse();
    const large = ids(
      (await pageAt(people.tie.membershipId, people.pfan.token, '&limit=25')).items,
    );
    expect(large).toEqual(expected);
    const walked = await walk(people.tie.membershipId, people.pfan.token, 1);
    expect(walked).toEqual(expected);
    expect(new Set(walked).size).toBe(2);
  });

  it('4. EP-008: two posts ONE MICROSECOND apart are ordered correctly and a limit=1 walk neither skips nor repeats one', async () => {
    const [older] = await adminSql<{ id: string }[]>`
      insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, created_at)
      values (${labTenantId}::uuid, ${people.micro.userId}::uuid, ${`${PREFIX}micro velha`}, 'followers',
              '2026-11-20 10:00:00.000001+00'::timestamptz)
      returning id::text as id`;
    const [newer] = await adminSql<{ id: string }[]>`
      insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, created_at)
      values (${labTenantId}::uuid, ${people.micro.userId}::uuid, ${`${PREFIX}micro nova`}, 'followers',
              '2026-11-20 10:00:00.000002+00'::timestamptz)
      returning id::text as id`;
    // The microseconds are really stored (the fixture is not rounded away by the driver).
    const [stored] = await adminSql<{ same: boolean }[]>`
      select (select created_at from public.feed_posts where id = ${newer?.id ?? ''}::uuid)
           > (select created_at from public.feed_posts where id = ${older?.id ?? ''}::uuid) as same`;
    expect(stored?.same).toBe(true);
    const large = ids(
      (await pageAt(people.micro.membershipId, people.pfan.token, '&limit=25')).items,
    );
    expect(large).toEqual([newer?.id, older?.id]);
    expect(await walk(people.micro.membershipId, people.pfan.token, 1)).toEqual([
      newer?.id,
      older?.id,
    ]);
  });

  it('5. EP-007: a full grid walk equals the same author’s posts taken from the ordinary Inicio page, in the one ordering', async () => {
    // The admin's organization posts are the ones Inicio lists, so the comparison is theirs: Inicio filtered to the
    // admin's membership id against the admin's own grid, both walked to the end.
    const admin = await adminSql<{ user_id: string }[]>`
      select user_id::text as user_id from public.memberships where id = ${staff.adminMembershipId}::uuid`;
    const adminUserId = admin[0]?.user_id ?? '';
    const base = Date.now() - 10_800_000;
    for (let i = 0; i < 5; i++) {
      await adminSql`
        insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, created_at)
        values (${labTenantId}::uuid, ${adminUserId}::uuid, ${`${PREFIX}inicio ${i}`}, 'tenant',
                ${new Date(base - Math.floor(i / 2) * 1_000).toISOString()}::timestamptz)`;
    }
    const gridWalk = await walk(staff.adminMembershipId, tokens.labAdmin, 3);
    expect(gridWalk.length).toBeGreaterThanOrEqual(5);

    const inicio: string[] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 60; guard += 1) {
      const url: string = `/v1/feed?limit=25${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`;
      const page: FeedPage = await pageOf(await request(url, tokens.labAdmin), 'inicio');
      for (const item of page.items) {
        if (item.author.membershipId === staff.adminMembershipId) inicio.push(item.id);
      }
      cursor = page.nextCursor;
      if (cursor === null) break;
    }
    expect(inicio).toEqual(gridWalk);
  });

  it('6. EP-006: an author with no visible post answers 200 { items: [], nextCursor: null } to an open viewer, never 404', async () => {
    const res = await grid(people.other.membershipId, people.pfan.token, '&limit=24');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items: [], nextCursor: null });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Plan 12.6-05: the count of the grid (GRID-14, GRID-15; D-902, D-910): `GET /v1/feed/authors/{membershipId}/count`.
// ---------------------------------------------------------------------------------------------------------------------

/** `GET /v1/feed/authors/{membershipId}/count` as `token`, on the lab host unless told otherwise. */
const countRoute = (membershipId: string, token: string, extra = '', host = HOSTS.lab) =>
  request(`/v1/feed/authors/${membershipId}/count${extra}`, token, {}, host);

/** The parsed `{ count }` of a 200, through the published contract. */
async function countOf(res: Response, label: string): Promise<number> {
  expect(res.status, `${label} -> ${res.status}`).toBe(200);
  return feedAuthorCountSchema.parse(await res.json()).count;
}

describe('author grid count tracer', () => {
  it('1. D-910, GRID-14: the author’s count of their own grid is 3 (a processing video included) and equals the tiles a full walk returns', async () => {
    const author = people.cnt;
    await textPost(author.userId, `${PREFIX}cnt texto um`, hoursAgo(3));
    await textPost(author.userId, `${PREFIX}cnt texto dois`, hoursAgo(2));
    await videoPost({
      authorUserId: author.userId,
      caption: `${PREFIX}cnt vídeo processando`,
      status: 'processing',
      createdAt: hoursAgo(1),
    });

    const count = await countOf(await countRoute(author.membershipId, author.token), 'own count');
    expect(count).toBe(3);
    const walked = await walk(author.membershipId, author.token, 24);
    expect(walked).toHaveLength(3);
    expect(count).toBe(walked.length);
  });
});

/** Everything the API process writes through the root logger's destination while `run` executes (the account-deletion way). */
async function captureLogs(run: () => Promise<void>): Promise<string[]> {
  const streamKey = Object.getOwnPropertySymbols(rootLogger).find(
    (symbol) => symbol.description === 'pino.stream',
  );
  if (!streamKey) throw new Error('pino stream symbol not found');
  const stream = (rootLogger as unknown as Record<symbol, { write: (chunk: string) => unknown }>)[
    streamKey
  ];
  if (!stream) throw new Error('pino stream not found');
  const lines: string[] = [];
  const original = stream.write.bind(stream);
  const spy = vi.spyOn(stream, 'write').mockImplementation((chunk: string) => {
    lines.push(String(chunk));
    return original(chunk);
  });
  try {
    await run();
  } finally {
    spy.mockRestore();
  }
  return lines;
}

/** A refused answer's headers, without the two that differ per request. */
const headersOf = (res: Response): string =>
  JSON.stringify(
    [...res.headers.entries()]
      .filter(([name]) => name !== 'x-request-id' && name !== 'date')
      .sort(),
  );

describe('author grid count', () => {
  beforeAll(async () => {
    // cfan follows the authors the equality cases read as a plain follower; cbuy follows the mixed author.
    for (const author of [
      people.cnt,
      people.csz,
      people.cmix,
      people.czero,
      people.cone,
      people.cmany,
    ]) {
      expect((await follow(people.cfan, author)).status).toBe(200);
    }
    expect((await follow(people.cbuy, people.cmix)).status).toBe(200);
    await textPost(people.cone.userId, `${PREFIX}cone único`, hoursAgo(2));
    for (let i = 0; i < 5; i += 1) {
      await textPost(people.cmany.userId, `${PREFIX}cmany ${i}`, hoursAgo(10 + i));
    }
  });

  it('1. EP-043, GRID-16: an unknown id and another tenant’s id are the SAME bare 404 on the count route and on the list; the host mismatch is refused first', async () => {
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
              ${`${PREFIX}contagem da demo`}, 'followers')`;

    const restoreDemo = await withSocialEnabled('demo');
    try {
      const listUnknown = await bodyText(await grid(UNKNOWN_UUID, people.cfan.token));
      const unknown = await countRoute(UNKNOWN_UUID, people.cfan.token);
      expect(unknown.status).toBe(404);
      const unknownText = await bodyText(unknown);
      expect(unknownText).toBe(listUnknown);
      const envelope = JSON.parse(unknownText) as Envelope;
      expect(envelope.error.code).toBe('NOT_FOUND');
      expect(envelope.error.details).toBeUndefined();

      // The lab session asking the demo tenant's membership id on the lab host: a miss byte-identical to the unknown uuid.
      const foreign = await countRoute(demoMembershipId, people.cfan.token);
      expect(foreign.status).toBe(404);
      expect(await bodyText(foreign)).toBe(unknownText);
      const foreignAdmin = await countRoute(demoMembershipId, tokens.labAdmin);
      expect(foreignAdmin.status).toBe(404);
      expect(await bodyText(foreignAdmin)).toBe(unknownText);

      // Positive control: the SAME id on the demo host with the demo member's token resolves there and counts only there.
      const ownCount = await countOf(
        await countRoute(demoMembershipId, tokens.demoMember, '', HOSTS.demo),
        'demo member, demo host',
      );
      expect(ownCount).toBeGreaterThan(0);

      // A lab session on the demo host, and the demo token on the lab host: refused before anything is read.
      const mismatch = await countRoute(demoMembershipId, people.cfan.token, '', HOSTS.demo);
      expect(mismatch.status).toBe(403);
      const mismatchText = await mismatch.text();
      expect(JSON.parse(mismatchText).error.code).toBe('TENANT_HOST_MISMATCH');
      const cross = await countRoute(people.cnt.membershipId, tokens.demoMember);
      expect(cross.status).toBe(403);
      const crossText = await cross.text();
      expect(JSON.parse(crossText).error.code).toBe('TENANT_HOST_MISMATCH');
      for (const text of [unknownText, mismatchText, crossText]) {
        expect(text).not.toContain('contagem da demo');
        expect(text).not.toContain('rede-demo');
        expect(text).not.toContain(demoMembershipId);
      }
    } finally {
      await restoreDemo();
    }
  });

  it('2. EP-044, GRID-10: a staff target is the bare 404 of an unknown uuid, even for the moderator; the admin’s own count equals the admin’s own walk', async () => {
    const unknownText = await bodyText(await countRoute(UNKNOWN_UUID, people.cstr.token));
    for (const [membershipId, token, label] of [
      [staff.adminMembershipId, people.cstr.token, 'a member asks the admin'],
      [staff.supportMembershipId, people.cstr.token, 'a member asks the support'],
      [staff.supportMembershipId, tokens.labAdmin, 'the moderator asks the support'],
    ] as const) {
      const res = await countRoute(membershipId, token);
      expect(res.status, label).toBe(404);
      expect(await bodyText(res), label).toBe(unknownText);
    }
    // The admin's own count is the organization posts only, and equals the tiles of their own grid.
    const own = await countOf(
      await countRoute(staff.adminMembershipId, tokens.labAdmin),
      'admin own',
    );
    const walked = await walk(staff.adminMembershipId, tokens.labAdmin, 24);
    expect(own).toBeGreaterThan(0);
    expect(own).toBe(walked.length);
  });

  it('3. EP-044, D-900: social off is 404 MODULE_DISABLED for a member target in the ROLE-06 order (support included), the admin count stays open; feed off is the module 404', async () => {
    const codeOf = async (res: Response) => ((await res.json()) as Envelope).error.code;
    const restore = await setLabModule('social', false);
    try {
      for (const [token, label] of [
        [people.cnt.token, 'the author themself'],
        [people.cfan.token, 'a follower'],
        [tokens.labAdmin, 'the moderator'],
        [tokens.labSupport, 'a support session (404 before 403)'],
      ] as const) {
        const res = await countRoute(people.cnt.membershipId, token);
        expect(res.status, label).toBe(404);
        expect(await codeOf(res), label).toBe('MODULE_DISABLED');
      }
      const adminOwn = await countOf(
        await countRoute(staff.adminMembershipId, tokens.labAdmin),
        'admin own, social off',
      );
      expect(adminOwn).toBe((await walk(staff.adminMembershipId, tokens.labAdmin, 24)).length);
    } finally {
      await restore();
    }
    const restoreFeed = await setLabModule('feed', false);
    try {
      for (const [membershipId, token] of [
        [people.cnt.membershipId, people.cnt.token],
        [people.cnt.membershipId, people.cfan.token],
        [staff.adminMembershipId, tokens.labAdmin],
      ] as const) {
        const res = await countRoute(membershipId, token);
        expect(res.status).toBe(404);
        expect(await codeOf(res)).toBe('MODULE_DISABLED');
      }
    } finally {
      await restoreFeed();
    }
    // Back on: the same member answer is a number again.
    expect(
      await countOf(await countRoute(people.cnt.membershipId, people.cfan.token), 'back on'),
    ).toBe(2);
  });

  it('4. GRID-15: a real support session asking a MEMBER gets the bare 403 the list gives (it cannot follow), not the lock', async () => {
    const res = await countRoute(people.cnt.membershipId, tokens.labSupport);
    expect(res.status).toBe(403);
    const text = await bodyText(res);
    const envelope = JSON.parse(text) as Envelope;
    expect(envelope.error.code).toBe('FORBIDDEN');
    expect(envelope.error.details).toBeUndefined();
    expect(text).toBe(await bodyText(await grid(people.cnt.membershipId, tokens.labSupport)));
  });

  it('5. EP-041, T-12.6-29: the lock for a stranger, a blocker and a blocked member is the byte-identical 403 for an author with zero, one and many posts, equal to the list’s, with no number anywhere', async () => {
    const lockOfCount = async (membershipId: string, token: string, label: string) => {
      const res = await countRoute(membershipId, token);
      const headers = headersOf(res);
      const text = await bodyText(res.clone());
      await lockOf(res, label);
      return { text, headers };
    };
    const zero = await lockOfCount(people.czero.membershipId, people.cstr.token, 'zero posts');
    const one = await lockOfCount(people.cone.membershipId, people.cstr.token, 'one post');
    const many = await lockOfCount(people.cmany.membershipId, people.cstr.token, 'many posts');
    expect(one.text).toBe(zero.text);
    expect(many.text).toBe(zero.text);
    expect(one.headers).toBe(zero.headers);
    expect(many.headers).toBe(zero.headers);
    expect(JSON.parse(zero.text).error.details).toEqual({ access: 'follow_required' });
    // No digit that could be a count in the refused body, and no `count` key or word.
    expect(zero.text).not.toMatch(/\d/);
    expect(zero.text).not.toContain('count');
    expect(zero.headers.toLowerCase()).not.toContain('count');
    // The list's lock for the same stranger and author is the same bytes.
    expect(zero.text).toBe(
      await bodyText(await grid(people.cmany.membershipId, people.cstr.token)),
    );

    // A block between the pair gives the same body for the blocker and for the blocked member.
    expect((await follow(people.cstr, people.cmany)).status).toBe(200);
    expect((await follow(people.cmany, people.cstr)).status).toBe(200);
    const block = await request('/v1/blocks', people.cmany.token, {
      method: 'POST',
      body: JSON.stringify({ userId: people.cstr.userId }),
    });
    expect(block.status).toBeLessThan(300);
    try {
      const fromBlocked = await lockOfCount(
        people.cmany.membershipId,
        people.cstr.token,
        'the blocked member',
      );
      const fromBlocker = await lockOfCount(
        people.cstr.membershipId,
        people.cmany.token,
        'the blocker',
      );
      expect(fromBlocked.text).toBe(zero.text);
      expect(fromBlocker.text).toBe(zero.text);
      expect(fromBlocker.text.toLowerCase()).not.toContain('block');
    } finally {
      const unblock = await request(`/v1/blocks/${people.cstr.userId}`, people.cmany.token, {
        method: 'DELETE',
      });
      expect(unblock.status).toBeLessThan(300);
    }
  });

  it('6. GRID-04, T-12.6-29: a refused count costs ZERO feed statements (lock, miss, staff target, bare 403), beside a positive control; a query key reads nothing', async () => {
    for (const [membershipId, token, status, label] of [
      [people.cmany.membershipId, people.cstr.token, 403, 'the lock'],
      [UNKNOWN_UUID, people.cstr.token, 404, 'a miss'],
      [staff.adminMembershipId, people.cstr.token, 404, 'a staff target'],
      [people.cmany.membershipId, tokens.labSupport, 403, 'the bare 403'],
    ] as const) {
      const refused = await measured(() => countRoute(membershipId, token));
      expect(refused.res.status, label).toBe(status);
      expect(refused.calls, label).toBe(0);
      await refused.res.text();
    }
    for (const extra of ['?cursor=x', '?limit=3', `?authorId=${UNKNOWN_UUID}`, '?x=1']) {
      const { res, calls } = await measured(() =>
        countRoute(people.cmany.membershipId, people.cfan.token, extra),
      );
      expect(res.status, extra).toBe(400);
      expect(((await res.json()) as Envelope).error.code, extra).toBe('VALIDATION_FAILED');
      expect(calls, `${extra} reads no feed table`).toBe(0);
    }
    for (const bad of [' ', '%20', 'não-é-uuid', `${people.cmany.membershipId}%0A`]) {
      const res = await request(`/v1/feed/authors/${bad}/count`, people.cfan.token);
      expect(res.status, JSON.stringify(bad)).toBe(400);
      await res.text();
    }
    // Positive control: an OPEN count measures above zero, so the zeros above are not vacuous.
    const open = await measured(() => countRoute(people.cmany.membershipId, people.cfan.token));
    expect(open.res.status).toBe(200);
    expect(open.calls).toBeGreaterThan(0);
    expect(feedAuthorCountSchema.parse(await open.res.json()).count).toBe(5);
  });

  it('7. EP-042, EP-045: follow gives the number, unfollow the lock again with no cached count between, and the log lines carry ids and booleans only', async () => {
    await lockOf(await countRoute(people.cone.membershipId, people.cstr.token), 'before following');
    expect((await follow(people.cstr, people.cone)).status).toBe(200);
    const lines = await captureLogs(async () => {
      expect(
        await countOf(await countRoute(people.cone.membershipId, people.cstr.token), 'followed'),
      ).toBe(1);
    });
    // A live count: a post written now is in the VERY NEXT read.
    await textPost(people.cone.userId, `${PREFIX}cone segundo`, hoursAgo(1));
    expect(
      await countOf(await countRoute(people.cone.membershipId, people.cstr.token), 'a second post'),
    ).toBe(2);
    expect((await unfollow(people.cstr, people.cone)).status).toBe(200);
    await lockOf(await countRoute(people.cone.membershipId, people.cstr.token), 'after unfollow');

    // EP-045: the line the count writes names ids and booleans, never the number.
    const events = lines.filter((line) => line.includes('feed.author_count'));
    expect(events.length, 'the open count wrote its line').toBeGreaterThan(0);
    for (const line of events) {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      expect(Object.keys(parsed)).not.toContain('count');
      expect(Object.keys(parsed)).not.toContain('n');
      expect(typeof parsed.self).toBe('boolean');
      expect(typeof parsed.canModerate).toBe('boolean');
    }
    for (const line of lines) expect(line).not.toMatch(/"(count|total|n)":\d/);
    // The refused reads write no `feed.author_count` line at all.
    const refusedLines = await captureLogs(async () => {
      await (await countRoute(people.cone.membershipId, people.cstr.token)).text();
    });
    expect(refusedLines.filter((line) => line.includes('feed.author_count'))).toEqual([]);
  });
});

describe('author grid count equals tiles walked', () => {
  /** `n` live followers-audience posts of `authorUserId`, one second apart, returned newest first. */
  const addPosts = async (authorUserId: string, n: number, tag: string, audience = 'followers') => {
    await adminSql`
      insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, created_at)
      select ${labTenantId}::uuid, ${authorUserId}::uuid, ${`${PREFIX}${tag} `} || g, ${audience},
             now() - (g * interval '1 second') - interval '90 minutes'
        from generate_series(1, ${n}::int) g`;
  };

  /** The count and the full walk of one grid for one viewer: the two numbers a profile shows and a grid scrolls to. */
  const both = async (membershipId: string, token: string, label: string) => {
    const count = await countOf(await countRoute(membershipId, token), `${label}: count`);
    const walked = await walk(membershipId, token, 24);
    expect(new Set(walked).size, `${label}: no repeat`).toBe(walked.length);
    return { count, walked };
  };

  it('1. EP-036, EP-038, EP-037: at 0, 1, 24 and 25 visible posts the count equals the walk for the author (with a processing video), a follower, the moderator and a support session reading its own', async () => {
    const [support] = await adminSql<{ user_id: string }[]>`
      select user_id::text as user_id from public.memberships where id = ${staff.supportMembershipId}::uuid`;
    const supportUserId = support?.user_id ?? '';
    const base = await both(staff.supportMembershipId, tokens.labSupport, 'support baseline');
    // The author carries one PROCESSING video the whole time: only the author's own count includes it.
    const processing = await videoPost({
      authorUserId: people.csz.userId,
      caption: `${PREFIX}csz vídeo processando`,
      status: 'processing',
      createdAt: hoursAgo(1),
    });

    let size = 0;
    for (const target of [0, 1, 24, 25]) {
      const add = target - size;
      if (add > 0) {
        await addPosts(people.csz.userId, add, `csz ${target}`);
        await addPosts(supportUserId, add, `suporte ${target}`, 'tenant');
      }
      size = target;
      const asAuthor = await both(people.csz.membershipId, people.csz.token, `author @${size}`);
      const asFollower = await both(
        people.csz.membershipId,
        people.cfan.token,
        `follower @${size}`,
      );
      const asModerator = await both(
        people.csz.membershipId,
        tokens.labAdmin,
        `moderator @${size}`,
      );
      const asSupport = await both(
        staff.supportMembershipId,
        tokens.labSupport,
        `support @${size}`,
      );

      expect(asFollower.count, `follower @${size}`).toBe(size);
      expect(asModerator.count, `moderator @${size}`).toBe(size);
      expect(asAuthor.count, `author @${size}`).toBe(size + 1);
      expect(asSupport.count, `support @${size}`).toBe(base.count + size);
      // The author's grid and the follower's differ by exactly the processing video.
      expect(asAuthor.walked.filter((id) => !asFollower.walked.includes(id))).toEqual([
        processing.postId,
      ]);
      expect(asFollower.walked.length).toBe(asFollower.count);
      expect(asModerator.walked.length).toBe(asModerator.count);
      expect(asSupport.walked.length).toBe(asSupport.count);
    }
    // EP-038: an open viewer with no visible post reads { count: 0 }, never a 404.
    const empty = await countRoute(people.czero.membershipId, people.cfan.token);
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual({ count: 0 });
    // The envelope carries the one key.
    const res = await countRoute(people.csz.membershipId, people.cfan.token);
    expect(Object.keys((await res.json()) as object)).toEqual(['count']);
  });

  it('2. T-12.6-30, D-901: with a locked community, a processing video, a soft-deleted video and communities off in play, the count equals the walk for every viewer kind', async () => {
    const restoreStore = await withStoreEnabled('lab');
    const restoreCommunities = await withCommunitiesEnabled('lab');
    try {
      const org = await request('/v1/communities', tokens.labAdmin, {
        method: 'POST',
        body: JSON.stringify({ name: `${PREFIX}org da contagem` }),
      });
      expect(org.status, 'organization community').toBe(201);
      const orgId = ((await org.json()) as { id: string }).id;
      const product = await request('/v1/store/products', tokens.labAdmin, {
        method: 'POST',
        body: JSON.stringify({
          name: `${PREFIX}produto da contagem`,
          priceCents: 1490,
          communityIds: [orgId],
        }),
      });
      expect(product.status, 'product').toBe(201);
      const productId = ((await product.json()) as { id: string }).id;
      const purchase = await request(
        `/v1/store/products/${productId}/purchase`,
        people.cbuy.token,
        {
          method: 'POST',
          body: JSON.stringify({ expectedAmountCents: 1490 }),
        },
      );
      expect(purchase.status, 'purchase').toBe(200);
      const member = await request('/v1/communities', people.cmix.token, {
        method: 'POST',
        body: JSON.stringify({ name: `${PREFIX}comunidade da contagem` }),
      });
      expect(member.status, 'member community').toBe(201);
      const memberCommunityId = ((await member.json()) as { id: string }).id;

      const inCommunity = async (communityId: string, caption: string, audience: string) => {
        const [row] = await adminSql<{ id: string }[]>`
          insert into public.feed_posts
            (tenant_id, author_user_id, caption, visibility, community_id, created_at)
          values (${labTenantId}::uuid, ${people.cmix.userId}::uuid, ${caption}, ${audience},
                  ${communityId}::uuid, now() - interval '30 minutes')
          returning id::text as id`;
        return row?.id ?? '';
      };
      const author = people.cmix.userId;
      const plain = await textPost(author, `${PREFIX}cmix texto`, hoursAgo(6));
      const ready = (
        await videoPost({
          authorUserId: author,
          caption: `${PREFIX}cmix vídeo pronto`,
          status: 'ready',
          createdAt: hoursAgo(5),
        })
      ).postId;
      const processing = (
        await videoPost({
          authorUserId: author,
          caption: `${PREFIX}cmix vídeo processando`,
          status: 'processing',
          createdAt: hoursAgo(4),
        })
      ).postId;
      const deleted = (
        await videoPost({
          authorUserId: author,
          caption: `${PREFIX}cmix vídeo apagado`,
          status: 'ready',
          createdAt: hoursAgo(3),
          deletedAsset: true,
        })
      ).postId;
      const sample = await inCommunity(orgId, `${PREFIX}cmix na org, amostra`, 'tenant');
      const inOrg = await inCommunity(orgId, `${PREFIX}cmix na org`, 'community');
      const inMember = await inCommunity(
        memberCommunityId,
        `${PREFIX}cmix na comunidade`,
        'community',
      );

      const kinds = [
        { name: 'follower, locked', token: people.cfan.token },
        { name: 'follower, entitled', token: people.cbuy.token },
        { name: 'author, locked', token: people.cmix.token },
        { name: 'moderator', token: tokens.labAdmin },
      ];
      const expectOn: Record<string, string[]> = {
        'follower, locked': [plain, ready, inMember],
        'follower, entitled': [plain, ready, sample, inOrg, inMember],
        'author, locked': [plain, ready, processing, deleted, inMember],
        moderator: [plain, ready, sample, inOrg, inMember],
      };
      for (const kind of kinds) {
        const { count, walked } = await both(people.cmix.membershipId, kind.token, kind.name);
        expect([...walked].sort(), kind.name).toEqual([...(expectOn[kind.name] ?? [])].sort());
        expect(count, kind.name).toBe(walked.length);
      }

      // communities OFF: every community post goes, the plain ones stay; the count follows the walk.
      const restoreOff = await setLabModule('communities', false);
      try {
        const expectOff: Record<string, string[]> = {
          'follower, locked': [plain, ready],
          'follower, entitled': [plain, ready],
          'author, locked': [plain, ready, processing, deleted],
          moderator: [plain, ready],
        };
        for (const kind of kinds) {
          const { count, walked } = await both(
            people.cmix.membershipId,
            kind.token,
            `${kind.name} off`,
          );
          expect([...walked].sort(), `${kind.name} off`).toEqual(
            [...(expectOff[kind.name] ?? [])].sort(),
          );
          expect(count, `${kind.name} off`).toBe(walked.length);
        }
      } finally {
        await restoreOff();
      }
    } finally {
      await restoreCommunities();
      await restoreStore();
    }
  });

  it('3. EP-040: an author with 3 visible posts among thousands of other rows counts exactly 3, and a count past 10 000 is the exact integer', async () => {
    const mine = await adminSql<{ n: number }[]>`
      select count(*)::int as n from public.feed_posts
       where author_user_id = ${people.cnt.userId}::uuid and deleted_at is null`;
    expect(mine[0]?.n).toBe(3);
    await adminSql`
      insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, created_at)
      select ${labTenantId}::uuid, ${people.cvol.userId}::uuid, ${`${PREFIX}vol `} || g, 'followers',
             now() - (g * interval '1 second') - interval '3 hours'
        from generate_series(1, 10005) g`;
    // The author reads their own: three posts of theirs, among 10 005 other rows, count exactly three for the author...
    expect(await countOf(await countRoute(people.cnt.membershipId, people.cnt.token), 'cnt')).toBe(
      3,
    );
    // ...two for a follower (the processing video is the author's alone)...
    expect(
      await countOf(await countRoute(people.cnt.membershipId, people.cfan.token), 'cfan'),
    ).toBe(2);
    // ...and the volume author's own count is the exact integer past ten thousand, the owner's count(*) and not a statistic.
    const volume = await countOf(
      await countRoute(people.cvol.membershipId, people.cvol.token),
      'cvol',
    );
    const [truth] = await adminSql<{ n: number }[]>`
      select count(*)::int as n from public.feed_posts
       where author_user_id = ${people.cvol.userId}::uuid and deleted_at is null`;
    expect(volume).toBe(10_005);
    expect(volume).toBe(truth?.n);
    expect(Number.isInteger(volume)).toBe(true);
    // The first page of that grid still answers: the count adds no key to it.
    const first = await pageOf(
      await grid(people.cvol.membershipId, people.cvol.token, '&limit=24'),
      'cvol grid',
    );
    expect(first.items).toHaveLength(24);
    expect(Object.keys(first).sort()).toEqual(['items', 'nextCursor']);
    await adminSql`delete from public.feed_posts where author_user_id = ${people.cvol.userId}::uuid`;
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Plan 12.7-03: the order of the grid with pins (PIN-11 to PIN-15; D-913, D-918, D-920, D-921): pinned first, then the rest.
// ---------------------------------------------------------------------------------------------------------------------

/** A throwaway lab member for the pinned describes (their own identity prefix, swept with the others). */
async function makePinPerson(label: string): Promise<Person> {
  const identity = await createSharedIdentity({
    prefix: PIN_SHARED,
    memberships: [{ host: 'lab', displayName: `${PIN_PREFIX}${label}` }],
  });
  const [row] = await adminSql<{ id: string }[]>`
    select id::text as id from public.memberships
     where tenant_id = ${labTenantId}::uuid and user_id = ${identity.userId}::uuid`;
  if (!row) throw new Error(`no lab membership for ${label}`);
  return {
    label,
    email: identity.email,
    userId: identity.userId,
    token: await signInAs(identity.email, SEED_PASSWORD),
    membershipId: row.id,
  };
}

/**
 * `count` live followers-audience posts of `authorUserId`, `g` minutes apart (g = 1 is the newest), starting `offsetHours`
 * ago, caption `${PIN_PREFIX}${tag} ${g}`. Returns the ids NEWEST FIRST.
 */
async function pinPosts(
  authorUserId: string,
  count: number,
  tag: string,
  offsetHours = 2,
): Promise<string[]> {
  const rows = await adminSql<{ id: string }[]>`
    insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, created_at)
    select ${labTenantId}::uuid, ${authorUserId}::uuid, ${`${PIN_PREFIX}${tag} `} || g, 'followers',
           now() - (g * interval '1 minute') - (${offsetHours}::int * interval '1 hour')
      from generate_series(1, ${count}::int) g
    returning id::text as id`;
  // The insert does not promise an order: read the ids back by the stored instant, newest first.
  const ordered = await adminSql<{ id: string }[]>`
    select id::text as id from public.feed_posts
     where id in ${adminSql(rows.map((row) => row.id))}
     order by created_at desc, id desc`;
  return ordered.map((row) => row.id);
}

/** Pins `postId` through the real route as `token` and asserts the 200. */
async function pinVia(token: string, postId: string): Promise<void> {
  const res = await request(`/v1/feed/posts/${postId}/pin`, token, { method: 'PUT' });
  expect(res.status, `pin ${postId} -> ${await res.clone().text()}`).toBe(200);
}

/** Sets the stored pin moment straight through the owner connection, `secondsAgo` before now (a later pin = fewer seconds). */
const pinRaw = (postId: string, secondsAgo: number) =>
  adminSql`
    update public.feed_posts set pinned_at = now() - (${secondsAgo}::int * interval '1 second')
     where id = ${postId}::uuid`;

describe('author grid pinned tracer', () => {
  it('1. D-918, D-921, PIN-11, PIN-12, PIN-15: two pins of thirty posts read first (the later pin first) on a page of 24, and the cursor continues with no repeat', async () => {
    const author = await makePinPerson('tracer author');
    const fan = await makePinPerson('tracer fan');
    expect((await follow(fan, author)).status).toBe(200);
    const all = await pinPosts(author.userId, 30, 'trilha');
    // The chronological ids: all[0] is the newest. Pin an old one first, then a middle one: the later pin reads first.
    const firstPin = all[27] ?? '';
    const secondPin = all[14] ?? '';
    await pinVia(author.token, firstPin);
    await pinVia(author.token, secondPin);

    const rest = all.filter((id) => id !== firstPin && id !== secondPin);
    const page1 = await pageOf(
      await grid(author.membershipId, fan.token, '&limit=24'),
      'follower page 1',
    );
    expect(page1.items).toHaveLength(24);
    expect(ids(page1.items).slice(0, 2)).toEqual([secondPin, firstPin]);
    expect(ids(page1.items).slice(2)).toEqual(rest.slice(0, 22));
    expect(page1.items[0]?.pinned).toBe(true);
    expect(page1.items[1]?.pinned).toBe(true);
    for (const item of page1.items.slice(2)) expect('pinned' in item).toBe(false);
    expect(page1.nextCursor).not.toBeNull();
    // The pin moment never leaves the server.
    expect(JSON.stringify(page1)).not.toContain('pinned_at');
    expect(JSON.stringify(page1)).not.toContain('pinnedAt');
    expect(JSON.stringify(page1)).not.toContain('pinned_moment');

    const page2 = await pageOf(
      await grid(
        author.membershipId,
        fan.token,
        `&limit=24&cursor=${encodeURIComponent(page1.nextCursor ?? '')}`,
      ),
      'follower page 2',
    );
    expect(ids(page2.items)).toEqual(rest.slice(22));
    expect(page2.items).toHaveLength(6);
    expect(page2.nextCursor).toBeNull();
    for (const item of page2.items) expect('pinned' in item).toBe(false);
    expect([...ids(page1.items), ...ids(page2.items)].sort()).toEqual([...all].sort());

    // The author reads the identical first page.
    const own = await pageOf(
      await grid(author.membershipId, author.token, '&limit=24'),
      'author page 1',
    );
    expect(ids(own.items)).toEqual(ids(page1.items));
    expect(own.nextCursor).toBe(page1.nextCursor);
  });
});

type PinLabel =
  | 'author'
  | 'fan'
  | 'stranger'
  | 'pager'
  | 'pfan'
  | 'video'
  | 'vfan'
  | 'buyer'
  | 'locked'
  | 'entitled'
  | 'blocker'
  | 'zero'
  | 'zfan';

/** The newest-first ids with the pinned ones (given latest pin first) moved to the front: the documented order. */
const pinnedFirst = (newestFirst: string[], pinnedLatestFirst: string[]): string[] => [
  ...pinnedLatestFirst,
  ...newestFirst.filter((id) => !pinnedLatestFirst.includes(id)),
];

describe('author grid pinned', () => {
  const px = {} as Record<PinLabel, Person>;
  let restoreStore: () => Promise<void> = async () => {};
  let restoreCommunities: () => Promise<void> = async () => {};
  const fx = {
    org: '',
    product: '',
    communityPost: '',
    outside: [] as string[],
    authorPosts: [] as string[],
    authorPins: [] as string[],
    pagerPosts: [] as string[],
    videoPosts: [] as string[],
    processing: '',
    ready: '',
    orgNotice: '',
  };

  const gridPage = async (membershipId: string, token: string, extra = '&limit=24') =>
    pageOf(await grid(membershipId, token, extra), 'pinned grid');
  const pinKeys = (page: FeedPage): boolean[] => page.items.map((item) => 'pinned' in item);
  const countFor = async (membershipId: string, token: string) =>
    countOf(await countRoute(membershipId, token), 'count');

  beforeAll(async () => {
    restoreStore = await withStoreEnabled('lab');
    restoreCommunities = await withCommunitiesEnabled('lab');
    for (const label of [
      'author',
      'fan',
      'stranger',
      'pager',
      'pfan',
      'video',
      'vfan',
      'buyer',
      'locked',
      'entitled',
      'blocker',
      'zero',
      'zfan',
    ] as const) {
      px[label] = await makePinPerson(label);
    }
    for (const [from, target] of [
      ['fan', 'author'],
      ['blocker', 'author'],
      ['pfan', 'pager'],
      ['vfan', 'video'],
      ['locked', 'buyer'],
      ['entitled', 'buyer'],
      ['zfan', 'zero'],
    ] as const) {
      expect((await follow(px[from], px[target])).status, `${from} follows ${target}`).toBe(200);
    }

    // The viewer-matrix author: five posts, three pinned (the pin moments are set, latest pin first below).
    fx.authorPosts = await pinPosts(px.author.userId, 5, 'autora');
    const [p0, p1, p2] = [
      fx.authorPosts[4] ?? '',
      fx.authorPosts[2] ?? '',
      fx.authorPosts[0] ?? '',
    ];
    await pinRaw(p0, 300);
    await pinRaw(p1, 200);
    await pinRaw(p2, 100);
    fx.authorPins = [p2, p1, p0];

    // The paging author: sixty posts (the pins are added case by case).
    fx.pagerPosts = await pinPosts(px.pager.userId, 60, 'paginas');
    // The zero-pin author: four posts for the limit-1 walk.
    await pinPosts(px.zero.userId, 4, 'zero');

    // The video author: thirty plain posts, a READY video and a PROCESSING video (the last one pinned later).
    fx.videoPosts = await pinPosts(px.video.userId, 30, 'video');
    fx.ready = (
      await videoPost({
        authorUserId: px.video.userId,
        caption: `${PIN_PREFIX}video pronto`,
        status: 'ready',
        createdAt: hoursAgo(0.5),
      })
    ).postId;
    fx.processing = (
      await videoPost({
        authorUserId: px.video.userId,
        caption: `${PIN_PREFIX}video processando`,
        status: 'processing',
        createdAt: hoursAgo(0.4),
      })
    ).postId;
    await pinRaw(fx.ready, 50);
    await pinRaw(fx.processing, 10);

    // The buyer: an ORGANIZATION community behind a product, 28 posts outside it and one PINNED post inside it.
    const org = await request('/v1/communities', tokens.labAdmin, {
      method: 'POST',
      body: JSON.stringify({ name: `${PIN_PREFIX}org` }),
    });
    expect(org.status, 'organization community').toBe(201);
    fx.org = ((await org.json()) as { id: string }).id;
    const product = await request('/v1/store/products', tokens.labAdmin, {
      method: 'POST',
      body: JSON.stringify({
        name: `${PIN_PREFIX}produto`,
        priceCents: 1990,
        communityIds: [fx.org],
      }),
    });
    expect(product.status, `product -> ${await product.clone().text()}`).toBe(201);
    fx.product = ((await product.json()) as { id: string }).id;
    for (const who of [px.buyer, px.entitled]) {
      const bought = await request(`/v1/store/products/${fx.product}/purchase`, who.token, {
        method: 'POST',
        body: JSON.stringify({ expectedAmountCents: 1990 }),
      });
      expect(bought.status, `purchase -> ${await bought.clone().text()}`).toBe(200);
    }
    fx.outside = await pinPosts(px.buyer.userId, 28, 'comprador', 3);
    const [inCommunity] = await adminSql<{ id: string }[]>`
      insert into public.feed_posts
        (tenant_id, author_user_id, caption, visibility, community_id, created_at)
      values (${labTenantId}::uuid, ${px.buyer.userId}::uuid, ${`${PIN_PREFIX}na comunidade`},
              'community', ${fx.org}::uuid, now() - interval '1 hour')
      returning id::text as id`;
    fx.communityPost = inCommunity?.id ?? '';
    await pinRaw(fx.communityPost, 30);

    // An organization post of the lab admin, pinned on the admin's own grid.
    const [notice] = await adminSql<{ id: string }[]>`
      insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, created_at)
      values (${labTenantId}::uuid, ${staff.adminUserId}::uuid, ${`${PIN_PREFIX}aviso fixado`},
              'tenant', now() - interval '1 hour')
      returning id::text as id`;
    fx.orgNotice = notice?.id ?? '';
    await pinRaw(fx.orgNotice, 20);
  });

  afterAll(async () => {
    await restoreCommunities();
    await restoreStore();
  });

  // ---- VIEWER MATRIX (PIN-13, D-920, UIC-15, T-12.7-14) ------------------------------------------------------------

  it('1. D-920, PIN-11, PIN-13: the author, a follower and the moderator read the three pins first (latest pin first), each with pinned: true, the moderator with no removal mark', async () => {
    const rest = fx.authorPosts.filter((id) => !fx.authorPins.includes(id));
    const expected = [...fx.authorPins, ...rest];
    for (const [name, token] of [
      ['follower', px.fan.token],
      ['author', px.author.token],
      ['moderator', tokens.labAdmin],
    ] as const) {
      const page = await gridPage(px.author.membershipId, token);
      expect(ids(page.items), name).toEqual(expected);
      expect(pinKeys(page), name).toEqual([true, true, true, false, false]);
      for (const item of page.items.slice(0, 3)) expect(item.pinned, name).toBe(true);
      for (const item of page.items) expect('removal' in item, name).toBe(false);
      expect(page.nextCursor, name).toBeNull();
    }
  });

  it('2. UIC-15, T-12.7-14: a stranger gets 403 whose details are exactly { access: "follow_required" } and a body with no pin fact; a support user the bare 403', async () => {
    const res = await grid(px.author.membershipId, px.stranger.token);
    const text = await res.clone().text();
    const lockText = await bodyText(res.clone());
    const body = await lockOf(res, 'stranger');
    expect(body.error.details).toEqual({ access: 'follow_required' });
    expect(Object.keys(body.error.details ?? {})).toEqual(['access']);
    expect(text).not.toContain('pinned');
    expect(text).not.toContain(PIN_PREFIX);
    // The lock of an author WITH pins is byte for byte the lock of an author with none.
    const plain = await grid(px.zero.membershipId, px.stranger.token);
    expect(lockText).toBe(await bodyText(plain));

    const support = await grid(px.author.membershipId, tokens.labSupport);
    expect(support.status).toBe(403);
    const supportBody = (await support.json()) as Envelope;
    expect(supportBody.error.code).toBe('FORBIDDEN');
    expect(supportBody.error.details).toBeUndefined();
  });

  it('3. T-12.6-23, D-920: a viewer who blocked the author reads the lock with no pin fact; another tenant’s id is the bare 404 and a foreign host is refused first', async () => {
    const block = await request('/v1/blocks', px.blocker.token, {
      method: 'POST',
      body: JSON.stringify({ userId: px.author.userId }),
    });
    expect(block.status).toBeLessThan(300);
    try {
      const blocked = await grid(px.author.membershipId, px.blocker.token);
      const text = await blocked.clone().text();
      await lockOf(blocked, 'blocker');
      expect(text).not.toContain('pinned');
      expect(text.toLowerCase()).not.toContain('block');
    } finally {
      const unblock = await request(`/v1/blocks/${px.author.userId}`, px.blocker.token, {
        method: 'DELETE',
      });
      expect(unblock.status).toBeLessThan(300);
    }

    const [demoTenant] = await adminSql<{ id: string }[]>`
      select id::text as id from public.tenants where slug = 'rede-demo'`;
    const [demo] = await adminSql<{ id: string }[]>`
      select m.id::text as id from public.memberships m
        join public.users u on u.id = m.user_id
       where m.tenant_id = ${demoTenant?.id ?? ''}::uuid and u.email = 'member@rede-demo.local'`;
    const unknown = await bodyText(await grid(UNKNOWN_UUID, px.fan.token));
    const foreign = await grid(demo?.id ?? UNKNOWN_UUID, px.fan.token);
    expect(foreign.status).toBe(404);
    expect(await bodyText(foreign)).toBe(unknown);
    const mismatch = await grid(px.author.membershipId, px.fan.token, '', HOSTS.demo);
    expect(mismatch.status).toBe(403);
    expect(((await mismatch.json()) as Envelope).error.code).toBe('TENANT_HOST_MISMATCH');
  });

  it('4. D-900: with social off a member target is 404 MODULE_DISABLED, pinned or not; the admin’s own grid stays open and lists its pinned notice first', async () => {
    const restore = await setLabModule('social', false);
    try {
      const res = await grid(px.author.membershipId, px.fan.token);
      expect(res.status).toBe(404);
      const text = await res.clone().text();
      expect(((await res.json()) as Envelope).error.code).toBe('MODULE_DISABLED');
      expect(text).not.toContain('pinned');
      const adminOwn = await gridPage(staff.adminMembershipId, tokens.labAdmin);
      expect(adminOwn.items[0]?.id).toBe(fx.orgNotice);
      expect(adminOwn.items[0]?.pinned).toBe(true);
    } finally {
      await restore();
    }
  });

  it('5. D-897, D-920: an organization post pinned by the admin leads the admin’s own grid; a member asking the admin’s grid gets the bare 404 with no pin fact', async () => {
    const own = await gridPage(staff.adminMembershipId, tokens.labAdmin);
    expect(own.items[0]?.id).toBe(fx.orgNotice);
    expect(own.items[0]?.pinned).toBe(true);
    for (const item of own.items.slice(1)) expect('pinned' in item).toBe(false);

    const unknown = await bodyText(await grid(UNKNOWN_UUID, px.fan.token));
    const asMember = await grid(staff.adminMembershipId, px.fan.token);
    expect(asMember.status).toBe(404);
    const text = await bodyText(asMember);
    expect(text).toBe(unknown);
    expect(text).not.toContain('pinned');
  });

  // ---- NO GAP (UIC-14, D-920, T-12.7-13) ---------------------------------------------------------------------------

  it('6. UIC-14: a pinned post whose video is still processing is absent for the follower, who still gets a full page with no hole and no pinned key; the author lists it first', async () => {
    const asFollower = await gridPage(px.video.membershipId, px.vfan.token);
    expect(asFollower.items).toHaveLength(24);
    expect(asFollower.nextCursor).not.toBeNull();
    expect(ids(asFollower.items)).not.toContain(fx.processing);
    // The READY pinned video is a normal pinned tile: first, with the key. Every other tile is plain.
    expect(asFollower.items[0]?.id).toBe(fx.ready);
    expect(asFollower.items[0]?.pinned).toBe(true);
    expect(pinKeys(asFollower).filter(Boolean)).toHaveLength(1);
    // 24 = the ready pin + 23 of the rest: no gap where the processing pin would have been.
    expect(ids(asFollower.items).slice(1)).toEqual(fx.videoPosts.slice(0, 23));

    const asAuthor = await gridPage(px.video.membershipId, px.video.token);
    expect(ids(asAuthor.items).slice(0, 2)).toEqual([fx.processing, fx.ready]);
    expect(asAuthor.items[0]?.pinned).toBe(true);
    expect(asAuthor.items[0]?.media[0]?.status).toBe('processing');

    // The walk equals the count for the follower (31 visible = 30 plain + the ready video).
    const walked = await walk(px.video.membershipId, px.vfan.token, 24);
    expect(new Set(walked).size).toBe(walked.length);
    expect(walked).toHaveLength(await countFor(px.video.membershipId, px.vfan.token));
    expect(walked).toHaveLength(31);
    expect(walked).not.toContain(fx.processing);
  });

  it('7. UIC-14, D-903: a pinned post in a community locked for the viewer is absent (no gap, no key, no sign); the entitled viewer and the author list it first', async () => {
    const asLocked = await gridPage(px.buyer.membershipId, px.locked.token);
    const lockedText = JSON.stringify(asLocked);
    expect(asLocked.items).toHaveLength(24);
    expect(asLocked.nextCursor).not.toBeNull();
    expect(ids(asLocked.items)).not.toContain(fx.communityPost);
    expect(ids(asLocked.items)).toEqual(fx.outside.slice(0, 24));
    expect(lockedText).not.toContain('pinned');
    expect(lockedText).not.toContain('"access"');

    // Positive control: the author and an entitled viewer list the SAME post first, pinned.
    for (const [name, token] of [
      ['author', px.buyer.token],
      ['entitled viewer', px.entitled.token],
    ] as const) {
      const page = await gridPage(px.buyer.membershipId, token);
      expect(page.items[0]?.id, name).toBe(fx.communityPost);
      expect(page.items[0]?.pinned, name).toBe(true);
      expect(page.items).toHaveLength(24);
      expect(ids(page.items).slice(1), name).toEqual(fx.outside.slice(0, 23));
    }

    // Count equals the walk for the locked and the entitled viewer, pins in play.
    const lockedWalk = await walk(px.buyer.membershipId, px.locked.token, 24);
    expect(lockedWalk).toEqual(fx.outside);
    expect(lockedWalk).toHaveLength(await countFor(px.buyer.membershipId, px.locked.token));
    const entitledWalk = await walk(px.buyer.membershipId, px.entitled.token, 24);
    expect(entitledWalk).toEqual([fx.communityPost, ...fx.outside]);
    expect(entitledWalk).toHaveLength(await countFor(px.buyer.membershipId, px.entitled.token));
    expect(new Set(entitledWalk).size).toBe(entitledWalk.length);
  });

  // ---- PAGING (UIC-13, UIC-26, D-921) ------------------------------------------------------------------------------

  it('8. UIC-13, UIC-26, D-921: with zero, one, two and three pins of sixty posts page 1 holds 24, the pinned come first latest first, and a full walk equals the count for the author, a follower and the moderator', async () => {
    const all = fx.pagerPosts;
    const pins: string[] = []; // latest pin first
    const pinAt = [all[40] ?? '', all[10] ?? '', all[25] ?? '']; // the three posts to pin, in pin order
    for (let step = 0; step <= 3; step += 1) {
      if (step > 0) {
        const post = pinAt[step - 1] ?? '';
        await pinRaw(post, 400 - step * 100);
        pins.unshift(post);
      }
      const expected = pinnedFirst(all, pins);
      for (const [name, token] of [
        ['follower', px.pfan.token],
        ['author', px.pager.token],
        ['moderator', tokens.labAdmin],
      ] as const) {
        const first = await gridPage(px.pager.membershipId, token);
        expect(first.items, `${name} @${step} page 1`).toHaveLength(24);
        expect(ids(first.items).slice(0, step), `${name} @${step}`).toEqual(pins);
        expect(ids(first.items), `${name} @${step}`).toEqual(expected.slice(0, 24));
        expect(pinKeys(first).filter(Boolean), `${name} @${step}`).toHaveLength(step);
        const walked = await walk(px.pager.membershipId, token, 24);
        expect(walked, `${name} @${step} walk`).toEqual(expected);
        expect(new Set(walked).size, `${name} @${step} no repeat`).toBe(60);
        expect(walked, `${name} @${step} count`).toHaveLength(
          await countFor(px.pager.membershipId, token),
        );
      }
    }
  });

  it('9. D-918: unpinning moves a post back to its chronological place, re-pinning puts it first again; the pin and unpin routes drive the read', async () => {
    const all = fx.pagerPosts;
    const [oldest, middle, newest] = [all[40] ?? '', all[25] ?? '', all[10] ?? ''];
    // Pin moments so far (latest first): all[25], all[10], all[40].
    const before = await gridPage(px.pager.membershipId, px.pfan.token);
    expect(ids(before.items).slice(0, 3)).toEqual([middle, newest, oldest]);

    const unpin = await request(`/v1/feed/posts/${middle}/pin`, px.pager.token, {
      method: 'DELETE',
    });
    expect(unpin.status).toBe(200);
    const after = await gridPage(px.pager.membershipId, px.pfan.token);
    expect(ids(after.items)).toEqual(pinnedFirst(all, [newest, oldest]).slice(0, 24));
    // The unpinned post is back at its chronological place (and carries no key) in the full walk.
    const afterWalk = await walk(px.pager.membershipId, px.pfan.token, 24);
    expect(afterWalk).toEqual(pinnedFirst(all, [newest, oldest]));
    expect(afterWalk.indexOf(middle)).toBe(
      2 + all.filter((id) => ![newest, oldest].includes(id)).indexOf(middle),
    );

    await pinVia(px.pager.token, middle);
    const again = await gridPage(px.pager.membershipId, px.pfan.token);
    expect(ids(again.items).slice(0, 3)).toEqual([middle, newest, oldest]);
    expect(again.items[0]?.pinned).toBe(true);
  });

  it('10. T-12.7-16: a tampered cursor answers page 1 with the pinned posts first, never an error', async () => {
    const plain = await gridPage(px.pager.membershipId, px.pfan.token);
    for (const bad of ['not-a-cursor', 'e30', encodeURIComponent('{"v":1}')]) {
      const page = await gridPage(
        px.pager.membershipId,
        px.pfan.token,
        `&limit=24&cursor=${encodeURIComponent(bad)}`,
      );
      expect(ids(page.items), bad).toEqual(ids(plain.items));
      expect(page.nextCursor, bad).toBe(plain.nextCursor);
    }
  });

  it('11. D-921: a limit below the pinned count returns every pinned post plus ONE rest row and the cursor continues exactly; a limit-1 walk with no pins stays exact', async () => {
    const all = fx.pagerPosts;
    const pins = ids((await gridPage(px.pager.membershipId, px.pfan.token)).items).slice(0, 3);
    const small = await gridPage(px.pager.membershipId, px.pfan.token, '&limit=2');
    expect(small.items).toHaveLength(4);
    expect(ids(small.items).slice(0, 3)).toEqual(pins);
    expect(small.nextCursor).not.toBeNull();
    const next = await gridPage(
      px.pager.membershipId,
      px.pfan.token,
      `&limit=2&cursor=${encodeURIComponent(small.nextCursor ?? '')}`,
    );
    // Every cursor page after the first honours `limit` exactly, and carries no pinned key.
    expect(next.items).toHaveLength(2);
    expect(pinKeys(next)).toEqual([false, false]);
    const walked = await walk(px.pager.membershipId, px.pfan.token, 2);
    expect(walked).toEqual(pinnedFirst(all, pins));
    expect(new Set(walked).size).toBe(60);

    const plainWalk = await walk(px.zero.membershipId, px.zfan.token, 1);
    const plainAll = ids((await gridPage(px.zero.membershipId, px.zfan.token, '&limit=25')).items);
    expect(plainAll).toHaveLength(4);
    expect(plainWalk).toEqual(plainAll);
  });

  // ---- NO LEAK OUTSIDE THE GRID (D-913, T-12.7-17) -----------------------------------------------------------------

  it('12. D-913, PIN-15: Início, Explorar, Reels, a community’s page and the edit answer carry no pinned key and keep their chronological order', async () => {
    const descending = (page: FeedPage) => {
      const stamps = page.items.map((item) => item.createdAt);
      expect([...stamps].sort().reverse()).toEqual(stamps);
    };
    const reads: [string, string, string][] = [
      ['inicio', px.fan.token, '/v1/feed?limit=25'],
      ['explorar', px.fan.token, '/v1/feed?scope=explorar&limit=25'],
      ['explorar, moderator', tokens.labAdmin, '/v1/feed?scope=explorar&limit=25'],
      ['reels', px.vfan.token, '/v1/feed?media=video&limit=25'],
      ['community page', px.buyer.token, `/v1/feed?communityId=${fx.org}&limit=25`],
    ];
    for (const [name, token, path] of reads) {
      const res = await request(path, token);
      const text = await res.clone().text();
      const page = await pageOf(res, name);
      expect(page.items.length, `${name} is not vacuous`).toBeGreaterThan(0);
      expect(text, name).not.toContain('"pinned"');
      expect(text, name).not.toContain('pinned_');
      descending(page);
    }
    // The pinned organization notice sits at its CHRONOLOGICAL place in Início (an hour old, not first).
    const inicio = await pageOf(await request('/v1/feed?limit=25', px.fan.token), 'inicio');
    const noticeAt = ids(inicio.items).indexOf(fx.orgNotice);
    if (noticeAt !== -1) {
      const newer = inicio.items.filter(
        (item) => item.createdAt > (inicio.items[noticeAt]?.createdAt ?? ''),
      );
      expect(noticeAt).toBe(newer.length);
    }
    // The community page lists the buyer's pinned community post with no key.
    const community = await pageOf(
      await request(`/v1/feed?communityId=${fx.org}&limit=25`, px.buyer.token),
      'community',
    );
    expect(ids(community.items)).toContain(fx.communityPost);

    // The edit answer of a pinned post: no pin key.
    const patch = await request(`/v1/feed/posts/${fx.pagerPosts[10] ?? ''}`, px.pager.token, {
      method: 'PATCH',
      body: JSON.stringify({ caption: `${PIN_PREFIX}editada` }),
    });
    const patchText = await patch.clone().text();
    expect(patch.status, patchText).toBe(200);
    expect(patchText).not.toContain('"pinned"');
    expect(patchText).not.toContain('pinned_');
  });
});
