import { Skeleton } from '@rede-social/ui';

export interface ProfileGridSkeletonProps {
  /** The accessible name of the busy region, already translated ("Carregando publicações"). */
  label: string;
  /** Rows of three squares: 3 for the grid's first page (nine tiles), 1 for the sentinel's loading row. */
  rows?: number;
  /**
   * The one-row sentinel loading row sits under tiles already on screen and is announced by the
   * section's own status line, so it is hidden from assistive technology (UI-D-901).
   */
  decorative?: boolean;
}

/**
 * The profile grid's own skeleton (12.6, UI-D-901): square `Skeleton` tiles in the same
 * `grid-cols-3 gap-0.5` as the grid, so the swap moves nothing. Nine squares (three rows) while the
 * first page loads or a follow refreshes the route (UI-D-906); one row of three at the paging sentinel.
 * Each tile overrides the `Skeleton` default `h-24 rounded-xl` with `aspect-square h-auto w-full
 * rounded-none`; the shimmer is the shipped `animate-shimmer`, which the tokens already stop under
 * reduced motion. No tile shows a number, a caption or any fact about a post (it is the same skeleton
 * for every viewer).
 */
export function ProfileGridSkeleton({
  label,
  rows = 3,
  decorative = false,
}: ProfileGridSkeletonProps) {
  const tiles = Array.from({ length: Math.max(1, rows) * 3 }, (_, index) => index);

  const tileElements = tiles.map((tile) => (
    <Skeleton key={tile} variant="rect" className="aspect-square h-auto w-full rounded-none" />
  ));

  if (decorative) {
    return (
      <div aria-hidden className="grid grid-cols-3 gap-0.5">
        {tileElements}
      </div>
    );
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for form controls; this is a named busy region (UI-D-901).
    <div role="group" aria-busy="true" aria-label={label} className="grid grid-cols-3 gap-0.5">
      {tileElements}
    </div>
  );
}
