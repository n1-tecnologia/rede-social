import { sqlClient } from '@rede-social/core/db';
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
