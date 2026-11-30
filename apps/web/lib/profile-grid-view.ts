import type { TenantRole } from '@rede-social/contracts';
import { mediaPosterUrl } from '@rede-social/contracts/media';
import { KERNEL_PERMISSIONS } from '@rede-social/contracts/moderation';
import type { FeedPost, PostMediaItem } from '@rede-social/module-feed/contracts';
import { SOCIAL_PERMISSIONS } from '@rede-social/module-social/contracts';

/**
 * 12.6 (D-897, D-900, D-905..D-907, GRID-19..GRID-21): the pure half of the profile's publications
 * grid. No React, no catalog import, no clock, no request: a screen passes the bootstrap's role,
 * permissions and modules (and, for a tile, a post and a translator) and renders what comes back.
 *
 * The web never decides what a viewer may SEE: the API answers open, locked, hidden or unavailable
 * and `loadProfileGrid` maps those. Everything here is either "should this screen ASK at all"
 * (`profileGridAsk`) or "how does this post draw" (the tile functions).
 *
 * 12.7 (D-919, D-925): the ORDER of the posts is the API's (pinned first, then the rest newest first).
 * Nothing in this file sorts, reorders or counts pins: a tile says "fixada" only when its payload says
 * `pinned`, and a payload with no such key (an API older than the web) draws exactly what Phase 12.6 drew.
 */

/** Whose profile the screen draws: the caller's own (`/perfil`) or another member's. */
export type ProfileGridTarget = 'own' | 'member';

/** What a screen knows about the viewer, straight from the bootstrap. */
export type ProfileGridAskInput = {
  target: ProfileGridTarget;
  role: TenantRole;
  permissions: readonly string[];
  modules: readonly { key: string }[];
};

/**
 * Whether the screen asks the API for the grid AT ALL (D-900): when this is false there is no
 * request, no skeleton, no empty state and no section. It decides only whether to ASK; what the
 * viewer may then see is the API's answer.
 *
 * - **Own profile**: the `feed` module is on AND (the role is staff, `admin_tenant` or
 *   `support_tenant`, OR the `social` module is on and `social.participate` is held). So a member with
 *   `social` off gets nothing, while the admin's own grid keeps asking with `social` off (D-897: every
 *   role on its own profile; a support user's grid only shows when it has posts, which the section
 *   decides, not this gate).
 * - **Another member's profile**: `feed` AND `social` are both on AND the viewer holds
 *   `social.participate` OR `moderation.manage`. A staff viewer holding neither (a support user) never
 *   asks.
 *
 * UI-D-900 once said "a staff viewer without `social.participate` sees today's profile"; that sentence
 * conflicts with D-901 for `admin_tenant`, because `social.participate` is composed for the role
 * `member` only and a moderator holds `moderation.manage` instead. The planner's decision adopts D-901
 * and A-UI-17 as written here: either permission, plus the `social` module key. The API handler
 * already accepts either permission.
 */
export function profileGridAsk(input: ProfileGridAskInput): boolean {
  const on = new Set(input.modules.map((module) => module.key));
  if (!on.has('feed')) return false;

  const participates = input.permissions.includes(SOCIAL_PERMISSIONS.participate);
  if (input.target === 'own') {
    if (input.role === 'admin_tenant' || input.role === 'support_tenant') return true;
    return on.has('social') && participates;
  }

  const moderates = input.permissions.includes(KERNEL_PERMISSIONS.moderationManage);
  return on.has('social') && (participates || moderates);
}

/* ── The tile (D-905, D-906, D-907): pure functions over a `FeedPost` ────────────────────────────── */

/**
 * The translator of the `profile` namespace. Structural on purpose: the first page is mapped on the
 * server (`getTranslations`) and the pages the sentinel appends are mapped in the client component
 * (`useTranslations`), and both translators satisfy this one shape.
 */
export type TileTranslator = (key: string, values?: Record<string, string>) => string;

/**
 * The longest excerpt a tile's accessible name carries (A-UI-18), in GRAPHEMES. It is also what a text
 * tile can show (the visible clamp is about four lines on a phone, five on a desktop), so the visible
 * caption is always contained in the name (WCAG 2.5.3, label in name).
 */
export const TILE_EXCERPT_MAX = 120;

/**
 * The eight things a post can be on the grid. `link` is named for the accessible name only: it ALWAYS
 * draws as the text tile today, because `feed_link_previews.image_asset_id` stays null and the web
 * passes no image widths, so the UI-SPEC branch "preview image as a tile" (A-UI-5) is not built.
 * `processing` and `failed` are the AUTHOR-ONLY video tiles (D-907): the API sends a video that is not
 * ready to its author alone, so nobody else's list ever carries one and the web never hides anything.
 */
export type TileKindName =
  | 'photo'
  | 'carousel'
  | 'video'
  | 'processing'
  | 'failed'
  | 'text'
  | 'link'
  | 'file';

/** The seven kinds a tile DRAWS: `link` is folded into `text`. */
export type TileRenderKind = Exclude<TileKindName, 'link'>;

/**
 * What a tile needs, and nothing else. Every image is an ASSET ID or a path the host derives
 * (`mediaPosterUrl`): no URL, token or thumbnail address is ever in this object (GRID-19).
 */
export type ProfileGridTileView = {
  id: string;
  /** The post page, `/post/{id}`: the only link the tile carries. */
  href: string;
  /** The tile link's accessible name, built here and never by markup (UI-D-905). */
  name: string;
  kind: TileRenderKind;
  /** The first photo of a `photo` or `carousel` tile; null for every other kind. */
  photo: { assetId: string; variantWidths: number[] } | null;
  /** The stable same-origin path of a READY video's poster frame; null for every other kind. */
  posterSrc: string | null;
  /** The caption excerpt a `text`, `link` or `file` tile draws; empty for every other kind. */
  excerpt: string;
  /**
   * 12.7 (D-919): present, and `true`, ONLY for a tile whose payload says `pinned`. The key is absent (never
   * `false`) for every other tile, so an unpinned tile's view is what Phase 12.6 produced.
   */
  pinned?: true;
};

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * The caption as a one-line excerpt for a tile's name and a text tile (EP-052, EP-053, UIC-28): every
 * run of whitespace and newlines collapses to one space and the ends are trimmed. Past
 * `TILE_EXCERPT_MAX` graphemes it cuts at that point and walks back to the last whitespace so no word
 * is split (a caption with no whitespace in range keeps the 120 graphemes), and it adds NO ellipsis,
 * because a reader says the words and not "ponto ponto ponto".
 *
 * The cut is on a GRAPHEME boundary, never on a UTF-16 unit: an emoji ZWJ family, a flag, and a base
 * letter with its combining accent (NFD) are one cluster and are kept whole or dropped whole. The NFC
 * and the NFD form of one caption therefore have the same grapheme length.
 */
export function tileExcerpt(caption: string): string {
  const flat = caption.replace(/\s+/g, ' ').trim();
  if (flat === '') return '';

  const clusters = Array.from(GRAPHEMES.segment(flat), (part) => part.segment);
  if (clusters.length <= TILE_EXCERPT_MAX) return flat;

  const head = clusters.slice(0, TILE_EXCERPT_MAX);
  // The cluster right after the cut is a space: the cut already sits on a word boundary.
  if (clusters[TILE_EXCERPT_MAX] === ' ') return head.join('').trimEnd();
  const lastSpace = head.lastIndexOf(' ');
  if (lastSpace <= 0) return head.join('');
  return head.slice(0, lastSpace).join('').trimEnd();
}

function firstImage(post: FeedPost): PostMediaItem | undefined {
  return post.media.find((item) => item.kind === 'image');
}

function videoItem(post: FeedPost): PostMediaItem | undefined {
  return post.media.find((item) => item.kind === 'video');
}

/**
 * What a post is on the grid (D-905, D-906, D-907), derived from fields the API already sends:
 *
 * - a `gallery` with two or more photos is a `carousel`, with one a `photo`;
 * - a `video` resolves its state from the video's own `status`: `ready` is `video`, `pending` and
 *   `processing` are `processing`, and `failed`, `rejected`, `deleted` or NO video row at all (the
 *   asset was removed) are `failed`, never a throw;
 * - with no gallery and no video, a post with a file attachment and no caption is a `file`, a caption
 *   with a resolved link preview is a `link`, and everything else (including a post with nothing at
 *   all, which cannot exist but is defended) is `text`.
 */
export function tileKind(post: FeedPost): TileKindName {
  if (post.mediaKind === 'video') {
    const video = videoItem(post);
    if (!video) return 'failed';
    if (video.status === 'ready') return 'video';
    if (video.status === 'pending' || video.status === 'processing') return 'processing';
    return 'failed';
  }

  if (post.mediaKind === 'gallery') {
    const images = post.media.filter((item) => item.kind === 'image');
    if (images.length >= 2) return 'carousel';
    if (images.length === 1) return 'photo';
  }

  const hasCaption = post.caption.trim() !== '';
  if (!hasCaption && post.media.some((item) => item.kind === 'file')) return 'file';
  if (hasCaption && post.linkPreview?.status === 'resolved') return 'link';
  return 'text';
}

/**
 * The tile link's accessible name (UI-D-905, UIC-32): "Publicação de {name}, {kind}" and, with a
 * caption, "Publicação de {name}, {kind}: {excerpt}", where {kind} is the word the `grid.tile.kind` select
 * gives. The wording is the catalog's (`grid.tile.*` of the `profile` namespace); the author's display name is interpolated WHOLE, so a screen reader hears one
 * name however long it is, and the name never carries a count, a date or a community.
 *
 * 12.7 (D-919, UI-D-916): a post whose payload says `pinned` adds ", fixada" after the kind (the keys
 * `grid.tile.namePinned` and `grid.tile.nameWithCaptionPinned`). The word sits OUTSIDE the excerpt, whose
 * 120-grapheme cap is untouched, so it is never cut off. The two unpinned branches run exactly as before.
 */
export function tileName(post: FeedPost, kind: TileKindName, t: TileTranslator): string {
  // The kind word is its own ICU select (`grid.tile.kind`), so the two sentences share one vocabulary.
  const values = { name: post.author.displayName, kind: t('grid.tile.kind', { kind }) };
  const excerpt = tileExcerpt(post.caption);
  if (post.pinned === true) {
    return excerpt === ''
      ? t('grid.tile.namePinned', values)
      : t('grid.tile.nameWithCaptionPinned', { ...values, excerpt });
  }
  return excerpt === ''
    ? t('grid.tile.name', values)
    : t('grid.tile.nameWithCaption', { ...values, excerpt });
}

/**
 * One `FeedPost` as the tile a screen draws (GRID-19): ids and plain strings only. The photo is an
 * asset id with its variant widths, the poster is the path `mediaPosterUrl` derives, and nothing here
 * is a URL the API sent, because the API never sends one.
 */
export function gridTileView(post: FeedPost, t: TileTranslator): ProfileGridTileView {
  const kind = tileKind(post);
  const renderKind: TileRenderKind = kind === 'link' ? 'text' : kind;
  const image = kind === 'photo' || kind === 'carousel' ? firstImage(post) : undefined;
  const video = kind === 'video' ? videoItem(post) : undefined;

  return {
    id: post.id,
    href: `/post/${post.id}`,
    name: tileName(post, kind, t),
    kind: renderKind,
    photo: image ? { assetId: image.assetId, variantWidths: image.variantWidths } : null,
    posterSrc: video ? mediaPosterUrl(video.assetId) : null,
    excerpt: kind === 'text' || kind === 'link' || kind === 'file' ? tileExcerpt(post.caption) : '',
    // 12.7 (D-919): only when the payload says so; absent (not false) for every other tile.
    ...(post.pinned === true ? { pinned: true as const } : {}),
  };
}
