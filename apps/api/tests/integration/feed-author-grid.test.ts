import { sqlClient } from '@rede-social/core/db';
import { moduleFlags } from '@rede-social/core/server/modules/flags-cache';
import {
  type FeedPage,
  type FeedPost,
  feedAuthorCountSchema,
  feedPageSchema,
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
