import { sqlClient } from '@rede-social/core/db';
import { moduleFlags } from '@rede-social/core/server/modules/flags-cache';
import { type FeedPost, feedPinResultSchema } from '@rede-social/module-feed/contracts';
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
 * 12.7 (PIN-04 to PIN-10, PIN-17; D-911 to D-917, D-924) against the live local stack and the real seed:
 * `PUT` and `DELETE /v1/feed/posts/{postId}/pin`, the write path of the pinned posts.
 *
 * FIXTURES. Throwaway members of the rede-lab tenant (`createSharedIdentity`), with `social` switched on for the
 * span and put back. Every post carries `PREFIX` and is removed by prefix (a crashed run) beside the identities.
 * The stored pin moment and the edit marker are read through `adminSql` in every case, never through the API: the
 * timestamp never leaves the server. Test ORDER is load-bearing (`fileParallelism: false`, declaration order).
 */

const PREFIX = 'Teste 12.7 ';
const SHARED = 'pin127';

type Person = { label: string; email: string; token: string; userId: string; membershipId: string };

const people: Record<'tracer', Person> = {
  tracer: blank('tracer'),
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
