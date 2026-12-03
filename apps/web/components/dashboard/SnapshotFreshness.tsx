import { cn } from '@rede-social/ui';
import { AlertTriangle, History } from 'lucide-react';
import { SPAN_ALL } from './ownerGrid';

/**
 * The freshness line (08.7-01, UI-D-468, D-464): one per screen, directly under the owner panel's
 * area row and above the area's first block, spanning the whole area grid. 12px/400 tertiary text
 * with a 14px `History` glyph, top-aligned so a wrapped `past` form keeps the glyph on its first
 * line. The text is decided by the caller (`freshnessText` + the catalog); the line is absent while
 * loading, while preparing and on error — the caller simply does not render it then.
 *
 * `tone="late"` (quick 261203-l82, D6; owner areas only, through `OwnerSnapshotFreshness`): the same
 * line as a visible warning strip (`role="status"`, `data-snapshot-late`), a warning-coloured
 * `AlertTriangle` glyph and medium secondary text on a `bg-warning/10` rounded strip.
 */
export function SnapshotFreshness({
  text,
  className,
  tone = 'normal',
}: {
  text: string;
  className?: string;
  tone?: 'normal' | 'late';
}) {
  if (tone === 'late') {
    return (
      <p
        data-snapshot-freshness
        data-snapshot-late
        role="status"
        className={cn(
          SPAN_ALL,
          'flex items-start gap-1.5 rounded-md bg-warning/10 px-3 py-2 text-xs font-medium leading-normal text-text-secondary',
          className,
        )}
      >
        <AlertTriangle aria-hidden size={14} className="mt-px shrink-0 text-warning" />
        <span className="min-w-0">{text}</span>
      </p>
    );
  }
  return (
    <p
      data-snapshot-freshness
      className={cn(
        SPAN_ALL,
        'flex items-start gap-1 text-xs font-normal leading-normal text-text-tertiary',
        className,
      )}
    >
      <History aria-hidden size={14} className="mt-px shrink-0" />
      <span className="min-w-0">{text}</span>
    </p>
  );
}
