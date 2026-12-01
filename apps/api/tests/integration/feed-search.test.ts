import { sqlClient } from '@rede-social/core/db';
import { type FeedPage, type FeedPost, feedPageSchema } from '@rede-social/module-feed/contracts';
import { feedRoutes } from '@rede-social/module-feed/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  adminSql,
  api,
  createSharedIdentity,
  HOSTS,
  removeIdentitiesByPrefix,
  SEED_PASSWORD,
  signInAs,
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
 */

type Envelope = { error: { code: string; message?: string; details?: Record<string, unknown> } };

const PREFIX = 'Teste 12.8 ';
const SHARED = 'srch128';
/** ASCII, lower-case and unique per run: part of every searched word. */
const MARK = `m${Date.now().toString(36)}`;

const tokens = { labAdmin: '', member: '' };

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

async function sweep(): Promise<void> {
  await adminSql`delete from public.feed_posts where caption like ${`${PREFIX}%`}`;
}

beforeAll(async () => {
  if (!SEED_PASSWORD) throw new Error('SEED_PASSWORD is required (same value as `pnpm db:seed`)');
  await removeIdentitiesByPrefix(SHARED);
  await sweep();
  tokens.labAdmin = await signInAs('admin@rede-lab.local', SEED_PASSWORD);
  const identity = await createSharedIdentity({
    prefix: SHARED,
    memberships: [{ host: 'lab', displayName: `${PREFIX}leitor` }],
  });
  tokens.member = await signInAs(identity.email, SEED_PASSWORD);
});

afterAll(async () => {
  await sweep();
  await removeIdentitiesByPrefix(SHARED);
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
