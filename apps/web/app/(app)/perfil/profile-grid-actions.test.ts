import { FEED_GRID_PAGE_SIZE } from '@rede-social/module-feed/contracts';
import { redirect } from 'next/navigation';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '@/lib/api';
import { loadMoreProfileGridAction } from './profile-grid-actions';

/**
 * 12.6 (GRID-21, GRID-27, D-909, T-12.6-35): the paging action of the publications grid. It takes a
 * membership id and an opaque cursor and nothing else. The claims: both are re-validated before any
 * request, the page size is the constant 24 and never a caller's, the cursor is forwarded verbatim, a
 * session refusal is a navigation outside the try/catch, and every other failure (a later page that
 * turns 403 or 404 included) is the one `generic` answer with a log line that carries no caption.
 *
 * `apiFetch` is mocked, so the request URL is observed on the wire: the real `getFeed` runs.
 */

vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((path: string) => {
    throw new Error(`redirect:${path}`);
  }),
}));

const TARGET = '55555555-5555-4555-8555-555555555555';
const POST_ID = '11111111-1111-4111-8111-111111111111';

const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function refusal(status: number, code: string, details?: Record<string, unknown>): Response {
  return json({ error: { code, message: code, requestId: 'r', details } }, status);
}

const POST = {
  id: POST_ID,
  createdAt: '2026-11-27T12:00:00.000Z',
  editedAt: null,
  caption: 'a legenda secreta',
  author: { membershipId: TARGET, displayName: 'Helena Küster', avatarAssetId: null },
  likeCount: 0,
  commentCount: 0,
  viewerLiked: false,
  communityId: null,
  community: null,
  canManage: false,
  mediaKind: 'none',
  media: [],
  linkPreview: null,
};

function requestedUrl(call = 0): URL {
  return new URL(String(vi.mocked(apiFetch).mock.calls[call]?.[0]), 'http://api.test');
}

beforeEach(() => {
  vi.mocked(apiFetch).mockReset();
  vi.mocked(redirect).mockClear();
  logged.mockClear();
});

describe('loadMoreProfileGridAction', () => {
  it('A1: reads the next page of THAT author with the constant page size and the cursor verbatim', async () => {
    vi.mocked(apiFetch).mockResolvedValue(json({ items: [POST], nextCursor: 'next-opaque' }));
    await expect(loadMoreProfileGridAction(TARGET, 'opaque-cursor')).resolves.toEqual({
      ok: true,
      items: [POST],
      nextCursor: 'next-opaque',
    });
    expect(apiFetch).toHaveBeenCalledTimes(1);
    const url = requestedUrl();
    expect(url.pathname).toBe('/v1/feed');
    expect(url.searchParams.get('authorId')).toBe(TARGET);
    expect(url.searchParams.get('cursor')).toBe('opaque-cursor');
    expect(url.searchParams.get('limit')).toBe(String(FEED_GRID_PAGE_SIZE));
    expect(FEED_GRID_PAGE_SIZE).toBe(24);
  });

  it('A2: the last page keeps a null cursor', async () => {
    vi.mocked(apiFetch).mockResolvedValue(json({ items: [], nextCursor: null }));
    await expect(loadMoreProfileGridAction(TARGET, 'c')).resolves.toEqual({
      ok: true,
      items: [],
      nextCursor: null,
    });
  });

  it.each([
    ['a non-uuid id', 'not-a-uuid', 'cursor'],
    ['a path-traversal id', '../../admin', 'cursor'],
    ['an empty id', '', 'cursor'],
    ['an id with braces', `{${TARGET}}`, 'cursor'],
    ['a cursor past the cap', TARGET, 'x'.repeat(513)],
    ['a megabyte cursor', TARGET, 'x'.repeat(1_000_000)],
    ['an empty cursor (it would be page 1 again)', TARGET, ''],
  ])('A3: %s is refused before any request', async (_label, id, cursor) => {
    await expect(loadMoreProfileGridAction(id, cursor)).resolves.toEqual({
      ok: false,
      code: 'generic',
    });
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('A4: a missing or non-string cursor from a forged POST is refused before any request', async () => {
    const forged = loadMoreProfileGridAction as unknown as (
      a: unknown,
      b: unknown,
    ) => Promise<unknown>;
    for (const cursor of [undefined, null, 7, { a: 1 }]) {
      await expect(forged(TARGET, cursor)).resolves.toEqual({ ok: false, code: 'generic' });
    }
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('A5: the action takes exactly two arguments: no limit, role, audience or filter', () => {
    expect(loadMoreProfileGridAction.length).toBe(2);
  });

  it('A6: a third argument a forged caller adds changes nothing on the wire', async () => {
    vi.mocked(apiFetch).mockResolvedValue(json({ items: [], nextCursor: null }));
    const forged = loadMoreProfileGridAction as unknown as (...args: unknown[]) => Promise<unknown>;
    await forged(TARGET, 'c', { limit: 500, scope: 'explorar', audience: 'tenant' });
    const url = requestedUrl();
    expect(url.searchParams.get('limit')).toBe('24');
    expect(url.searchParams.has('scope')).toBe(false);
    expect(url.searchParams.has('audience')).toBe(false);
  });

  it('A7: a session refusal is a navigation, outside the try/catch', async () => {
    vi.mocked(apiFetch).mockResolvedValue(refusal(401, 'UNAUTHENTICATED'));
    await expect(loadMoreProfileGridAction(TARGET, 'c')).rejects.toThrow(/^redirect:\//);
    expect(redirect).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['403 follow_required', refusal(403, 'FORBIDDEN', { access: 'follow_required' })],
    ['404', refusal(404, 'NOT_FOUND')],
    ['400', refusal(400, 'VALIDATION_FAILED')],
    ['500', refusal(500, 'INTERNAL')],
  ])('A8: a later page that turns %s is the generic failure, never a redirect', async (_l, res) => {
    vi.mocked(apiFetch).mockResolvedValue(res);
    await expect(loadMoreProfileGridAction(TARGET, 'c')).resolves.toEqual({
      ok: false,
      code: 'generic',
    });
    expect(redirect).not.toHaveBeenCalled();
  });

  it('A9: a thrown network error is generic, and the log line carries no caption or name', async () => {
    vi.mocked(apiFetch).mockRejectedValue(new Error('socket hang up'));
    await expect(loadMoreProfileGridAction(TARGET, 'c')).resolves.toEqual({
      ok: false,
      code: 'generic',
    });
    expect(logged).toHaveBeenCalledWith('feed.grid.load_more_failed', {
      error: 'Error: socket hang up',
    });
  });

  it('A10: a page that does not parse is generic and its content is never logged', async () => {
    vi.mocked(apiFetch).mockResolvedValue(
      json({ items: [{ ...POST, extra: 'x' }], nextCursor: null }),
    );
    await expect(loadMoreProfileGridAction(TARGET, 'c')).resolves.toEqual({
      ok: false,
      code: 'generic',
    });
    const lines = JSON.stringify(logged.mock.calls);
    expect(lines).not.toContain('a legenda secreta');
    expect(lines).not.toContain('Helena');
  });
});
