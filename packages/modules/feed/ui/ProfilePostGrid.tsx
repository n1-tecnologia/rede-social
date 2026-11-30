'use client';

import { cn } from '@rede-social/ui';
import {
  ProfilePostTile,
  type ProfilePostTileLabels,
  type ProfilePostTileView,
} from './ProfilePostTile';

/**
 * The profile's publications grid (Phase 12.6: D-904, D-908): three square tiles per row with a 2px
 * gap, no radius on a phone and `overflow-hidden rounded-xl` from `md`. The `EventPhotoGrid` pattern
 * is copied, not shared: the events module cannot be imported by feed, and three classes do not earn a
 * shared home.
 *
 * Props-only and word-free. It renders the tiles in the order given (pinned first, then newest first,
 * from the API): it never re-sorts, never moves a pinned tile and never de-duplicates, which is the host's
 * job. The list is `ul role="list"`
 * (Safari drops the list role when the markers are removed) named by the host's section heading
 * through `aria-labelledby`, so a reader says "Publicacoes, lista, 24 itens". A grid with no tile is
 * an empty named list and never throws. Each tile is one tab stop in DOM order (no roving tabindex).
 */
export interface ProfilePostGridProps {
  /** The DOM id of the section heading that names the list. */
  labelledBy: string;
  tiles: readonly ProfilePostTileView[];
  labels: ProfilePostTileLabels;
  className?: string;
}

export function ProfilePostGrid({ labelledBy, tiles, labels, className }: ProfilePostGridProps) {
  const occurrences = new Map<string, number>();
  return (
    <ul
      // Tailwind's preflight removes the list markers and WebKit then drops the list semantics; the
      // explicit role restores "list, 24 items" (UI-D-905).
      // biome-ignore lint/a11y/noRedundantRoles: not redundant under preflight, see the note above
      role="list"
      data-testid="profile-post-grid"
      aria-labelledby={labelledBy}
      className={cn('grid grid-cols-3 gap-0.5 md:overflow-hidden md:rounded-xl', className)}
    >
      {tiles.map((tile) => {
        // The occurrence count keeps the React key unique if a host hands over a duplicated id (the
        // grid still never reorders or drops one).
        const seen = (occurrences.get(tile.id) ?? 0) + 1;
        occurrences.set(tile.id, seen);
        return (
          <li key={`${tile.id}:${seen}`}>
            <ProfilePostTile {...tile} labels={labels} />
          </li>
        );
      })}
    </ul>
  );
}
