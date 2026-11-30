'use client';

import { MediaImage } from '@rede-social/core/ui';
import { Copy, FileText, LoaderCircle, Pin, Play, VideoOff } from 'lucide-react';
import { type ReactNode, useState } from 'react';

/**
 * One tile of the profile's publications grid (Phase 12.6: D-904, D-905, D-908). Presentational and
 * props-only, the `EventPhotoGrid` / `CommunityCard` posture: it fetches nothing, derives no URL
 * beyond `MediaImage`'s stable `/v1/media/{id}/w{width}` paths, and **ships no words** (PWA-03, MOD-02):
 * the accessible name, the href and every label arrive as props the host built from its catalog.
 *
 * **A tile is ONE plain anchor** (`a`, never the framework's link: a module must not depend on the
 * framework, and a plain anchor does not prefetch, which is what 24 visible links on a page need).
 * The image inside is decorative (`alt=""`): the anchor's accessible name describes the tile.
 *
 * **One rendering at a time, seven kinds** (D-905, D-906, D-907): `photo` and `carousel` draw the first
 * photo (the carousel adds the `Copy` corner chip), `video` draws its poster frame plus the `Play`
 * chip, `text` and `file` are the flat brand square (the caption, or a `FileText` glyph), and the
 * author-only `processing` and `failed` are a fixed dark square with a spinner or a `VideoOff` and the
 * host's label. A tile has at most one glyph per corner and never a counter, a date or a word of its own.
 * A PINNED tile (Phase 12.7: D-919) adds the `Pin` chip in the top-left corner, the same 24px disc as the
 * right one, so a pinned carousel or video shows two chips, one per corner. The pinned `text` tile reserves
 * the chip's band (`pt-8`, three lines below `md`) so its first caption line starts below the chip; from
 * `md` it is the tile it always was. An unpinned tile renders byte for byte what it did in 12.6.
 * Whatever is missing (a photo kind with no photo, a poster that fails) degrades to the neutral
 * `bg-bg-tertiary` ground and the tile stays a working link: a broken-image glyph is never shown.
 *
 * The prop shape mirrors the web's `ProfileGridTileView` (`apps/web/lib/profile-grid-view.ts`) so the
 * host spreads one into the other; the module cannot import it (a module never imports `apps/web`).
 */
export type ProfilePostTileKind =
  | 'photo'
  | 'carousel'
  | 'video'
  | 'text'
  | 'file'
  | 'processing'
  | 'failed';

export interface ProfilePostTileView {
  id: string;
  /** The post page (`/post/{id}`), built by the host. */
  href: string;
  /** The anchor's accessible name, built by the host's pure `tileName`. */
  name: string;
  kind: ProfilePostTileKind;
  /** The first photo of a `photo` or `carousel` tile: an asset id and its ladder, never a URL. */
  photo: { assetId: string; variantWidths: readonly number[] } | null;
  /** The same-origin poster path of a READY video, derived by the host. */
  posterSrc: string | null;
  /** The caption a `text` tile draws. */
  excerpt: string;
  /** 12.7 (D-919): the API's pinned flag for this tile; absent reads as not pinned. Draws the top-left chip. */
  pinned?: boolean;
}

export interface ProfilePostTileLabels {
  /** The author-only dark tile of a video that is still transcoding. */
  processing: string;
  /** The author-only dark tile of a video that failed. */
  failed: string;
}

export interface ProfilePostTileProps extends ProfilePostTileView {
  labels: ProfilePostTileLabels;
}

/** A tile is a third of the 680px column on a desktop (226px) and about a third of the screen on a phone. */
const TILE_SIZES = '(min-width: 768px) 226px, 34vw';

/**
 * The anchor: a square that crops, one tab stop, with the press and hover states of the contract
 * (`active:opacity-80`, `hover:opacity-90` for pointer devices, no transition under reduced motion).
 * The browser outline is off because the two-tone ring below replaces it.
 */
const BASE =
  'group relative block aspect-square select-none overflow-hidden transition-opacity focus-visible:outline-none active:opacity-80 hover:opacity-90 motion-reduce:transition-none';

/**
 * The focus indicator (UI-D-905): a 2px white ring with a 2px black ring just inside it, so it reads
 * at 3:1 or better on any photograph and on any brand colour (a single brand ring vanishes on the
 * brand-coloured text tile, a white one on a white photograph). It is a LAYER over the content and not
 * an inset shadow of the anchor: the photo is a positioned child painted over the anchor's own inset
 * shadow, which is how sketch 027 found the ring was only visible on the text tile. Decorative and
 * never a hit target.
 */
const FOCUS_RING =
  'pointer-events-none absolute inset-0 opacity-0 shadow-[inset_0_0_0_2px_white,inset_0_0_0_4px_black] group-focus-visible:opacity-100';

/** The ground each kind sits on: neutral for images, the shell's brand pair for text, fixed dark for the author-only tile. */
const GROUND: Record<ProfilePostTileKind, string> = {
  photo: 'bg-bg-tertiary',
  carousel: 'bg-bg-tertiary',
  video: 'bg-bg-tertiary',
  text: 'bg-brand text-on-brand',
  file: 'bg-brand text-on-brand',
  processing: 'bg-black/85 text-white',
  failed: 'bg-black/85 text-white',
};

/**
 * The corner glyph of a carousel, of a video and (on the left) of a pinned tile: white on a fixed 55% black
 * disc, never the accent (a tenant colour over an arbitrary photograph has no guaranteed contrast).
 * Decorative: the kind and the pinned state are in the tile's accessible name. The right chip keeps its
 * 12.6 test id; the pin chip has its own, so a tile with both can be counted per corner.
 */
function CornerChip({
  children,
  side = 'right',
  testId = 'profile-post-tile-chip',
}: {
  children: ReactNode;
  side?: 'left' | 'right';
  testId?: string;
}) {
  return (
    <span
      aria-hidden
      data-testid={testId}
      className={`pointer-events-none absolute top-2 ${side === 'left' ? 'left-2' : 'right-2'} flex h-6 w-6 items-center justify-center rounded-full bg-black/55 text-white`}
    >
      {children}
    </span>
  );
}

function PhotoLayer({ photo }: { photo: ProfilePostTileView['photo'] }) {
  if (!photo) return null;
  return (
    <MediaImage
      assetId={photo.assetId}
      widths={photo.variantWidths}
      alt=""
      sizes={TILE_SIZES}
      ratio="aspect-square"
      fit="cover"
      className="h-full w-full"
    />
  );
}

/**
 * A video's poster frame: a plain lazy `img` of the host's same-origin path (a video has no Storage
 * ladder, so `MediaImage` cannot draw it). An error hides it, so the ground and the corner chip are
 * all that is left and a broken-image glyph is never shown.
 */
function PosterImage({ src, onFailed }: { src: string; onFailed: () => void }) {
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={onFailed}
      className="absolute inset-0 h-full w-full object-cover"
    />
  );
}

export function ProfilePostTile({
  href,
  name,
  kind,
  photo,
  posterSrc,
  excerpt,
  pinned,
  labels,
}: ProfilePostTileProps) {
  // Keyed by the poster path, so pointing the tile at another post retries instead of inheriting a failure.
  const [failedPoster, setFailedPoster] = useState<string | null>(null);

  let content: ReactNode = null;
  switch (kind) {
    case 'photo':
      content = <PhotoLayer photo={photo} />;
      break;
    case 'carousel':
      content = (
        <>
          <PhotoLayer photo={photo} />
          <CornerChip>
            <Copy aria-hidden size={16} />
          </CornerChip>
        </>
      );
      break;
    case 'video':
      content = (
        <>
          {posterSrc !== null && failedPoster !== posterSrc ? (
            <PosterImage src={posterSrc} onFailed={() => setFailedPoster(posterSrc)} />
          ) : null}
          <CornerChip>
            <Play aria-hidden size={16} className="fill-current" />
          </CornerChip>
        </>
      );
      break;
    case 'text':
      content =
        excerpt === '' ? null : (
          <span
            className={`flex h-full w-full items-center justify-center ${pinned === true ? 'px-2 pt-8 pb-2' : 'p-2'} text-center md:p-4`}
          >
            <span
              className={`${pinned === true ? 'line-clamp-3' : 'line-clamp-4'} break-words text-sm font-bold leading-normal [overflow-wrap:anywhere] md:line-clamp-5`}
            >
              {excerpt}
            </span>
          </span>
        );
      break;
    case 'file':
      content = (
        <span className="flex h-full w-full items-center justify-center p-2 text-center md:p-4">
          <FileText aria-hidden size={20} className="text-on-brand" />
        </span>
      );
      break;
    case 'processing':
      content = (
        <span className="flex h-full w-full flex-col items-center justify-center gap-1 p-2 text-center">
          <LoaderCircle aria-hidden size={20} className="motion-safe:animate-spin" />
          <span className="break-words text-xs font-bold">{labels.processing}</span>
        </span>
      );
      break;
    case 'failed':
      content = (
        <span className="flex h-full w-full flex-col items-center justify-center gap-1 p-2 text-center">
          <VideoOff aria-hidden size={20} />
          <span className="break-words text-xs font-bold">{labels.failed}</span>
        </span>
      );
      break;
    default:
      break;
  }

  return (
    <a
      href={href}
      aria-label={name}
      data-testid="profile-post-tile"
      data-kind={kind}
      className={`${BASE} ${GROUND[kind] ?? 'bg-bg-tertiary'}`}
    >
      {content}
      {/* BEFORE the focus ring: the ring is the last child, so it still paints over the chip. */}
      {pinned === true ? (
        <CornerChip side="left" testId="profile-post-tile-pin-chip">
          <Pin aria-hidden size={16} className="fill-current" />
        </CornerChip>
      ) : null}
      <span aria-hidden data-testid="profile-post-tile-focus-ring" className={FOCUS_RING} />
    </a>
  );
}
