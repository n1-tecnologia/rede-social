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

const people: Record<'author' | 'follower' | 'stranger' | 'other' | 'empty' | 'x', Person> = {
  author: blank('author'),
  follower: blank('follower'),
  stranger: blank('stranger'),
  other: blank('other'),
  empty: blank('empty'),
  x: blank('x'),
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

async function sweep(): Promise<void> {
  await adminSql`delete from public.feed_posts where caption like ${`${PREFIX}%`}`;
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
