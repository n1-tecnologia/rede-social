import { ACCESS_REFUSALS } from '@rede-social/contracts/access';
import { FEED_PAGE_SIZE } from '@rede-social/module-feed/contracts';
import { redirect } from 'next/navigation';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '@/lib/api';
import { ApiClientError } from '@/lib/bootstrap';
import {
  getAuthorCount,
  getFeed,
  loadPost,
  loadProfileGrid,
  loadSearchPage,
  pinPost,
  unpinPost,
} from './feed';

/**
 * 09-11 (D-469, UI-D-499, T-09-38): `loadPost` and the 403 a stranger gets on a followers-only member
 * post. The claims:
 *
 *  1. A 403 whose `details.access` is `follow_required` and whose `details.author` is the strict
 *     `postLockedAuthorSchema` shape is the `follow-required` result, carrying exactly that author.
 *  2. A malformed or missing author, an author with an extra key, or an author id that is not a uuid
 *     falls back to the standard `not-found`: an attacker-chosen body can never draw the locked card.
 *  3. The access value is matched BY NAME against `ACCESS_REFUSALS`, and `community_locked` keeps its
 *     08.2 redirect to the community page untouched.
 *  4. 404 and 400 stay `not-found`.
 */

vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((path: string) => {
    throw new Error(`redirect:${path}`);
  }),
}));

const MEMBERSHIP = '11111111-1111-4111-8111-111111111111';
const COMMUNITY = '33333333-3333-4333-8333-333333333333';
const AVATAR = '44444444-4444-4444-8444-444444444444';

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function forbidden(details: Record<string, unknown>): Response {
  return json({ error: { code: 'FORBIDDEN', message: 'forbidden', requestId: 'r', details } }, 403);
}

const AUTHOR = { membershipId: MEMBERSHIP, displayName: 'Helena Küster', avatarAssetId: AVATAR };

beforeEach(() => {
  vi.mocked(apiFetch).mockReset();
  vi.mocked(redirect).mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('loadPost - the follow-required answer', () => {
  it('P1: ACCESS_REFUSALS contains follow_required, found by name and never by position', () => {
    expect(ACCESS_REFUSALS).toContain('follow_required');
    expect(ACCESS_REFUSALS[0]).toBe('community_locked');
  });

  it('P2: a 403 follow_required with a valid author is the follow-required result', async () => {
    vi.mocked(apiFetch).mockResolvedValue(forbidden({ access: 'follow_required', author: AUTHOR }));
    await expect(loadPost('post-id')).resolves.toEqual({
      status: 'follow-required',
      author: AUTHOR,
    });
  });

  it('P3: an author without a photo (avatarAssetId null) is still the follow-required result', async () => {
    const author = { ...AUTHOR, avatarAssetId: null };
    vi.mocked(apiFetch).mockResolvedValue(forbidden({ access: 'follow_required', author }));
    await expect(loadPost('post-id')).resolves.toEqual({ status: 'follow-required', author });
  });

  it.each([
    ['no author at all', { access: 'follow_required' }],
    ['an author that is not an object', { access: 'follow_required', author: 'Helena' }],
    [
      'a membership id that is not a uuid',
      { access: 'follow_required', author: { ...AUTHOR, membershipId: '../../admin' } },
    ],
    [
      'an author carrying an extra key (the schema is strict)',
      { access: 'follow_required', author: { ...AUTHOR, caption: 'the secret caption' } },
    ],
    [
      'a display name that is not a string',
      { access: 'follow_required', author: { ...AUTHOR, displayName: 7 } },
    ],
  ])('P4: %s falls back to the standard not-found screen', async (_label, details) => {
    vi.mocked(apiFetch).mockResolvedValue(forbidden(details));
    await expect(loadPost('post-id')).resolves.toEqual({ status: 'not-found' });
    expect(redirect).not.toHaveBeenCalled();
  });

  it('P5: community_locked keeps its 08.2 redirect to the community page', async () => {
    vi.mocked(apiFetch).mockResolvedValue(
      forbidden({ access: 'community_locked', communityId: COMMUNITY }),
    );
    await expect(loadPost('post-id')).rejects.toThrow(
      `redirect:/comunidades/${COMMUNITY}?exclusivo=1`,
    );
  });

  it('P6: a community_locked body is never read as a follow-required one', async () => {
    vi.mocked(apiFetch).mockResolvedValue(
      forbidden({ access: 'community_locked', communityId: COMMUNITY, author: AUTHOR }),
    );
    await expect(loadPost('post-id')).rejects.toThrow('redirect:/comunidades/');
  });

  it.each([404, 400])('P7: a bare %i is the standard not-found', async (status) => {
    vi.mocked(apiFetch).mockResolvedValue(new Response(null, { status }));
    await expect(loadPost('post-id')).resolves.toEqual({ status: 'not-found' });
  });

  it('P8: a 500 that carries a follow_required body is an error, never the locked card', async () => {
    vi.mocked(apiFetch).mockResolvedValue(
      json(
        {
          error: {
            code: 'X',
            message: 'x',
            requestId: 'r',
            details: { access: 'follow_required', author: AUTHOR },
          },
        },
        500,
      ),
    );
    await expect(loadPost('post-id')).resolves.toEqual({ status: 'error' });
  });
});

/**
 * 12.6 (GRID-21, GRID-27; D-897, D-909): the web library turns the API's answers about a member's
 * publications grid into the four states a screen renders, and the count into its four states. The
 * claims:
 *
 *  1. `authorId` and `limit=24` are in the request URL (the page size is the constant, never a caller's).
 *  2. 200 is `open`; 403 `follow_required` is `locked`; 404 and 400 (an older API) are `hidden`.
 *  3. A 403 whose word is anything else is NEVER `locked`: it is `unavailable`.
 *  4. A transport failure, a 5xx and a body that does not parse are `unavailable`, with a log line
 *     that carries a code and the error string only.
 *  5. A session refusal the bootstrap map knows is a redirect, performed outside the try/catch.
 *  6. The count maps 200, 403 `follow_required`, 404 and 400 (absent: an older API has no route) and a
 *     failure the same way, and never throws to the screen.
 */

const TARGET = '55555555-5555-4555-8555-555555555555';

function apiRefusal(status: number, code: string, details?: Record<string, unknown>): Response {
  return json({ error: { code, message: code, requestId: 'r', details } }, status);
}

function requestedUrl(): URL {
  const first = vi.mocked(apiFetch).mock.calls[0]?.[0];
  return new URL(String(first), 'http://api.test');
}

describe('getFeed - the author filter', () => {
  it('G1: authorId rides the query string beside the page size', async () => {
    vi.mocked(apiFetch).mockResolvedValue(json({ items: [], nextCursor: null }, 200));
    await getFeed({ authorId: TARGET, limit: 24 });
    const url = requestedUrl();
    expect(url.pathname).toBe('/v1/feed');
    expect(url.searchParams.get('authorId')).toBe(TARGET);
    expect(url.searchParams.get('limit')).toBe('24');
  });

  it('G2: no authorId, no authorId key in the query', async () => {
    vi.mocked(apiFetch).mockResolvedValue(json({ items: [], nextCursor: null }, 200));
    await getFeed();
    expect(requestedUrl().searchParams.has('authorId')).toBe(false);
  });
});

describe('loadProfileGrid - the four answers', () => {
  it('G3: a 200 is open with the parsed page, and asks for 24 of that author', async () => {
    vi.mocked(apiFetch).mockResolvedValue(json({ items: [], nextCursor: 'opaque' }, 200));
    await expect(loadProfileGrid(TARGET)).resolves.toEqual({
      status: 'open',
      page: { items: [], nextCursor: 'opaque' },
    });
    const url = requestedUrl();
    expect(url.searchParams.get('authorId')).toBe(TARGET);
    expect(url.searchParams.get('limit')).toBe('24');
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  it('G4: a 403 follow_required is locked', async () => {
    vi.mocked(apiFetch).mockResolvedValue(
      apiRefusal(403, 'FORBIDDEN', { access: 'follow_required' }),
    );
    await expect(loadProfileGrid(TARGET)).resolves.toEqual({ status: 'locked' });
  });

  it.each([
    ['another access word', { access: 'community_locked', communityId: COMMUNITY }],
    ['no details at all', undefined],
    ['an empty details object', {}],
  ])('G5: a 403 with %s is never locked: it is unavailable', async (_label, details) => {
    vi.mocked(apiFetch).mockResolvedValue(apiRefusal(403, 'FORBIDDEN', details));
    await expect(loadProfileGrid(TARGET)).resolves.toEqual({ status: 'unavailable' });
    expect(redirect).not.toHaveBeenCalled();
  });

  it('G6: a 500 carrying follow_required is unavailable, never locked', async () => {
    vi.mocked(apiFetch).mockResolvedValue(apiRefusal(500, 'X', { access: 'follow_required' }));
    await expect(loadProfileGrid(TARGET)).resolves.toEqual({ status: 'unavailable' });
  });

  it.each([404, 400])(
    'G7: a %i is hidden (no grid), 400 being an API older than the web',
    async (status) => {
      vi.mocked(apiFetch).mockResolvedValue(apiRefusal(status, 'NOT_FOUND'));
      await expect(loadProfileGrid(TARGET)).resolves.toEqual({ status: 'hidden' });
    },
  );

  it('G8: a bare 404 with no JSON body is hidden', async () => {
    vi.mocked(apiFetch).mockResolvedValue(new Response(null, { status: 404 }));
    await expect(loadProfileGrid(TARGET)).resolves.toEqual({ status: 'hidden' });
  });

  it('G9: a 500 is unavailable and logs a code and the status only', async () => {
    vi.mocked(apiFetch).mockResolvedValue(apiRefusal(500, 'INTERNAL'));
    await expect(loadProfileGrid(TARGET)).resolves.toEqual({ status: 'unavailable' });
    expect(console.error).toHaveBeenCalledWith('feed.grid.load_failed', {
      status: 500,
      code: 'INTERNAL',
    });
  });

  it('G10: a network failure is unavailable and logs the error string only', async () => {
    vi.mocked(apiFetch).mockRejectedValue(new Error('socket hang up'));
    await expect(loadProfileGrid(TARGET)).resolves.toEqual({ status: 'unavailable' });
    expect(console.error).toHaveBeenCalledWith('feed.grid.load_failed', {
      error: 'Error: socket hang up',
    });
  });

  it('G11: a 200 whose body is not a page is unavailable', async () => {
    vi.mocked(apiFetch).mockResolvedValue(json({ items: 'nope' }, 200));
    await expect(loadProfileGrid(TARGET)).resolves.toEqual({ status: 'unavailable' });
  });

  it('G12: a session refusal the bootstrap map knows is a redirect, outside the try/catch', async () => {
    vi.mocked(apiFetch).mockResolvedValue(apiRefusal(401, 'UNAUTHORIZED'));
    await expect(loadProfileGrid(TARGET)).rejects.toThrow(/^redirect:/);
    expect(redirect).toHaveBeenCalledTimes(1);
  });
});

/**
 * 12.8 (SRCH-17, SRCH-18; D-931, D-938, D-943): `q` rides the feed fetch only when a caller sets it, and
 * `loadSearchPage` turns the API's answers into four states.
 */
describe('getFeed - the search term', () => {
  it('Q1: q rides the query string beside the page size', async () => {
    vi.mocked(apiFetch).mockResolvedValue(json({ items: [], nextCursor: null }, 200));
    await getFeed({ q: 'café', limit: 10 });
    const url = requestedUrl();
    expect(url.pathname).toBe('/v1/feed');
    expect(url.searchParams.get('q')).toBe('café');
    expect(url.searchParams.get('limit')).toBe('10');
  });

  it.each([[undefined], ['']])(
    'Q2: q = %j adds no q key, the request is the old one',
    async (q) => {
      vi.mocked(apiFetch).mockResolvedValue(json({ items: [], nextCursor: null }, 200));
      await getFeed({ q, authorId: TARGET });
      expect(vi.mocked(apiFetch).mock.calls[0]?.[0]).toBe(
        `/v1/feed?limit=${FEED_PAGE_SIZE}&authorId=${TARGET}`,
      );
    },
  );
});

describe('loadSearchPage - the happy path', () => {
  it('Q3: a searchable term is ok with the parsed page and sends q', async () => {
    vi.mocked(apiFetch).mockResolvedValue(json({ items: [], nextCursor: 'opaque' }, 200));
    await expect(loadSearchPage('ioga')).resolves.toEqual({
      status: 'ok',
      page: { items: [], nextCursor: 'opaque' },
    });
    expect(requestedUrl().searchParams.get('q')).toBe('ioga');
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  it.each([[''], ['ab'], ['a\u0301b\u0301']])(
    'Q4: the term %j is a hint and the API is never called',
    async (term) => {
      await expect(loadSearchPage(term)).resolves.toEqual({ status: 'hint' });
      expect(apiFetch).not.toHaveBeenCalled();
    },
  );
});

describe('loadSearchPage - the four answers', () => {
  const TERM = 'Coração';

  it('R1: a 400 is a hint, an API older than the web being one of its causes', async () => {
    vi.mocked(apiFetch).mockResolvedValue(apiRefusal(400, 'VALIDATION_ERROR'));
    await expect(loadSearchPage(TERM)).resolves.toEqual({ status: 'hint' });
    expect(console.error).not.toHaveBeenCalled();
  });

  it('R2: a 404 MODULE_DISABLED is absent', async () => {
    vi.mocked(apiFetch).mockResolvedValue(apiRefusal(404, 'MODULE_DISABLED'));
    await expect(loadSearchPage(TERM)).resolves.toEqual({ status: 'absent' });
  });

  it('R3: a 500 is unavailable and logs the status and the code only', async () => {
    vi.mocked(apiFetch).mockResolvedValue(apiRefusal(500, 'INTERNAL'));
    await expect(loadSearchPage(TERM)).resolves.toEqual({ status: 'unavailable' });
    expect(console.error).toHaveBeenCalledWith('feed.search.load_failed', {
      status: 500,
      code: 'INTERNAL',
    });
  });

  it('R4: a rejected fetch is unavailable and logs the kind only', async () => {
    vi.mocked(apiFetch).mockRejectedValue(new Error('socket hang up'));
    await expect(loadSearchPage(TERM)).resolves.toEqual({ status: 'unavailable' });
    expect(console.error).toHaveBeenCalledWith('feed.search.load_failed', { kind: 'unexpected' });
  });

  it('R5: a 200 whose body is not a page is unavailable', async () => {
    vi.mocked(apiFetch).mockResolvedValue(json({ items: 'nope' }, 200));
    await expect(loadSearchPage(TERM)).resolves.toEqual({ status: 'unavailable' });
  });

  it.each([
    ['a 401', 401, 'UNAUTHORIZED', '/entrar'],
    ['a host mismatch', 403, 'TENANT_HOST_MISMATCH', '/participar'],
  ])('R6: %s is a redirect, outside the try/catch', async (_label, status, code, path) => {
    vi.mocked(apiFetch).mockResolvedValue(apiRefusal(status, code));
    await expect(loadSearchPage(TERM)).rejects.toThrow(`redirect:${path}`);
    expect(redirect).toHaveBeenCalledTimes(1);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('R7: no log line of a failure holds the term, its folded form or the URL', async () => {
    const marker = 'Coração Ímpar';
    const folded = 'coracao impar';
    vi.mocked(apiFetch).mockResolvedValueOnce(apiRefusal(500, 'INTERNAL'));
    await loadSearchPage(marker);
    vi.mocked(apiFetch).mockRejectedValueOnce(
      new Error(`fetch failed: /v1/feed?q=${encodeURIComponent(marker)}`),
    );
    await loadSearchPage(marker);
    vi.mocked(apiFetch).mockResolvedValueOnce(json({ items: 'nope' }, 200));
    await loadSearchPage(marker);

    const calls = vi.mocked(console.error).mock.calls;
    expect(calls).toHaveLength(3);
    for (const call of calls) {
      const written = JSON.stringify(call).toLowerCase();
      expect(written).not.toContain(marker.toLowerCase());
      expect(written).not.toContain(folded);
      expect(written).not.toContain(encodeURIComponent(marker).toLowerCase());
      expect(written).not.toContain('/v1/feed');
    }
  });
});

describe('getAuthorCount - the four answers', () => {
  it('C1: a 200 is ok with the count, read from the sibling route with the id encoded', async () => {
    vi.mocked(apiFetch).mockResolvedValue(json({ count: 42 }, 200));
    await expect(getAuthorCount(TARGET)).resolves.toEqual({ status: 'ok', count: 42 });
    expect(requestedUrl().pathname).toBe(`/v1/feed/authors/${TARGET}/count`);
  });

  it('C2: a count of zero is ok, never absent', async () => {
    vi.mocked(apiFetch).mockResolvedValue(json({ count: 0 }, 200));
    await expect(getAuthorCount(TARGET)).resolves.toEqual({ status: 'ok', count: 0 });
  });

  it('C3: a 403 follow_required is locked', async () => {
    vi.mocked(apiFetch).mockResolvedValue(
      apiRefusal(403, 'FORBIDDEN', { access: 'follow_required' }),
    );
    await expect(getAuthorCount(TARGET)).resolves.toEqual({ status: 'locked' });
  });

  it('C4: a 403 with another word is an error, never locked', async () => {
    vi.mocked(apiFetch).mockResolvedValue(apiRefusal(403, 'FORBIDDEN', { access: 'other' }));
    await expect(getAuthorCount(TARGET)).resolves.toEqual({ status: 'error' });
  });

  it.each([404, 400])(
    'C5: a %i is absent: an older API or a hidden target keeps two cells',
    async (status) => {
      vi.mocked(apiFetch).mockResolvedValue(apiRefusal(status, 'NOT_FOUND'));
      await expect(getAuthorCount(TARGET)).resolves.toEqual({ status: 'absent' });
      expect(redirect).not.toHaveBeenCalled();
    },
  );

  it('C6: a bare 404 with no JSON body is absent', async () => {
    vi.mocked(apiFetch).mockResolvedValue(new Response(null, { status: 404 }));
    await expect(getAuthorCount(TARGET)).resolves.toEqual({ status: 'absent' });
  });

  it('C7: a 500 is an error and a network failure is an error', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce(apiRefusal(500, 'INTERNAL'));
    await expect(getAuthorCount(TARGET)).resolves.toEqual({ status: 'error' });
    vi.mocked(apiFetch).mockRejectedValueOnce(new Error('offline'));
    await expect(getAuthorCount(TARGET)).resolves.toEqual({ status: 'error' });
  });

  it('C8: a 200 body that is not a { count } is an error', async () => {
    vi.mocked(apiFetch).mockResolvedValue(json({ count: -1 }, 200));
    await expect(getAuthorCount(TARGET)).resolves.toEqual({ status: 'error' });
    vi.mocked(apiFetch).mockResolvedValue(json({ count: 3, extra: true }, 200));
    await expect(getAuthorCount(TARGET)).resolves.toEqual({ status: 'error' });
  });

  it('C9: a session refusal the bootstrap map knows is a redirect', async () => {
    vi.mocked(apiFetch).mockResolvedValue(apiRefusal(401, 'UNAUTHORIZED'));
    await expect(getAuthorCount(TARGET)).rejects.toThrow(/^redirect:/);
  });
});

describe('pinPost and unpinPost - the write half of the pin routes (12.7, D-924)', () => {
  const ID = '11111111-1111-4111-8111-111111111111';

  function sent(): { url: string; method: string | undefined } {
    const call = vi.mocked(apiFetch).mock.calls[0];
    return { url: String(call?.[0]), method: (call?.[1] as RequestInit | undefined)?.method };
  }

  it('P1: pinPost sends PUT to the pin path and parses { pinned: true }', async () => {
    vi.mocked(apiFetch).mockResolvedValue(json({ pinned: true }, 200));
    await expect(pinPost(ID)).resolves.toEqual({ pinned: true });
    expect(sent()).toEqual({ url: `/v1/feed/posts/${ID}/pin`, method: 'PUT' });
  });

  it('P2: unpinPost sends DELETE to the pin path and parses { pinned: false }', async () => {
    vi.mocked(apiFetch).mockResolvedValue(json({ pinned: false }, 200));
    await expect(unpinPost(ID)).resolves.toEqual({ pinned: false });
    expect(sent()).toEqual({ url: `/v1/feed/posts/${ID}/pin`, method: 'DELETE' });
  });

  it('P3: the post id is encoded into the path', async () => {
    vi.mocked(apiFetch).mockResolvedValue(json({ pinned: true }, 200));
    await pinPost('a/b c');
    expect(sent().url).toBe('/v1/feed/posts/a%2Fb%20c/pin');
  });

  it('P4: a refusal is thrown as the ApiClientError with its status, code and details', async () => {
    vi.mocked(apiFetch).mockResolvedValue(
      apiRefusal(400, 'VALIDATION_FAILED', { pin: 'limit_reached', limit: 3 }),
    );
    const error = await pinPost(ID).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiClientError);
    expect(error).toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
      details: { pin: 'limit_reached', limit: 3 },
    });
  });

  it('P5: a bare 404 is thrown for both directions', async () => {
    vi.mocked(apiFetch).mockImplementation(async () => apiRefusal(404, 'NOT_FOUND'));
    await expect(pinPost(ID)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    await expect(unpinPost(ID)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('P6: a success body that is not the contract shape is refused, never trusted', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce(json({ pinned: 'yes' }, 200));
    await expect(pinPost(ID)).rejects.toThrow();
    vi.mocked(apiFetch).mockResolvedValueOnce(json({ pinned: true, extra: 1 }, 200));
    await expect(unpinPost(ID)).rejects.toThrow();
  });
});
