import type { FeedPost, PostMediaItem } from '@rede-social/module-feed/contracts';
import type { AttachmentDescriptor } from '@rede-social/module-feed/ui';
import { describe, expect, it } from 'vitest';
import {
  COMMUNITY_TABS,
  communityDocumentRows,
  communityTabQuery,
  inCommunityTab,
  parseCommunityTab,
  scansCommunityTab,
  searchWithCommunityTab,
} from './community-tabs';

/**
 * 2026-12-01: the community page's five tabs (Feed, Grade, Vídeos, Documentos, Posts estáticos),
 * the pure half. What a `?aba=` names, how the address changes, which tab the API filters and which
 * the web scans, and which posts each tab keeps.
 */

const POST_ID = '11111111-1111-4111-8111-111111111111';
const IMAGE = '33333333-3333-4333-8333-333333333333';
const IMAGE_B = '44444444-4444-4444-8444-444444444444';
const FILE_A = '55555555-5555-4555-8555-555555555555';
const FILE_B = '66666666-6666-4666-8666-666666666666';
const VIDEO = '77777777-7777-4777-8777-777777777777';

function media(
  over: Partial<PostMediaItem> & Pick<PostMediaItem, 'assetId' | 'kind'>,
): PostMediaItem {
  return {
    position: 0,
    status: 'ready',
    width: 1080,
    height: 1080,
    mime:
      over.kind === 'video' ? 'video/mp4' : over.kind === 'file' ? 'application/pdf' : 'image/jpeg',
    bytes: 1000,
    filename: null,
    variantWidths: [],
    ...over,
  };
}

function post(over: Partial<FeedPost> = {}): FeedPost {
  return {
    id: POST_ID,
    createdAt: '2026-11-27T12:00:00.000Z',
    editedAt: null,
    caption: '',
    author: {
      membershipId: '22222222-2222-4222-8222-222222222222',
      displayName: 'Helena Küster',
      avatarAssetId: null,
    },
    likeCount: 0,
    commentCount: 0,
    viewerLiked: false,
    communityId: null,
    community: null,
    canManage: false,
    mediaKind: 'none',
    media: [],
    linkPreview: null,
    ...over,
  };
}

const text = post({ caption: 'Encontro de sábado confirmado.' });
const photo = post({ mediaKind: 'gallery', media: [media({ assetId: IMAGE, kind: 'image' })] });
const carousel = post({
  mediaKind: 'gallery',
  media: [
    media({ assetId: IMAGE, kind: 'image' }),
    media({ assetId: IMAGE_B, kind: 'image', position: 1 }),
  ],
});
const video = post({ mediaKind: 'video', media: [media({ assetId: VIDEO, kind: 'video' })] });
const pdf = post({
  caption: 'Calendário do semestre',
  media: [media({ assetId: FILE_A, kind: 'file', filename: 'calendario.pdf' })],
});
const photoWithPdf = post({
  mediaKind: 'gallery',
  media: [
    media({ assetId: IMAGE, kind: 'image' }),
    media({ assetId: FILE_A, kind: 'file', position: 1 }),
  ],
});

describe('parseCommunityTab', () => {
  it('names each of the five tabs, the feed first', () => {
    expect(COMMUNITY_TABS).toEqual(['feed', 'grade', 'videos', 'documentos', 'estaticos']);
    for (const tab of COMMUNITY_TABS) expect(parseCommunityTab(tab)).toBe(tab);
  });

  it('falls back to the feed for an absent, unknown or empty value, and reads the first of a repeat', () => {
    expect(parseCommunityTab(undefined)).toBe('feed');
    expect(parseCommunityTab('')).toBe('feed');
    expect(parseCommunityTab('reels')).toBe('feed');
    expect(parseCommunityTab('VIDEOS')).toBe('feed');
    expect(parseCommunityTab(['videos', 'grade'])).toBe('videos');
  });
});

describe('searchWithCommunityTab', () => {
  it('sets ?aba= for a tab and drops it for the feed', () => {
    expect(searchWithCommunityTab('', 'videos')).toBe('?aba=videos');
    expect(searchWithCommunityTab('?aba=videos', 'grade')).toBe('?aba=grade');
    expect(searchWithCommunityTab('?aba=videos', 'feed')).toBe('');
  });

  it('keeps every other key of the address', () => {
    expect(searchWithCommunityTab('?exclusivo=1', 'documentos')).toBe(
      '?exclusivo=1&aba=documentos',
    );
    expect(searchWithCommunityTab('?exclusivo=1&aba=grade', 'feed')).toBe('?exclusivo=1');
  });
});

describe('which tab the API filters and which the web scans', () => {
  it('asks the API for videos only (media=video combines with communityId)', () => {
    expect(communityTabQuery('videos')).toEqual({ media: 'video' });
    expect(communityTabQuery('grade')).toEqual({});
    expect(communityTabQuery('documentos')).toEqual({});
    expect(communityTabQuery('estaticos')).toEqual({});
  });

  it('scans the pages for documents and static posts only', () => {
    expect(scansCommunityTab('documentos')).toBe(true);
    expect(scansCommunityTab('estaticos')).toBe(true);
    expect(scansCommunityTab('grade')).toBe(false);
    expect(scansCommunityTab('videos')).toBe(false);
  });
});

describe('inCommunityTab', () => {
  const all = { text, photo, carousel, video, pdf, photoWithPdf };
  const kept = (tab: (typeof COMMUNITY_TABS)[number]) =>
    Object.entries(all)
      .filter(([, value]) => inCommunityTab(value, tab))
      .map(([name]) => name);

  it('feed and grid keep every post', () => {
    expect(kept('feed')).toEqual(Object.keys(all));
    expect(kept('grade')).toEqual(Object.keys(all));
  });

  it('videos keep the video posts', () => {
    expect(kept('videos')).toEqual(['video']);
  });

  it('documents keep every post with a file, a gallery with a PDF included', () => {
    expect(kept('documentos')).toEqual(['pdf', 'photoWithPdf']);
  });

  it('static posts are photos and carousels: no text-only post, no video, no file-only post', () => {
    expect(kept('estaticos')).toEqual(['photo', 'carousel', 'photoWithPdf']);
  });

  it('a locked sample and a post removed by moderation are never a tile or a row', () => {
    const sample = { ...photo, access: 'sample' as const };
    const removed = { ...pdf, removal: 'moderation' as const };
    for (const tab of ['grade', 'videos', 'documentos', 'estaticos'] as const) {
      expect(inCommunityTab(sample, tab)).toBe(false);
      expect(inCommunityTab(removed, tab)).toBe(false);
    }
    // The feed tab keeps drawing them the way it always has.
    expect(inCommunityTab(sample, 'feed')).toBe(true);
    expect(inCommunityTab(removed, 'feed')).toBe(true);
  });
});

describe('communityDocumentRows', () => {
  const describe_ = (item: PostMediaItem): AttachmentDescriptor => ({
    assetId: item.assetId,
    filename: item.filename ?? '',
    typeLabel: 'PDF',
    sizeLabel: '1 KB',
    downloadLabel: `Baixar ${item.filename ?? ''}`,
  });

  it('is one row per file, in the post order, linking to the post', () => {
    const two = post({
      media: [
        media({ assetId: FILE_B, kind: 'file', filename: 'b.pdf', position: 1 }),
        media({ assetId: FILE_A, kind: 'file', filename: 'a.pdf', position: 0 }),
        media({ assetId: IMAGE, kind: 'image', position: 2 }),
      ],
    });
    const rows = communityDocumentRows(two, describe_);
    expect(rows.map((row) => row.attachment.filename)).toEqual(['a.pdf', 'b.pdf']);
    expect(rows.map((row) => row.key)).toEqual([`${POST_ID}:${FILE_A}`, `${POST_ID}:${FILE_B}`]);
    expect(rows[0]).toMatchObject({
      href: `/post/${POST_ID}`,
      authorName: 'Helena Küster',
      createdAt: '2026-11-27T12:00:00.000Z',
    });
  });

  it('is nothing for a post without a file', () => {
    expect(communityDocumentRows(photo, describe_)).toEqual([]);
  });
});
