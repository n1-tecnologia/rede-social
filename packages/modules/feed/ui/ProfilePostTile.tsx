'use client';

import { MediaImage } from '@rede-social/core/ui';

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

export function ProfilePostTile({ href, name, kind, photo }: ProfilePostTileProps) {
  return (
    <a
      href={href}
      aria-label={name}
      data-testid="profile-post-tile"
      data-kind={kind}
      className="relative block aspect-square overflow-hidden bg-bg-tertiary"
    >
      {photo ? (
        <MediaImage
          assetId={photo.assetId}
          widths={photo.variantWidths}
          alt=""
          sizes={TILE_SIZES}
          ratio="aspect-square"
          fit="cover"
          className="h-full w-full"
        />
      ) : null}
    </a>
  );
}
