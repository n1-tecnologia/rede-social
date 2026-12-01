import { sqlClient } from '@rede-social/core/db';
import { rootLogger } from '@rede-social/core/server/logging';
import { moduleFlags } from '@rede-social/core/server/modules/flags-cache';
import { type FeedPage, type FeedPost, feedPageSchema } from '@rede-social/module-feed/contracts';
import { feedRoutes } from '@rede-social/module-feed/server';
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
 * 12.8 (SRCH-01 to SRCH-04, SRCH-10 to SRCH-12; D-926 to D-932) against the live local stack and the real seed:
 * `GET /v1/feed?q=`, the posts whose legend contains the term that THIS viewer may open, newest first, on the feed's own
 * projection, ordering and cursor.
 *
 * FIXTURES. The seeded lab admin publishes through the real route, one throwaway lab member reads. Every caption carries
 * `PREFIX`, so a crashed run is swept by prefix beside the identity. A per-run ASCII `MARK` is part of every searched word,
 * so the seeded posts of other suites can never match. Test ORDER is load-bearing (`fileParallelism: false`, declaration
 * order): the tracer publishes once, the refusals read; plans 12.8-03 and 12.8-04 extend this file after them.
 *
 * 12.8-03 (SRCH-04 to SRCH-08, SRCH-11; D-927 to D-932, D-940) adds the viewer matrix: the search is proven equal to the
 * post page itself (`GET /v1/feed/posts/{id}`) for every viewer kind, in both directions, with three named exceptions
 * and no others. See the docblocks of the three describes at the bottom.
 */

type Envelope = { error: { code: string; message?: string; details?: Record<string, unknown> } };

const PREFIX = 'Teste 12.8 ';
const SHARED = 'srch128';
/** ASCII, lower-case and unique per run: part of every searched word. */
const MARK = `m${Date.now().toString(36)}`;

const tokens = { labAdmin: '', labSupport: '', member: '' };
let labTenantId = '';
/** Undo steps of the 12.8-03 world (module switches), run in reverse by the file's `afterAll`. */
const restores: (() => Promise<void>)[] = [];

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

/** `GET /v1/feed?q=<term>` as `token`; the term is URL-encoded here, `extra` is appended raw. */
const search = (term: string, token: string, extra = '') =>
  request(`/v1/feed?q=${encodeURIComponent(term)}${extra}`, token);

const ids = (posts: FeedPost[]): string[] => posts.map((post) => post.id);

async function pageOf(res: Response, label: string): Promise<FeedPage> {
  expect(res.status, label).toBe(200);
  // The published contract parses it: the search answers in the feed's own shape, with no new key.
  return feedPageSchema.parse(await res.json()) as FeedPage;
}

/** The marker every video asset the 12.8-03 matrix writes carries (the crash sweep's key for assets). */
const VIDEO_FILENAME = 'search-12-8.mp4';

async function sweep(): Promise<void> {
  await adminSql`delete from public.feed_posts where caption like ${`${PREFIX}%`}`;
  await adminSql`delete from public.media_assets where filename = ${VIDEO_FILENAME}`;
  const products = adminSql`select id from public.store_products where name like ${`${PREFIX}%`}`;
  await adminSql`delete from public.store_entitlements where product_id in (${products})`;
  await adminSql`delete from public.store_orders where product_id in (${products})`;
  await adminSql`delete from public.store_products where name like ${`${PREFIX}%`}`;
  await adminSql`delete from public.communities where name like ${`${PREFIX}%`}`;
}

beforeAll(async () => {
  if (!SEED_PASSWORD) throw new Error('SEED_PASSWORD is required (same value as `pnpm db:seed`)');
  await removeIdentitiesByPrefix(SHARED);
  await sweep();
  tokens.labAdmin = await signInAs('admin@rede-lab.local', SEED_PASSWORD);
  tokens.labSupport = await signInAs('support@rede-lab.local', SEED_PASSWORD);
  const [lab] = await adminSql<
    { id: string }[]
  >`select id::text as id from public.tenants where slug = 'rede-lab'`;
  labTenantId = lab?.id ?? '';
  const identity = await createSharedIdentity({
    prefix: SHARED,
    memberships: [{ host: 'lab', displayName: `${PREFIX}leitor` }],
  });
  tokens.member = await signInAs(identity.email, SEED_PASSWORD);
});

afterAll(async () => {
  await sweep();
  await removeIdentitiesByPrefix(SHARED);
  // Every module switched for the 12.8-03 world goes back to the state it was found in (a rerun leaves tenant_modules alone).
  for (const restore of restores.splice(0).reverse()) await restore();
  moduleFlags.invalidate(labTenantId);
  await adminSql.end();
  await sqlClient.end();
});

describe('12.8 tracer', () => {
  it('1. a member finds three posts by an accent-stripped, upper-cased term, newest first, in the feed shape', async () => {
    const published: FeedPost[] = [];
    for (const caption of [
      `${PREFIX}Gonçalves${MARK} abriu a turma de sábado`,
      `${PREFIX}Na reunião de GONÇALVES${MARK} ficou combinado o prazo`,
      `${PREFIX}gonçalves${MARK}`,
    ]) {
      const res = await publish(tokens.labAdmin, caption);
      expect(res.status).toBe(201);
      published.push((await res.json()) as FeedPost);
    }
    const distractor = await publish(tokens.labAdmin, `${PREFIX}Outro assunto ${MARK}`);
    expect(distractor.status).toBe(201);
    const distractorPost = (await distractor.json()) as FeedPost;

    const res = await search(`GONCALVES${MARK}`.toUpperCase(), tokens.member);
    const text = await res.clone().text();
    const page = await pageOf(res, 'the member searches');

    // The three posts, newest first; the distractor (no such word) is absent.
    expect(ids(page.items)).toEqual(published.map((post) => post.id).reverse());
    expect(ids(page.items)).not.toContain(distractorPost.id);
    expect(page.nextCursor).toBeNull();
    // The page envelope is exactly the feed's: no total, no score, no match position.
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(['items', 'nextCursor']);

    // Each item has the key set of the same post read through the default feed page: no extra key, never `pinned`.
    const feed = await pageOf(
      await request('/v1/feed?limit=25', tokens.member),
      'the default feed',
    );
    for (const item of page.items) {
      const same = feed.items.find((candidate) => candidate.id === item.id);
      expect(same, `${item.id} is on the default feed page`).toBeDefined();
      expect(Object.keys(item).sort()).toEqual(Object.keys(same ?? {}).sort());
      expect(item).not.toHaveProperty('pinned');
    }
  });
});

const UNKNOWN_UUID = '99999999-9999-4999-8999-999999999999';
/** A combining acute accent: three of them are a term with nothing left once the marks are folded away. */
const ACUTE = '\u0301';

/** The closed 400 of the term's own rules, with the body text so the caller can prove the term is not echoed. */
async function refusalOf(res: Response, label: string): Promise<{ body: Envelope; text: string }> {
  const text = await res.text();
  expect(res.status, label).toBe(400);
  const body = JSON.parse(text) as Envelope;
  expect(body.error.code, label).toBe('VALIDATION_FAILED');
  return { body, text };
}

describe('12.8 refusals', () => {
  it.each([
    ['q=zq (two letters)', 'zq', 'q_too_short'],
    ['q=%20%20zq (two spaces then two letters)', '  zq', 'q_too_short'],
    ['q= (empty)', '', 'q_too_short'],
    ['three combining marks (marks only)', ACUTE.repeat(3), 'q_too_short'],
    ['81 characters', 'k'.repeat(81), 'q_too_long'],
  ])(
    '1. %s is a 400 whose only issue is path q and the closed message',
    async (label, term, message) => {
      const { body, text } = await refusalOf(await search(term, tokens.member), label);
      expect(body.error.details).toEqual({ issues: [{ path: 'q', message }] });
      // Nothing of the input is echoed anywhere in the answer.
      if (term.trim() !== '') expect(text).not.toContain(term.trim());
    },
  );

  it.each([
    ['communityId', `&communityId=${UNKNOWN_UUID}`],
    ['media', '&media=video'],
    ['scope', '&scope=explorar'],
    ['authorId', `&authorId=${UNKNOWN_UUID}`],
  ])(
    '2. q together with %s is a 400 search_conflict, decided in the route before any feed table is read',
    async (label, extra) => {
      const { body } = await refusalOf(
        await search(`gonçalves${MARK}`, tokens.member, extra),
        label,
      );
      expect(body.error.details).toEqual({ issues: [{ path: 'q', message: 'search_conflict' }] });
    },
  );

  it('3. limit=26 with a valid q stays a 400, and limit 1 and 25 are accepted', async () => {
    await refusalOf(await search(`gonçalves${MARK}`, tokens.member, '&limit=26'), 'limit 26');
    for (const limit of [1, 25]) {
      const page = await pageOf(
        await search(`gonçalves${MARK}`, tokens.member, `&limit=${limit}`),
        `limit ${limit}`,
      );
      expect(page.items.length).toBeLessThanOrEqual(limit);
    }
  });

  it('4. an unknown query key with a valid q is a 400', async () => {
    await refusalOf(await search(`gonçalves${MARK}`, tokens.member, '&nope=1'), 'unknown key');
  });

  it('5. terms made only of wildcard characters, 3 and 80 long, are accepted as literals and match nothing', async () => {
    for (const term of ['%_\\', '%_\\'.repeat(26).concat('%_')]) {
      const page = await pageOf(await search(term, tokens.member), `wildcards ${term.length}`);
      expect(page).toEqual({ items: [], nextCursor: null });
    }
  });

  it("6. the feed module's OpenAPI document lists a q query parameter on /v1/feed (the optional q is representable)", () => {
    // The platform-wide `/v1/openapi.json` answers 500 today for a reason outside this phase (`phoneMenu` in the branding
    // contract is `.catch(undefined)`, which zod-openapi cannot represent), so the feed's own routes are documented here.
    const doc = feedRoutes.getOpenAPIDocument({
      openapi: '3.0.0',
      info: { title: 'feed', version: '1' },
    }) as {
      paths: Record<string, { get?: { parameters?: { name: string; in: string }[] } }>;
    };
    const parameters = doc.paths['/']?.get?.parameters ?? [];
    expect(parameters.some((parameter) => parameter.name === 'q' && parameter.in === 'query')).toBe(
      true,
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Plan 12.8-03: the viewer matrix. Everything below proves ONE rule: the search returns a post only when the post page
// (`GET /v1/feed/posts/{id}`) would serve the SAME viewer, and omits a post only when the post page refuses it, with three
// named exceptions and no others. The post page is read over HTTP for every id; the predicate is never re-read here.
// ---------------------------------------------------------------------------------------------------------------------

type Person = { label: string; email: string; token: string; userId: string; membershipId: string };

const PERSON_KEYS = [
  'author',
  'follower',
  'stranger',
  'other',
  'buyer',
  'reader',
  'blocker',
  'blockee',
  'vid',
  'vfan',
] as const;
type PersonKey = (typeof PERSON_KEYS)[number];

const people = Object.fromEntries(
  PERSON_KEYS.map((label) => [
    label,
    { label, email: '', token: '', userId: '', membershipId: '' },
  ]),
) as Record<PersonKey, Person>;

const staff = { adminUserId: '', supportUserId: '' };
const world = {
  openOrg: '',
  lockedOrg: '',
  doomedOrg: '',
  memberComm: '',
  productId: '',
};

/** A viewer of the matrix: a label for the failure message and the bearer token. */
type Viewer = { label: string; token: string };
/** One fixture: the per-run term and every post id written for it. */
type Group = { term: string; postIds: string[] };

const asViewer = (person: Person): Viewer => ({ label: person.label, token: person.token });
const ADMIN = (): Viewer => ({ label: 'moderator (seeded lab admin)', token: tokens.labAdmin });
const SUPPORT = (): Viewer => ({ label: 'support (seeded lab support)', token: tokens.labSupport });

const caption = (term: string, label: string): string => `${PREFIX}${term} ${label}`;
const hoursAgo = (hours: number): string => new Date(Date.now() - hours * 3_600_000).toISOString();
const sorted = (list: Iterable<string>): string[] => [...list].sort();

/** The text of an answer with the per-request id taken out, so two answers compare byte for byte. */
const bodyText = async (res: Response): Promise<string> =>
  (await res.text()).replace(/"requestId":"[^"]*"/g, '"requestId":"-"');

const follow = (from: Person, target: Person) =>
  request(`/v1/social/follows/${target.membershipId}`, from.token, { method: 'PUT' });
const unfollow = (from: Person, target: Person) =>
  request(`/v1/social/follows/${target.membershipId}`, from.token, { method: 'DELETE' });

/** `GET /v1/feed/posts/{id}` as `token`: the rule every search result must satisfy for the SAME viewer. */
const postPage = (postId: string, token: string) => request(`/v1/feed/posts/${postId}`, token);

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

async function makePerson(label: PersonKey): Promise<void> {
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

/** Publishes through the real route and returns the post (the audience it was written with is asserted by callers). */
async function publishAs(token: string, text: string): Promise<FeedPost> {
  const res = await publish(token, text);
  expect(res.status, `publish -> ${await res.clone().text()}`).toBe(201);
  return (await res.json()) as FeedPost;
}

async function communityPost(
  authorUserId: string,
  communityId: string,
  text: string,
  visibility: 'community' | 'tenant' = 'community',
  createdAt: string = new Date().toISOString(),
): Promise<string> {
  const [row] = await adminSql<{ id: string }[]>`
    insert into public.feed_posts
      (tenant_id, author_user_id, caption, visibility, community_id, created_at)
    values (${labTenantId}::uuid, ${authorUserId}::uuid, ${text}, ${visibility},
            ${communityId}::uuid, ${createdAt}::timestamptz)
    returning id::text as id`;
  return row?.id ?? '';
}

/** A plain post at a fixed instant (`followers` for a member, `tenant` for the organization's voice). */
async function plainPost(
  authorUserId: string,
  text: string,
  visibility: 'followers' | 'tenant',
  createdAt: string = new Date().toISOString(),
): Promise<string> {
  const [row] = await adminSql<{ id: string }[]>`
    insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, created_at)
    values (${labTenantId}::uuid, ${authorUserId}::uuid, ${text}, ${visibility}, ${createdAt}::timestamptz)
    returning id::text as id`;
  return row?.id ?? '';
}

type AssetStatus = 'pending' | 'processing' | 'ready' | 'failed' | 'rejected';

/** A video post written straight into the tables (the `fake` provider posture), so the asset status is exactly the one the case needs. */
async function videoPost(input: {
  authorUserId: string;
  caption: string;
  status: AssetStatus;
  deletedAsset?: boolean;
}): Promise<string> {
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
    insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, media_kind)
    values (${labTenantId}::uuid, ${input.authorUserId}::uuid, ${input.caption}, 'followers', 'video')
    returning id::text as id`;
  const postId = post?.id ?? '';
  await adminSql`
    insert into public.feed_post_media
      (tenant_id, post_id, post_media_kind, media_asset_id, kind, position)
    values (${labTenantId}::uuid, ${postId}::uuid, 'video', ${assetId}::uuid, 'video', 0)`;
  return postId;
}

const entitle = async (who: Person): Promise<void> => {
  const res = await request(`/v1/store/products/${world.productId}/purchase`, who.token, {
    method: 'POST',
    body: JSON.stringify({ expectedAmountCents: 1990 }),
  });
  expect(res.status, `purchase -> ${await res.clone().text()}`).toBe(200);
};
const setEntitlement = (who: Person, status: 'active' | 'revoked') =>
  adminSql`
    update public.store_entitlements set status = ${status}
     where product_id = ${world.productId}::uuid and user_id = ${who.userId}::uuid`;

let worldOnce: Promise<void> | undefined;

/**
 * The shared world of the three describes, built ONCE for the file so any of them runs alone: `social`, `communities` and
 * `store` switched on for the lab tenant (put back in the file's `afterAll`), ten throwaway members, an open organization
 * community, one behind a product that `buyer` holds, one that is soft-deleted later, and a member community of `author`.
 */
function buildWorld(): Promise<void> {
  worldOnce ??= (async () => {
    restores.push(await withSocialEnabled('lab'));
    restores.push(await withCommunitiesEnabled('lab'));
    restores.push(await withStoreEnabled('lab'));
    moduleFlags.invalidate(labTenantId);
    for (const label of PERSON_KEYS) await makePerson(label);
    const [admin] = await adminSql<{ user_id: string }[]>`
      select m.user_id::text as user_id from public.memberships m
        join public.users u on u.id = m.user_id
       where m.tenant_id = ${labTenantId}::uuid and u.email = 'admin@rede-lab.local'`;
    const [support] = await adminSql<{ user_id: string }[]>`
      select m.user_id::text as user_id from public.memberships m
        join public.users u on u.id = m.user_id
       where m.tenant_id = ${labTenantId}::uuid and u.email = 'support@rede-lab.local'`;
    staff.adminUserId = admin?.user_id ?? '';
    staff.supportUserId = support?.user_id ?? '';

    for (const [key, name] of [
      ['openOrg', 'aberta'],
      ['lockedOrg', 'trancada'],
      ['doomedOrg', 'apagada'],
    ] as const) {
      const created = await request('/v1/communities', tokens.labAdmin, {
        method: 'POST',
        body: JSON.stringify({ name: `${PREFIX}${name}` }),
      });
      expect(created.status, `community ${name} -> ${await created.clone().text()}`).toBe(201);
      world[key] = ((await created.json()) as { id: string }).id;
    }
    const product = await request('/v1/store/products', tokens.labAdmin, {
      method: 'POST',
      body: JSON.stringify({
        name: `${PREFIX}produto`,
        priceCents: 1990,
        communityIds: [world.lockedOrg],
      }),
    });
    expect(product.status, `product -> ${await product.clone().text()}`).toBe(201);
    world.productId = ((await product.json()) as { id: string }).id;
    await entitle(people.buyer);

    const member = await request('/v1/communities', people.author.token, {
      method: 'POST',
      body: JSON.stringify({ name: `${PREFIX}comunidade da autora` }),
    });
    expect(member.status, `member community -> ${await member.clone().text()}`).toBe(201);
    world.memberComm = ((await member.json()) as { id: string }).id;

    // follower follows author; vfan follows vid. Nobody else follows anybody.
    expect((await follow(people.follower, people.author)).status).toBe(200);
    expect((await follow(people.vfan, people.vid)).status).toBe(200);
  })();
  return worldOnce;
}

/** A 200 whose body is not the locked community's free sample counts as SERVED; a 403, a 404 and the sample count as refused. */
async function servedByPostPage(postId: string, token: string): Promise<boolean> {
  const res = await postPage(postId, token);
  const text = await res.text();
  if (res.status !== 200) {
    expect([403, 404], `post page of ${postId} answered ${res.status}`).toContain(res.status);
    return false;
  }
  return (JSON.parse(text) as FeedPost).access !== 'sample';
}

/** The ids of one search page (`limit=25` holds every fixture), parsed through the published contract. */
async function foundBy(term: string, viewer: Viewer): Promise<FeedPost[]> {
  const page = await pageOf(
    await search(term, viewer.token, '&limit=25'),
    `${viewer.label} searches`,
  );
  return page.items;
}

/**
 * The named exceptions of D-927, and no others. An exception names a post the search MUST omit for this viewer; when
 * `pageServes` is set the post page must serve it (proving the exception is real and not a hidden refusal).
 */
type Exception = { id: string; pageServes?: boolean };

/**
 * The equality helper: for EVERY post of the fixture the search returns it exactly when the post page serves it, in both
 * directions, apart from the `exceptions` the caller names. The search may also never return an id outside the fixture.
 * Returns the ids found, so the caller can assert the concrete set as well (a helper bug cannot then pass vacuously).
 */
async function expectGateEquality(
  viewer: Viewer,
  group: Group,
  exceptions: Exception[] = [],
): Promise<Set<string>> {
  const found = new Set(ids(await foundBy(group.term, viewer)));
  for (const id of found) {
    expect(group.postIds, `${viewer.label}: ${id} is a post of the fixture`).toContain(id);
  }
  const named = new Map(exceptions.map((entry) => [entry.id, entry]));
  for (const id of group.postIds) {
    const served = await servedByPostPage(id, viewer.token);
    const exception = named.get(id);
    if (exception) {
      expect(found.has(id), `${viewer.label}: exception ${id} must be omitted`).toBe(false);
      if (exception.pageServes !== undefined) {
        expect(served, `${viewer.label}: the post page verdict of exception ${id}`).toBe(
          exception.pageServes,
        );
      }
      continue;
    }
    expect(
      found.has(id),
      `${viewer.label}: ${id} search=${found.has(id)} but the post page served=${served}`,
    ).toBe(served);
  }
  return found;
}

describe('12.8 gate tracer', () => {
  const group: Group = { term: `trc${MARK}`, postIds: [] };
  const fx = { org: '', aF: '', oF: '', comm: '' };

  beforeAll(async () => {
    await buildWorld();
    fx.org = (await publishAs(tokens.labAdmin, caption(group.term, 'organizacao'))).id;
    const authorPost = await publishAs(people.author.token, caption(group.term, 'da autora'));
    expect(authorPost.audience).toBe('followers');
    fx.aF = authorPost.id;
    const otherPost = await publishAs(people.other.token, caption(group.term, 'do outro'));
    expect(otherPost.audience).toBe('followers');
    fx.oF = otherPost.id;
    fx.comm = await communityPost(
      people.other.userId,
      world.openOrg,
      caption(group.term, 'na comunidade aberta'),
    );
    group.postIds = [fx.org, fx.aF, fx.oF, fx.comm];
  });

  it('1. SRCH-05, D-927: for a stranger, a follower and the author the search returns exactly the posts the post page serves, in both directions', async () => {
    // The fixture is real: the administrator reads every post of it on the post page, so an omission below cannot be a
    // global failure that happens to look like a refusal.
    for (const id of group.postIds) {
      expect(await servedByPostPage(id, tokens.labAdmin), `admin serves ${id}`).toBe(true);
    }

    const cases: [Person, string[]][] = [
      [people.stranger, [fx.org, fx.comm]],
      [people.follower, [fx.org, fx.aF, fx.comm]],
      [people.author, [fx.org, fx.aF, fx.comm]],
    ];
    for (const [person, expected] of cases) {
      const found = await expectGateEquality(asViewer(person), group);
      expect(sorted(found), `${person.label} finds exactly`).toEqual(sorted(expected));
    }
  });
});

/** What a `FeedPost` carries beyond the contract's required keys, read without widening the published type. */
const removalOf = (item: FeedPost): unknown => (item as Record<string, unknown>).removal;

describe('12.8 gate matrix', () => {
  const group: Group = { term: `mtx${MARK}`, postIds: [] };
  const fx = {
    org: '',
    supportOrg: '',
    aF: '',
    oF: '',
    comm: '',
    lockedPlain: '',
    lockedSample: '',
    vidReady: '',
    vidProc: '',
    vidDeleted: '',
    textDeleted: '',
    doomed: '',
  };

  /** The named exceptions of the unfinished video of ANOTHER person, for every viewer but its author. */
  const unfinished = (pageServes?: boolean): Exception[] => [
    { id: fx.vidProc, pageServes },
    { id: fx.vidDeleted },
  ];

  beforeAll(async () => {
    await buildWorld();
    const t = group.term;
    fx.org = (await publishAs(tokens.labAdmin, caption(t, 'organizacao'))).id;
    fx.supportOrg = await plainPost(staff.supportUserId, caption(t, 'aviso do suporte'), 'tenant');
    fx.aF = (await publishAs(people.author.token, caption(t, 'da autora'))).id;
    fx.oF = (await publishAs(people.other.token, caption(t, 'do outro'))).id;
    fx.comm = await communityPost(
      people.author.userId,
      world.openOrg,
      caption(t, 'na comunidade aberta'),
    );
    // The locked community: a plain community post and, NEWER, the organization-voiced post RLS admits as the free sample.
    fx.lockedPlain = await communityPost(
      people.buyer.userId,
      world.lockedOrg,
      caption(t, 'comprador na trancada'),
      'community',
      hoursAgo(2),
    );
    fx.lockedSample = await communityPost(
      people.buyer.userId,
      world.lockedOrg,
      caption(t, 'comprador, amostra'),
      'tenant',
      hoursAgo(1),
    );
    fx.vidReady = await videoPost({
      authorUserId: people.vid.userId,
      caption: caption(t, 'video pronto'),
      status: 'ready',
    });
    fx.vidProc = await videoPost({
      authorUserId: people.vid.userId,
      caption: caption(t, 'video processando'),
      status: 'processing',
    });
    fx.vidDeleted = await videoPost({
      authorUserId: people.vid.userId,
      caption: caption(t, 'video com ativo apagado'),
      status: 'ready',
      deletedAsset: true,
    });
    fx.textDeleted = await plainPost(people.author.userId, caption(t, 'apagada'), 'followers');
    await adminSql`update public.feed_posts set deleted_at = now() where id = ${fx.textDeleted}::uuid`;
    fx.doomed = await communityPost(
      people.other.userId,
      world.doomedOrg,
      caption(t, 'comunidade apagada'),
    );
    await adminSql`update public.communities set deleted_at = now() where id = ${world.doomedOrg}::uuid`;

    group.postIds = Object.values(fx);
  });

  it('1. D-927, SRCH-05, EDGE-SRCH-05: every viewer kind finds exactly what the post page serves, in both directions, with only the unfinished video of another person as an exception', async () => {
    const cases: [Viewer, string[], Exception[]][] = [
      [asViewer(people.stranger), [fx.org, fx.supportOrg, fx.comm], unfinished()],
      [asViewer(people.reader), [fx.org, fx.supportOrg, fx.comm], unfinished()],
      [asViewer(people.follower), [fx.org, fx.supportOrg, fx.aF, fx.comm], unfinished()],
      [asViewer(people.author), [fx.org, fx.supportOrg, fx.aF, fx.comm], unfinished()],
      [
        asViewer(people.buyer),
        [fx.org, fx.supportOrg, fx.comm, fx.lockedPlain, fx.lockedSample],
        unfinished(),
      ],
      [asViewer(people.vfan), [fx.org, fx.supportOrg, fx.comm, fx.vidReady], unfinished(true)],
      [
        asViewer(people.vid),
        [fx.org, fx.supportOrg, fx.comm, fx.vidReady, fx.vidProc, fx.vidDeleted],
        [],
      ],
    ];
    for (const [viewer, expected, exceptions] of cases) {
      const found = await expectGateEquality(viewer, group, exceptions);
      expect(sorted(found), `${viewer.label} finds exactly`).toEqual(sorted(expected));
    }
  });

  it('2. D-928, SRCH-06, EDGE-SRCH-06: the moderator finds every live member post and the community posts they may open, each carrying removal moderation, and their own organization post once with none', async () => {
    const viewer = ADMIN();
    const items = await foundBy(group.term, viewer);
    const found = new Set(ids(items));
    const expected = [
      fx.org,
      fx.supportOrg,
      fx.aF,
      fx.oF,
      fx.comm,
      fx.lockedPlain,
      fx.lockedSample,
      fx.vidReady,
    ];
    expect(sorted(found)).toEqual(sorted(expected));
    // Equality with the post page, the unfinished video of another person being the named exception (the page serves it).
    expect(sorted(await expectGateEquality(viewer, group, unfinished(true)))).toEqual(
      sorted(expected),
    );

    // The rider is the one Explorar carries: a MEMBER post somebody else wrote, and nothing else.
    for (const id of [fx.aF, fx.oF, fx.comm, fx.lockedPlain, fx.vidReady]) {
      const item = items.find((entry) => entry.id === id);
      expect(removalOf(item as FeedPost), `removal on ${id}`).toBe('moderation');
    }
    for (const id of [fx.org, fx.supportOrg, fx.lockedSample]) {
      const item = items.find((entry) => entry.id === id);
      expect(item, `${id} is on the page`).toBeDefined();
      expect('removal' in (item as FeedPost), `no removal key on ${id}`).toBe(false);
    }
    // Their own post appears once.
    expect(ids(items).filter((id) => id === fx.org)).toHaveLength(1);

    // Nobody else gains the rider: the follower, the author and a stranger read the same posts with no `removal` key.
    for (const person of [people.follower, people.author, people.stranger, people.buyer]) {
      for (const item of await foundBy(group.term, asViewer(person))) {
        expect('removal' in item, `${person.label} sees no removal on ${item.id}`).toBe(false);
      }
    }
    // An empty page for the moderator is the same envelope as for anybody.
    const empty = await pageOf(
      await search(`nobody${MARK}`, tokens.labAdmin),
      'moderator, nothing written',
    );
    expect(empty).toEqual({ items: [], nextCursor: null });
  });

  it('3. D-928, D-940, T-12.8-13: a REAL support session finds the organization posts and the community posts, and no followers post of anybody', async () => {
    const viewer = SUPPORT();
    const items = await foundBy(group.term, viewer);
    const found = new Set(ids(items));
    for (const followers of [fx.aF, fx.oF, fx.vidReady, fx.vidProc, fx.vidDeleted]) {
      expect(found.has(followers), `support must not find followers post ${followers}`).toBe(false);
    }
    for (const id of [fx.org, fx.supportOrg, fx.comm]) {
      expect(found.has(id), `support finds ${id}`).toBe(true);
    }
    // No role comparison anywhere: the same route, the same page shape, and no moderator rider for a support user.
    for (const item of items) expect('removal' in item).toBe(false);
    const equal = await expectGateEquality(viewer, group, unfinished());
    expect(sorted(equal)).toEqual(sorted(found));
  });

  it('4. D-927, SRCH-08: a locked community is never found, the sample included; an entitlement shows it on the very next search and its revocation hides it again', async () => {
    const hiddenSet = [fx.org, fx.supportOrg, fx.comm];
    // The post page answers a non-buyer 403 or 200 carrying `access: sample`: both are refusals.
    for (const id of [fx.lockedPlain, fx.lockedSample]) {
      const res = await postPage(id, people.reader.token);
      const text = await res.text();
      expect([200, 403], `post page of ${id} -> ${res.status}`).toContain(res.status);
      if (res.status === 200) expect((JSON.parse(text) as FeedPost).access).toBe('sample');
    }
    const before = await expectGateEquality(asViewer(people.reader), group, unfinished());
    expect(sorted(before)).toEqual(sorted(hiddenSet));

    await entitle(people.reader);
    try {
      const granted = await expectGateEquality(asViewer(people.reader), group, unfinished());
      expect(sorted(granted)).toEqual(sorted([...hiddenSet, fx.lockedPlain, fx.lockedSample]));
    } finally {
      await setEntitlement(people.reader, 'revoked');
    }
    const revoked = await expectGateEquality(asViewer(people.reader), group, unfinished());
    expect(sorted(revoked)).toEqual(sorted(hiddenSet));
  });

  it('5. EDGE-SRCH-05: a follow and an unfollow take effect on the very next search, never a cache', async () => {
    const viewer = asViewer(people.follower);
    expect((await foundBy(group.term, viewer)).map((item) => item.id)).toContain(fx.aF);
    expect((await unfollow(people.follower, people.author)).status).toBe(200);
    try {
      const without = await expectGateEquality(viewer, group, unfinished());
      expect(without.has(fx.aF)).toBe(false);
    } finally {
      expect((await follow(people.follower, people.author)).status).toBe(200);
    }
    const back = await expectGateEquality(viewer, group, unfinished());
    expect(back.has(fx.aF)).toBe(true);
  });

  it('6. D-927, SRCH-08, EDGE-SRCH-05: a block hides the blocked author for the blocker only, with no signal and on the very next search', async () => {
    const blkTerm = `blk${MARK}`;
    const onlyTerm = `bko${MARK}`;
    const byBlockee = await communityPost(
      people.blockee.userId,
      world.openOrg,
      caption(blkTerm, 'do bloqueado'),
    );
    const byBlocker = await communityPost(
      people.blocker.userId,
      world.openOrg,
      caption(blkTerm, 'do bloqueador'),
    );
    const onlyBlockee = await communityPost(
      people.blockee.userId,
      world.openOrg,
      caption(onlyTerm, 'so do bloqueado'),
    );
    const mini: Group = { term: blkTerm, postIds: [byBlockee, byBlocker] };
    const blocker = asViewer(people.blocker);
    const blockee = asViewer(people.blockee);

    // Before the block both sides find both posts (the control that the hiding below is the block and nothing else).
    expect(sorted(await expectGateEquality(blocker, mini))).toEqual(sorted([byBlockee, byBlocker]));
    expect(sorted(await expectGateEquality(blockee, mini))).toEqual(sorted([byBlockee, byBlocker]));
    expect(ids(await foundBy(onlyTerm, blocker))).toEqual([onlyBlockee]);

    const block = await request('/v1/blocks', people.blocker.token, {
      method: 'POST',
      body: JSON.stringify({ userId: people.blockee.userId }),
    });
    expect(block.status).toBeLessThan(300);
    try {
      // The blocker no longer finds the blocked member's post, and the post page refuses it the same way.
      expect(sorted(await expectGateEquality(blocker, mini))).toEqual([byBlocker]);
      expect((await postPage(byBlockee, people.blocker.token)).status).toBe(404);
      // The block is a VIEWER predicate (AD-2: no signal to the blocked member): the blocked member's search equals the
      // post page for them too, and still reaches the blocker's post, exactly as the post page does.
      expect(sorted(await expectGateEquality(blockee, mini))).toEqual(
        sorted([byBlockee, byBlocker]),
      );

      // A page of matches that are all hidden is byte for byte the page for a term nobody wrote (no hint, no count).
      const hiddenOnly = await search(onlyTerm, people.blocker.token);
      const nothing = await search(`nobody${MARK}`, people.blocker.token);
      expect(hiddenOnly.status).toBe(200);
      const hiddenText = await bodyText(hiddenOnly);
      expect(hiddenText).toBe(await bodyText(nothing));
      expect(JSON.parse(hiddenText)).toEqual({ items: [], nextCursor: null });
    } finally {
      const unblock = await request(`/v1/blocks/${people.blockee.userId}`, people.blocker.token, {
        method: 'DELETE',
      });
      expect(unblock.status).toBeLessThan(300);
    }
    // The unblock takes effect on the very next search too.
    expect(sorted(await expectGateEquality(blocker, mini))).toEqual(sorted([byBlockee, byBlocker]));
  });

  it('7. D-907, D-927, SRCH-08: another person’s unfinished video is absent while the post page serves it; the author finds their own; a ready video is found by whoever may read it; a deleted asset drops out', async () => {
    // The first named exception, shown to be real: the post page serves the follower the unfinished video.
    expect(await servedByPostPage(fx.vidProc, people.vfan.token)).toBe(true);
    expect(await servedByPostPage(fx.vidProc, tokens.labAdmin)).toBe(true);
    for (const viewer of [asViewer(people.vfan), ADMIN()]) {
      const found = new Set(ids(await foundBy(group.term, viewer)));
      expect(found.has(fx.vidProc), `${viewer.label} omits the unfinished video`).toBe(false);
      expect(found.has(fx.vidDeleted), `${viewer.label} omits the deleted-asset video`).toBe(false);
      expect(found.has(fx.vidReady), `${viewer.label} finds the ready video`).toBe(true);
    }
    // The author finds their own (assumption A4), and the ready one.
    const own = new Set(ids(await foundBy(group.term, asViewer(people.vid))));
    expect(own.has(fx.vidProc)).toBe(true);
    expect(own.has(fx.vidReady)).toBe(true);
    // The asset turns ready and the VERY NEXT search by the follower finds the post.
    await adminSql`
      update public.media_assets
         set status = 'ready', ready_at = now(), playback_id = ${`pb-${crypto.randomUUID()}`}, duration_seconds = 15
       where id in (select media_asset_id from public.feed_post_media where post_id = ${fx.vidProc}::uuid)`;
    const after = new Set(ids(await foundBy(group.term, asViewer(people.vfan))));
    expect(after.has(fx.vidProc)).toBe(true);
    // Back to unfinished, so the other cases keep their fixture.
    await adminSql`
      update public.media_assets set status = 'processing', ready_at = null, playback_id = null, duration_seconds = null
       where id in (select media_asset_id from public.feed_post_media where post_id = ${fx.vidProc}::uuid)`;
  });

  it('8. D-927, SRCH-08: a deleted post and the post of a deleted community are absent for everybody and the post page refuses them', async () => {
    for (const viewer of [ADMIN(), SUPPORT(), asViewer(people.author), asViewer(people.other)]) {
      const found = new Set(ids(await foundBy(group.term, viewer)));
      for (const id of [fx.textDeleted, fx.doomed]) {
        expect(found.has(id), `${viewer.label} must not find ${id}`).toBe(false);
        expect(await servedByPostPage(id, viewer.token), `post page refuses ${id}`).toBe(false);
      }
    }
  });
});

describe('12.8 flags, paging and literals', () => {
  describe('flags (D-929, SRCH-07)', () => {
    const group: Group = { term: `flg${MARK}`, postIds: [] };
    const fx = { org: '', aF: '', commOpen: '', commMember: '' };

    beforeAll(async () => {
      await buildWorld();
      fx.org = (await publishAs(tokens.labAdmin, caption(group.term, 'organizacao'))).id;
      fx.aF = (await publishAs(people.author.token, caption(group.term, 'da autora'))).id;
      fx.commOpen = await communityPost(
        people.other.userId,
        world.openOrg,
        caption(group.term, 'comunidade aberta'),
      );
      fx.commMember = await communityPost(
        people.author.userId,
        world.memberComm,
        caption(group.term, 'comunidade da autora'),
      );
      group.postIds = Object.values(fx);
    });

    it('1. with feed off the route answers the module 404 MODULE_DISABLED and nothing else of the page', async () => {
      const restore = await setLabModule('feed', false);
      try {
        for (const token of [people.stranger.token, tokens.labAdmin]) {
          const res = await search(group.term, token);
          expect(res.status).toBe(404);
          const text = await res.text();
          expect((JSON.parse(text) as Envelope).error.code).toBe('MODULE_DISABLED');
          expect(text).not.toContain('items');
          expect(text).not.toContain(PREFIX);
        }
      } finally {
        await restore();
      }
      expect((await search(group.term, people.stranger.token)).status).toBe(200);
    });

    it('2. with social off no followers post is found, a member community post stays findable, and the organization posts are still searched', async () => {
      const baseline = new Map<string, string[]>([
        [people.follower.label, [fx.org, fx.aF, fx.commOpen, fx.commMember]],
        [ADMIN().label, [fx.org, fx.aF, fx.commOpen, fx.commMember]],
        [people.stranger.label, [fx.org, fx.commOpen, fx.commMember]],
      ]);
      const viewers = [asViewer(people.follower), ADMIN(), asViewer(people.stranger)];
      for (const viewer of viewers) {
        const found = await expectGateEquality(viewer, group);
        expect(sorted(found), `${viewer.label} with social on`).toEqual(
          sorted(baseline.get(viewer.label) ?? []),
        );
      }
      const restore = await setLabModule('social', false);
      try {
        for (const viewer of viewers) {
          const found = await expectGateEquality(viewer, group);
          // The moderator included: with social off they find no followers post either, exactly as the post page.
          expect(sorted(found), `${viewer.label} with social off`).toEqual(
            sorted([fx.org, fx.commOpen, fx.commMember]),
          );
        }
      } finally {
        await restore();
      }
      const back = await expectGateEquality(asViewer(people.follower), group);
      expect(back.has(fx.aF)).toBe(true);
    });

    it('3. with communities off no community post is found; the plain posts stay', async () => {
      const restore = await setLabModule('communities', false);
      try {
        const communityPosts: Exception[] = [{ id: fx.commOpen }, { id: fx.commMember }];
        const stranger = await expectGateEquality(asViewer(people.stranger), group, communityPosts);
        expect(sorted(stranger)).toEqual([fx.org]);
        const follower = await expectGateEquality(asViewer(people.follower), group, communityPosts);
        expect(sorted(follower)).toEqual(sorted([fx.org, fx.aF]));
        const moderator = await expectGateEquality(ADMIN(), group, communityPosts);
        expect(sorted(moderator)).toEqual(sorted([fx.org, fx.aF]));
      } finally {
        await restore();
      }
      const back = await expectGateEquality(asViewer(people.stranger), group);
      expect(back.has(fx.commOpen)).toBe(true);
    });
  });

  describe('paging (D-931, D-932, SRCH-04)', () => {
    const term = `pg${MARK}`;
    const baseMs = Date.now();
    const at = (hours: number): string => new Date(baseMs - hours * 3_600_000).toISOString();
    /** ONE instant, to the microsecond, shared by two rows: the keyset must separate them by id. */
    const tieStamp = at(5).replace('Z', '456Z');
    let expectedOrder: string[] = [];
    let hiddenAfterLast = '';

    beforeAll(async () => {
      await buildWorld();
      const newer: string[] = [];
      for (const hours of [1, 2, 3]) {
        newer.push(
          await plainPost(staff.adminUserId, caption(term, `novo ${hours}`), 'tenant', at(hours)),
        );
      }
      const tie = [
        await plainPost(staff.adminUserId, caption(term, 'empate a'), 'tenant', tieStamp),
        await plainPost(staff.adminUserId, caption(term, 'empate b'), 'tenant', tieStamp),
      ];
      const older: string[] = [];
      for (const hours of [6, 7, 8, 9]) {
        older.push(
          await plainPost(staff.adminUserId, caption(term, `velho ${hours}`), 'tenant', at(hours)),
        );
      }
      // Newest first; the tied pair by id descending (the keyset's second key).
      expectedOrder = [...newer, ...tie.sort().reverse(), ...older];
      // A post of a member the blocker will block, OLDER than every visible match: it comes after the last visible one.
      hiddenAfterLast = await communityPost(
        people.blockee.userId,
        world.openOrg,
        caption(term, 'escondido, depois do ultimo'),
        'community',
        at(12),
      );
    });

    const walkFor = async (
      viewerToken: string,
      limit: number,
      wanted: string,
    ): Promise<{ all: string[]; cursors: (string | null)[] }> => {
      const all: string[] = [];
      const cursors: (string | null)[] = [];
      let cursor: string | null = null;
      for (let guard = 0; guard < 30; guard += 1) {
        const extra: string = `&limit=${limit}${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`;
        const page: FeedPage = await pageOf(await search(wanted, viewerToken, extra), 'walk');
        all.push(...ids(page.items));
        cursors.push(page.nextCursor);
        cursor = page.nextCursor;
        if (cursor === null) return { all, cursors };
      }
      throw new Error('the walk did not end: the cursor never ran out');
    };

    it('1. a limit=2 walk over the ten matches the stranger may open returns each exactly once in the newest-first order, the equal-instant pair split across a page boundary, and the cursor null only on the last page', async () => {
      // The stranger blocked nobody, so the post of `blockee` written after the last of the nine is the tenth match for them.
      const strangerOrder = [...expectedOrder, hiddenAfterLast];
      expect(strangerOrder).toHaveLength(10);
      const { all, cursors } = await walkFor(people.stranger.token, 2, term);
      expect(all).toEqual(strangerOrder);
      expect(new Set(all).size).toBe(10);
      expect(cursors.at(-1)).toBeNull();
      for (const cursor of cursors.slice(0, -1)) expect(cursor).not.toBeNull();
      expect(cursors).toHaveLength(5);
      // The microsecond tie is real in the table, so the walk above did separate two rows of ONE instant.
      const [ties] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from (
          select created_at from public.feed_posts where caption like ${`${PREFIX}${term}%`}
           group by created_at having count(*) = 2) t`;
      expect(ties?.n).toBe(1);
      // The same walk at limit 1 and 25 visits the same sequence.
      expect((await walkFor(people.stranger.token, 1, term)).all).toEqual(strangerOrder);
      expect((await walkFor(people.stranger.token, 25, term)).all).toEqual(strangerOrder);
    });

    it('2. T-12.8-03: a hidden match written AFTER the last visible one never yields a cursor', async () => {
      const blockedBefore = await pageOf(
        await search(term, people.blocker.token, '&limit=9'),
        'blocker before the block',
      );
      // Control: before the block the tenth match is real, so a full page of nine HAS a cursor.
      expect(blockedBefore.items).toHaveLength(9);
      expect(blockedBefore.nextCursor).not.toBeNull();

      const block = await request('/v1/blocks', people.blocker.token, {
        method: 'POST',
        body: JSON.stringify({ userId: people.blockee.userId }),
      });
      expect(block.status).toBeLessThan(300);
      try {
        const page = await pageOf(
          await search(term, people.blocker.token, '&limit=9'),
          'blocker after the block',
        );
        expect(ids(page.items)).toEqual(expectedOrder);
        expect(page.items.map((item) => item.id)).not.toContain(hiddenAfterLast);
        expect(page.nextCursor).toBeNull();
        // A narrower walk ends on a null cursor as well, with the hidden match never surfacing.
        const { all, cursors } = await walkFor(people.blocker.token, 2, term);
        expect(all).toEqual(expectedOrder);
        expect(cursors.at(-1)).toBeNull();
      } finally {
        const unblock = await request(`/v1/blocks/${people.blockee.userId}`, people.blocker.token, {
          method: 'DELETE',
        });
        expect(unblock.status).toBeLessThan(300);
      }
    });

    it('3. T-12.8-03: a page whose only matches are hidden from the viewer is byte for byte the page for a term nobody wrote', async () => {
      const hiddenTerm = `hid${MARK}`;
      const hidden = await communityPost(
        people.blockee.userId,
        world.openOrg,
        caption(hiddenTerm, 'so do bloqueado'),
      );
      expect(ids(await foundBy(hiddenTerm, asViewer(people.blocker)))).toEqual([hidden]);
      const block = await request('/v1/blocks', people.blocker.token, {
        method: 'POST',
        body: JSON.stringify({ userId: people.blockee.userId }),
      });
      expect(block.status).toBeLessThan(300);
      try {
        for (const extra of ['', '&limit=1']) {
          const hiddenOnly = await search(hiddenTerm, people.blocker.token, extra);
          const nobody = await search(`nobody${MARK}`, people.blocker.token, extra);
          expect(hiddenOnly.status).toBe(200);
          const text = await bodyText(hiddenOnly);
          expect(text).toBe(await bodyText(nobody));
          expect(JSON.parse(text)).toEqual({ items: [], nextCursor: null });
        }
      } finally {
        await request(`/v1/blocks/${people.blockee.userId}`, people.blocker.token, {
          method: 'DELETE',
        });
      }
    });

    it('4. T-12.8-12: a cursor read for one term and sent with another only continues the keyset: a 200, never a 5xx, never a post the viewer may not read', async () => {
      const first = await pageOf(
        await search(term, people.stranger.token, '&limit=2'),
        'term A page 1',
      );
      expect(first.nextCursor).not.toBeNull();
      const cursor = first.nextCursor ?? '';
      const otherTerm = `pgb${MARK}`;
      // One post NEWER than the cursor's position and three OLDER: only the older ones continue the keyset.
      const newer = await plainPost(
        staff.adminUserId,
        caption(otherTerm, 'novo'),
        'tenant',
        at(0.01),
      );
      const older: string[] = [];
      for (const hours of [30, 31, 32]) {
        older.push(
          await plainPost(
            staff.adminUserId,
            caption(otherTerm, `velho ${hours}`),
            'tenant',
            at(hours),
          ),
        );
      }
      // A follower-only post of somebody the stranger does not follow, older too: the cursor must not open it.
      const refused = await plainPost(
        people.other.userId,
        caption(otherTerm, 'so de seguidores'),
        'followers',
        at(33),
      );
      const res = await search(
        otherTerm,
        people.stranger.token,
        `&limit=25&cursor=${encodeURIComponent(cursor)}`,
      );
      expect(res.status).toBeLessThan(500);
      const page = await pageOf(res, 'term B with the cursor of term A');
      expect(sorted(ids(page.items))).toEqual(sorted(older));
      expect(ids(page.items)).not.toContain(newer);
      expect(ids(page.items)).not.toContain(refused);
      for (const item of page.items) {
        expect(await servedByPostPage(item.id, people.stranger.token), item.id).toBe(true);
      }
      // A garbled cursor degrades to the first page, never a 5xx (decodeCursor is total).
      const garbled = await search(otherTerm, people.stranger.token, '&cursor=not-a-cursor');
      expect(garbled.status).toBeLessThan(500);
      await garbled.text();
    });
  });

  describe('literals (D-930, SRCH-11, T-12.8-05)', () => {
    it.each([
      ['the percent sign', '%%%', 'cem %%% de certeza', ['cem por cento', 'abc def ghi']],
      ['the underscore', '___', 'campo ___ em branco', ['abc def ghi', 'x_y z']],
      ['the backslash', 'x\\y', 'caminho x\\y ok', ['xzy', 'x1y', 'x\\\\y']],
    ])(
      '%s: the term %j matches only the caption that holds those characters literally, never every post',
      async (_label, term, literalText, decoyTexts) => {
        await buildWorld();
        const tag = `lit${MARK}${term.length}${term.charCodeAt(0)}`;
        const literal = await plainPost(
          staff.adminUserId,
          `${PREFIX}${tag} ${literalText}`,
          'tenant',
        );
        const decoys: string[] = [];
        for (const text of decoyTexts) {
          decoys.push(await plainPost(staff.adminUserId, `${PREFIX}${tag} ${text}`, 'tenant'));
        }
        const items = await foundBy(term, asViewer(people.stranger));
        const found = new Set(ids(items));
        expect(found.has(literal), 'the literal caption is found').toBe(true);
        for (const decoy of decoys) {
          expect(found.has(decoy), `decoy ${decoy} must not match`).toBe(false);
        }
        // Everything found carries the characters literally: a wildcard would have matched captions that do not.
        for (const item of items) {
          expect(item.caption.toLowerCase(), `${item.id} holds the term`).toContain(term);
        }
        // A wildcard term never returns more than the literal posts: far fewer than the posts of the tenant.
        const all = await pageOf(await request('/v1/feed?limit=25', people.stranger.token), 'feed');
        expect(items.length).toBeLessThanOrEqual(all.items.length);
      },
    );
  });
});

/**
 * 12.8-04 (SRCH-34, D-943, T-12.8-10; EDGE-SRCH-34) — the application never writes the term or a caption to a log line.
 *
 * The capture is the root logger's own stream (the `payments-webhook.test.ts` technique), so it sees every line the API
 * process writes while the reads run: the `feed.search` event of the module and the access line of every request. The marker
 * is accented and mixed-case on purpose, so an encoding difference (an escaped form, a folded form, a percent-encoded query
 * string) cannot hide a leak. What the platform's request logs (Cloud Run, Vercel) keep of the query string is the accepted
 * residual of D-943 and a row of the owner's ledger; nothing here can see it.
 */
describe('12.8 secrecy', () => {
  /** Everything the API process writes through the root logger's destination while `run` executes. */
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

  const fold = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

  it('1. a search that finds, a search that finds nothing and a refused short term write no line holding the term, its folded form, a caption or a query string', async () => {
    const marker = `ÑandúÇãoÜ${MARK}Zé`;
    const captionText = `${PREFIX}Reunião da turma ${marker} no sábado`;
    const published = await publish(tokens.labAdmin, captionText);
    expect(published.status).toBe(201);
    const postId = ((await published.json()) as FeedPost).id;
    const nobody = `Ninguém${MARK}Escreveu`;

    const lines = await captureLogs(async () => {
      // Found: the marker as typed, in upper case (the fold is in the statement).
      const found = await pageOf(
        await search(marker.toUpperCase(), tokens.member),
        'the finding search',
      );
      expect(ids(found.items)).toEqual([postId]);
      // Found nothing.
      const none = await pageOf(await search(nobody, tokens.member), 'the empty search');
      expect(none.items).toEqual([]);
      // Refused before any read.
      expect((await search('ab', tokens.member)).status).toBe(400);
    });
    const joined = lines.join('');

    // NON-VACUOUS: the capture saw the shape event of both reads that ran and the access line of all three requests.
    expect(lines.filter((line) => line.includes('"event":"feed.search"'))).toHaveLength(2);
    const requestLines = lines
      .filter((line) => line.includes('"message":"request"'))
      .map((line) => JSON.parse(line) as { path: string; status: number });
    expect(requestLines.length).toBeGreaterThanOrEqual(3);
    expect(requestLines.map((line) => line.status).sort()).toEqual([200, 200, 400]);

    // Absence, in every form a leak could take.
    const needles = [
      marker,
      marker.toUpperCase(),
      marker.toLowerCase(),
      fold(marker),
      JSON.stringify(marker).slice(1, -1),
      encodeURIComponent(marker),
      encodeURIComponent(marker.toUpperCase()),
      captionText,
      `${PREFIX}Reunião da turma`,
      nobody,
      fold(nobody),
      encodeURIComponent(nobody),
      MARK,
    ];
    for (const needle of needles) {
      expect(joined.includes(needle), `no captured line contains ${JSON.stringify(needle)}`).toBe(
        false,
      );
    }
    // The access line writes the path with no query string.
    for (const line of requestLines) {
      expect(line.path).toBe('/v1/feed');
      expect(line.path).not.toContain('?');
      expect(line.path).not.toContain('q=');
    }

    // The shape event carries the shape and none of the keys that could hold the term.
    for (const line of lines.filter((l) => l.includes('"event":"feed.search"'))) {
      const event = JSON.parse(line) as Record<string, unknown>;
      expect(event.hasQuery).toBe(true);
      for (const key of ['q', 'term', 'caption', 'needle', 'query', 'folded']) {
        expect(Object.hasOwn(event, key), `feed.search carries no "${key}" key`).toBe(false);
      }
      expect(Object.keys(event).sort()).toEqual(
        [
          'canModerate',
          'event',
          'hasNext',
          'hasQuery',
          'hostname',
          'limit',
          'message',
          'name',
          'pid',
          'requestId',
          'returned',
          'severity',
          'tenantId',
          'time',
          'userId',
        ].sort(),
      );
    }
  });

  it('2. a request with no q logs exactly what it logged before: the feed.list event, with its own keys, and no feed.search line (EDGE-SRCH-34)', async () => {
    const lines = await captureLogs(async () => {
      expect((await request('/v1/feed?limit=5', tokens.member)).status).toBe(200);
    });
    expect(lines.some((line) => line.includes('"event":"feed.search"'))).toBe(false);
    const listed = lines.filter((line) => line.includes('"event":"feed.list"'));
    expect(listed).toHaveLength(1);
    const event = JSON.parse(listed[0] ?? '{}') as Record<string, unknown>;
    expect(Object.keys(event).sort()).toEqual(
      [
        'communitiesEnabled',
        'event',
        'hasNext',
        'hostname',
        'limit',
        'media',
        'message',
        'name',
        'pid',
        'requestId',
        'returned',
        'severity',
        'tenantId',
        'time',
        'userId',
      ].sort(),
    );
    expect(Object.hasOwn(event, 'hasQuery')).toBe(false);
  });
});
