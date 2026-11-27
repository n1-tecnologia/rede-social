import { Lock } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * One cell of the counts row: the number already formatted by the host (`Intl.NumberFormat`, compact
 * from 10 000), its already-translated label, and, only on the member's OWN profile, a destination
 * and the full spoken phrase.
 */
export interface FollowCountCell {
  value: string;
  label: string;
  href?: string;
  ariaLabel?: string;
}

/**
 * The "Publicações" cell (12.6, D-910): the same cell plus `locked`. For a viewer behind the lock
 * (D-902) the host passes `locked` and NO number at all: the cell draws a lock glyph where the number
 * would be and speaks the host's `ariaLabel`. The number of a locked cell is never read, so no digit can
 * reach the DOM even by a host mistake.
 */
export type PostsCountCell = FollowCountCell & { locked?: boolean };

/**
 * Every cell is optional (12.6, D-910): the row draws the cells it is given, in the order posts,
 * followers, following. `posts` is absent on an API older than the web (the row is today's two cells,
 * the 08.2 Pitfall 10 rule) and `posts` alone is the admin's one-cell row.
 */
export interface FollowCountsProps {
  posts?: PostsCountCell;
  followers?: FollowCountCell;
  following?: FollowCountCell;
}

const CELL = 'flex flex-col items-center gap-1';

/** Full literal class names so Tailwind sees them; chosen by how many cells the row holds. */
const COLUMNS: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-3',
};

/**
 * The locked cell (D-902, UI-D-907): a `Lock` 16 in the number's line box (`h-6`, so the row does not
 * jump when following opens the grid), the label kept, the whole cell named by the host's phrase.
 */
function LockedCell({ cell }: { cell: PostsCountCell }): ReactNode {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for form controls; this is a named static group (UI-D-907).
    <div role="group" aria-label={cell.ariaLabel} className={CELL}>
      <span className="flex h-6 items-center">
        <Lock aria-hidden size={16} className="text-text-tertiary" />
      </span>
      <span className="text-xs font-normal text-text-tertiary">{cell.label}</span>
    </div>
  );
}

function Cell({ cell }: { cell: FollowCountCell }): ReactNode {
  const content = (
    <>
      <span className="text-base font-bold tabular-nums text-text">{cell.value}</span>
      <span className="text-xs font-normal text-text-tertiary">{cell.label}</span>
    </>
  );

  // Counts are public and lists are private (D-468): a cell is a link only when the host gives it a
  // destination, which it does for the member's own profile and never for anyone else's.
  if (cell.href === undefined) return <div className={CELL}>{content}</div>;

  return (
    <a
      href={cell.href}
      aria-label={cell.ariaLabel}
      className={`${CELL} min-h-11 justify-center rounded-lg transition-opacity active:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand`}
    >
      {content}
    </a>
  );
}

/**
 * The counts row (09-10, UI-D-501; 12.6 UI-D-907), ported from the prototype's `ProfileStats.tsx`. Props
 * only (MOD-02): the number comes BEFORE the label in the DOM so a screen reader says "12 Seguidores",
 * and `tabular-nums` keeps the numerals from jittering when a follow changes the count.
 *
 * The "Publicações" cell is first (the print's and the prototype's order, A-UI-11) and is a plain `div`
 * in both modes: it never takes an `href`, the grid is directly below. The Seguidores and Seguindo cells
 * are byte-identical with and without it.
 *
 * The prototype's `text-lg` and `gap-0.5` are normalised onto the standard scale (16/700 numerals,
 * `gap-1`), this block being new.
 */
export function FollowCounts({ posts, followers, following }: FollowCountsProps) {
  const count = (posts ? 1 : 0) + (followers ? 1 : 0) + (following ? 1 : 0);
  return (
    <div className={`grid ${COLUMNS[count] ?? 'grid-cols-2'} border-y border-border py-4`}>
      {posts ? (
        posts.locked ? (
          <LockedCell cell={posts} />
        ) : (
          <Cell cell={{ value: posts.value, label: posts.label }} />
        )
      ) : null}
      {followers ? <Cell cell={followers} /> : null}
      {following ? <Cell cell={following} /> : null}
    </div>
  );
}
