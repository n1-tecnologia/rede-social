import type { FeedPost, PostMediaItem } from '@rede-social/module-feed/contracts';
import type { AttachmentDescriptor } from '@rede-social/module-feed/ui';

/**
 * 2026-12-01 (the product owner: "coloca abaixo dos destaques ... pra ficar cinco ali ... exatamente
 * como no perfil do instagram"): the community page's five tabs, under the highlights, like the tab
 * row of an Instagram profile. Pure: no React, no request, no clock.
 *
 * - `feed` (the house): the community's posts as the feed draws them, the page before this change.
 * - `grade`: every post as a square tile, the profile grid's tile (12.6).
 * - `videos`: the video posts. The API filters them itself (`media=video` combines with
 *   `communityId`), so a page of this tab is a page of videos.
 * - `documentos`: the posts with an attached file, one download row per file.
 * - `estaticos`: the photo and carousel posts.
 *
 * The API has no filter for files or photos. The last two tabs therefore read the community's own
 * pages and keep the posts that match (`inCommunityTab`), a bounded number of pages per request
 * (`COMMUNITY_TAB_SCAN_PAGES`). Nothing here decides what a member may read: every page is the API's
 * answer for this viewer, exactly what the feed tab shows.
 */
export const COMMUNITY_TABS = ['feed', 'grade', 'videos', 'documentos', 'estaticos'] as const;
export type CommunityTab = (typeof COMMUNITY_TABS)[number];

/** The tabs that load on demand (the feed is the page's own first read). */
export const COMMUNITY_LAZY_TABS = ['grade', 'videos', 'documentos', 'estaticos'] as const;
export type CommunityLazyTab = (typeof COMMUNITY_LAZY_TABS)[number];

/** The query key: `/comunidades/{id}?aba=videos`. The feed is the bare address. */
export const COMMUNITY_TAB_PARAM = 'aba';

/** How many matching posts a scanning tab looks for before it answers. */
export const COMMUNITY_TAB_SCAN_TARGET = 12;

/** The most community pages one request of a scanning tab reads (25 posts each). */
export const COMMUNITY_TAB_SCAN_PAGES = 6;

/** The tab a `?aba=` value names; anything else (absent, repeated, unknown) is the feed. */
export function parseCommunityTab(value: string | string[] | undefined): CommunityTab {
  const raw = Array.isArray(value) ? value[0] : value;
  return (COMMUNITY_TABS as readonly string[]).includes(raw ?? '') ? (raw as CommunityTab) : 'feed';
}

/**
 * The query string after choosing a tab, every other key kept (`?exclusivo=` stays). The feed drops
 * the key, so its address is the page's own.
 */
export function searchWithCommunityTab(search: string, tab: CommunityTab): string {
  const params = new URLSearchParams(search);
  if (tab === 'feed') params.delete(COMMUNITY_TAB_PARAM);
  else params.set(COMMUNITY_TAB_PARAM, tab);
  const next = params.toString();
  return next === '' ? '' : `?${next}`;
}

/** The API's own filter for a tab, when it has one. */
export function communityTabQuery(tab: CommunityLazyTab): { media?: 'video' } {
  return tab === 'videos' ? { media: 'video' } : {};
}

/** Whether a tab keeps only some posts of the pages it reads (no API filter for it). */
export function scansCommunityTab(tab: CommunityLazyTab): boolean {
  return tab === 'documentos' || tab === 'estaticos';
}

/**
 * Whether a post belongs to a tab. A locked community's sample (D-354) and a post removed by
 * moderation never become a tile or a row, as on the profile grid; the feed tab keeps drawing them
 * the way it always has.
 */
export function inCommunityTab(post: FeedPost, tab: CommunityTab): boolean {
  if (tab === 'feed') return true;
  if (post.access === 'sample' || post.removal !== undefined) return false;
  switch (tab) {
    case 'grade':
      return true;
    case 'videos':
      return post.mediaKind === 'video';
    case 'documentos':
      return post.media.some((item) => item.kind === 'file');
    case 'estaticos':
      return post.mediaKind === 'gallery' && post.media.some((item) => item.kind === 'image');
  }
}

/** One file of the "Documentos" tab: the download row and the line under it. */
export type CommunityDocumentRow = {
  /** `{postId}:{assetId}`: a post with two files is two rows. */
  key: string;
  /** The post page, where the file sits with its caption, likes and comments. */
  href: string;
  authorName: string;
  /** The post's ISO timestamp; the client formats it in the tenant's zone. */
  createdAt: string;
  attachment: AttachmentDescriptor;
};

/** A post's files as rows, in the post's own order. */
export function communityDocumentRows(
  post: FeedPost,
  describe: (item: PostMediaItem) => AttachmentDescriptor,
): CommunityDocumentRow[] {
  return [...post.media]
    .filter((item) => item.kind === 'file')
    .sort((a, b) => a.position - b.position)
    .map((item) => ({
      key: `${post.id}:${item.assetId}`,
      href: `/post/${encodeURIComponent(post.id)}`,
      authorName: post.author.displayName,
      createdAt: post.createdAt,
      attachment: describe(item),
    }));
}
