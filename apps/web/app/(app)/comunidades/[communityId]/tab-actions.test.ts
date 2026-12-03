import type { FeedPage, FeedPost, PostMediaItem } from '@rede-social/module-feed/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 2026-12-01: `loadCommunityTabPageAction`, the read behind the community tabs. It asks the feed
 * endpoint for THIS community (videos with the API's own filter), scans a bounded number of pages for
 * the two tabs the API cannot filter, and never widens or writes anything.
 */

// The API client reads the server env at import; the read itself is `getFeed`, faked below.
vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }));
const getFeed = vi.fn();
vi.mock('@/lib/feed', () => ({ getFeed: (...args: unknown[]) => getFeed(...args) }));
const redirect = vi.fn((path: string) => {
  throw new Error(`NEXT_REDIRECT ${path}`);
});
vi.mock('next/navigation', () => ({ redirect: (path: string) => redirect(path) }));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string, values?: Record<string, string>) =>
    values ? `${key} ${JSON.stringify(values)}` : key,
}));

const { loadCommunityTabPageAction } = await import('./tab-actions');
const { ApiClientError } = await import('@/lib/bootstrap');

const COMMUNITY = '99999999-9999-4999-8999-999999999999';
let serial = 0;

function media(kind: PostMediaItem['kind']): PostMediaItem {
  serial += 1;
  return {
    assetId: `00000000-0000-4000-8000-${String(serial).padStart(12, '0')}`,
    kind,
    position: 0,
    status: 'ready',
    width: 1080,
    height: 1080,
    mime: kind === 'file' ? 'application/pdf' : kind === 'video' ? 'video/mp4' : 'image/jpeg',
    bytes: 2048,
    filename: kind === 'file' ? 'arquivo.pdf' : null,
    variantWidths: kind === 'image' ? [320, 640] : [],
  };
}

function post(kind: 'text' | 'photo' | 'video' | 'file'): FeedPost {
  serial += 1;
  return {
    id: `10000000-0000-4000-8000-${String(serial).padStart(12, '0')}`,
    createdAt: '2026-11-27T12:00:00.000Z',
    editedAt: null,
    caption: kind === 'text' ? 'Só texto' : '',
    author: {
      membershipId: '22222222-2222-4222-8222-222222222222',
      displayName: 'Ana',
      avatarAssetId: null,
    },
    likeCount: 0,
    commentCount: 0,
    viewerLiked: false,
    communityId: COMMUNITY,
    community: null,
    canManage: false,
    mediaKind: kind === 'photo' ? 'gallery' : kind === 'video' ? 'video' : 'none',
    media: kind === 'text' ? [] : [media(kind === 'photo' ? 'image' : kind)],
    linkPreview: null,
  };
}

const page = (items: FeedPost[], nextCursor: string | null): FeedPage =>
  ({ items, nextCursor }) as FeedPage;

beforeEach(() => {
  getFeed.mockReset();
  redirect.mockClear();
});

describe('loadCommunityTabPageAction', () => {
  it('videos: ONE page with the API filter, the grid page size and the community', async () => {
    getFeed.mockResolvedValueOnce(page([post('video'), post('video')], 'next-1'));
    const result = await loadCommunityTabPageAction(COMMUNITY, 'videos', null);
    expect(getFeed).toHaveBeenCalledTimes(1);
    expect(getFeed).toHaveBeenCalledWith({
      communityId: COMMUNITY,
      media: 'video',
      cursor: undefined,
      limit: 24,
    });
    expect(result).toMatchObject({ ok: true, nextCursor: 'next-1', found: 2 });
    if (result.ok) expect(result.tiles.map((tile) => tile.kind)).toEqual(['video', 'video']);
  });

  it('grid: one page of every kind, continuing from the cursor it was given', async () => {
    getFeed.mockResolvedValueOnce(page([post('text'), post('photo'), post('file')], null));
    const result = await loadCommunityTabPageAction(COMMUNITY, 'grade', 'cursor-7');
    expect(getFeed).toHaveBeenCalledWith({
      communityId: COMMUNITY,
      media: undefined,
      cursor: 'cursor-7',
      limit: 24,
    });
    expect(result).toMatchObject({ ok: true, nextCursor: null, found: 3 });
    if (result.ok) expect(result.tiles).toHaveLength(3);
  });

  it('documents: scans pages of 25 until it finds enough or the community ends, one row per file', async () => {
    getFeed
      .mockResolvedValueOnce(page([post('text'), post('file'), post('photo')], 'c1'))
      .mockResolvedValueOnce(page([post('file')], null));
    const result = await loadCommunityTabPageAction(COMMUNITY, 'documentos', null);
    expect(getFeed).toHaveBeenCalledTimes(2);
    expect(getFeed.mock.calls[0]?.[0]).toMatchObject({ limit: 25, cursor: undefined });
    expect(getFeed.mock.calls[1]?.[0]).toMatchObject({ limit: 25, cursor: 'c1' });
    expect(result).toMatchObject({ ok: true, nextCursor: null, found: 2, tiles: [] });
    if (result.ok) {
      expect(result.documents).toHaveLength(2);
      expect(result.documents[0]?.attachment).toMatchObject({
        filename: 'arquivo.pdf',
        sizeLabel: '2 KB',
      });
    }
  });

  it('static posts: stops after 6 pages even with nothing found, and hands back the cursor', async () => {
    getFeed.mockImplementation(async () => page([post('text'), post('video')], 'more'));
    const result = await loadCommunityTabPageAction(COMMUNITY, 'estaticos', null);
    expect(getFeed).toHaveBeenCalledTimes(6);
    expect(result).toMatchObject({ ok: true, found: 0, nextCursor: 'more', tiles: [] });
  });

  it('static posts: stops as soon as 12 are found', async () => {
    getFeed.mockImplementation(async () =>
      page(
        Array.from({ length: 25 }, () => post('photo')),
        'more',
      ),
    );
    const result = await loadCommunityTabPageAction(COMMUNITY, 'estaticos', null);
    expect(getFeed).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ ok: true, found: 25 });
  });

  it('refuses a bad community id, the feed tab or an unknown tab without asking the API', async () => {
    expect(await loadCommunityTabPageAction('not-a-uuid', 'grade', null)).toEqual({ ok: false });
    expect(await loadCommunityTabPageAction(COMMUNITY, 'feed' as never, null)).toEqual({
      ok: false,
    });
    expect(await loadCommunityTabPageAction(COMMUNITY, 'reels' as never, null)).toEqual({
      ok: false,
    });
    expect(getFeed).not.toHaveBeenCalled();
  });

  it('a failed read is a plain refusal; a session refusal navigates', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    getFeed.mockRejectedValueOnce(new Error('boom'));
    expect(await loadCommunityTabPageAction(COMMUNITY, 'videos', null)).toEqual({ ok: false });
    getFeed.mockRejectedValueOnce(new ApiClientError(401, 'UNAUTHENTICATED'));
    await expect(loadCommunityTabPageAction(COMMUNITY, 'videos', null)).rejects.toThrow(
      'NEXT_REDIRECT',
    );
    expect(redirect).toHaveBeenCalledTimes(1);
    quiet.mockRestore();
  });
});
