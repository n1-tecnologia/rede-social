'use client';

import { type ReactNode, useState } from 'react';
import { type HighlightRange, highlightRanges } from './highlight';
import { linkify } from './linkify';

/**
 * The caption — `[proto]` `feed/PostCaption.tsx` minus the leading username span, plus the "… mais"
 * truncation that is this component's own behaviour.
 *
 * D-54's "plain text with clickable links" is implemented by the SHARED `linkify` — the same one
 * `CommentItem` renders a comment body with. It owns all three rules: no HTML-injection sink, an
 * `href` that can only ever be a matched `http(s)` substring carrying
 * `rel="noopener noreferrer nofollow"`, and newlines preserved by `whitespace-pre-wrap` here so the
 * member's own line breaks survive. Keeping it in one place is what stops the caption and the
 * comment from drifting apart on any of the three (T-04-43).
 *
 * `highlight` (12.8-08, D-933, D-934) is the search term the legend is drawn for. It is data, the
 * module ships no words. With it absent this component renders exactly as it always has; with it
 * present the matches become `<mark>` pieces built from TEXT SLICES (never a raw-HTML sink) through
 * the one linker's `renderText` hook, in the order slice, then `linkify`, then split at the ranges.
 */
export type PostCaptionProps = {
  caption: string;
  /** Characters shown before the "… mais" toggle. */
  truncateAt: number;
  /** "… mais" — the toggle's label (pt-BR lives in the web catalog, never here). */
  moreLabel: string;
  /** The search term to mark in the legend; absent means no highlight at all. */
  highlight?: string;
};

/**
 * D-944: the amber tint and the bold tell the marked piece apart (never colour alone). Outside a link
 * the ink is inherited; INSIDE a link it is the neutral text ink, because inheriting would pick up
 * the link's brand ink, whose contrast over the amber falls under 4.5:1 on some tenant colours.
 */
const MARK_CLASS = 'rounded-sm bg-warning/30 font-bold';
const MARK_INK = 'text-inherit';
const MARK_INK_IN_LINK = 'text-text';

/** The pieces of `text` (which starts at `offset` of the shown string), split at the ranges. */
function markPieces(
  text: string,
  offset: number,
  inLink: boolean,
  ranges: readonly HighlightRange[],
) {
  const stop = offset + text.length;
  const pieces: ReactNode[] = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.end <= offset) continue;
    if (range.start >= stop) break;
    const from = Math.max(range.start, offset) - offset;
    const to = Math.min(range.end, stop) - offset;
    if (from > cursor) pieces.push(text.slice(cursor, from));
    pieces.push(
      <mark
        key={`mark-${offset + from}`}
        className={`${MARK_CLASS} ${inLink ? MARK_INK_IN_LINK : MARK_INK}`}
      >
        {text.slice(from, to)}
      </mark>,
    );
    cursor = to;
  }
  if (cursor < text.length) pieces.push(text.slice(cursor));
  return pieces;
}

export function PostCaption({ caption, truncateAt, moreLabel, highlight }: PostCaptionProps) {
  const [expanded, setExpanded] = useState(false);
  const truncated = !expanded && caption.length > truncateAt;
  // Slice FIRST, then link, as the feed has always delivered (D-944): a URL cut at the end of the
  // limit becomes a link to the CUT address. This phase changes no rule of the feed's legend.
  const shown = truncated ? caption.slice(0, truncateAt) : caption;

  // The ranges are computed over the SAME string `linkify` receives, so the offsets line up.
  const ranges =
    highlight === undefined || highlight.length === 0 ? [] : highlightRanges(shown, highlight);

  return (
    <p className="whitespace-pre-wrap px-4 pt-3 text-base font-normal leading-relaxed text-text">
      {linkify(
        shown,
        ranges.length === 0
          ? {}
          : {
              renderText: (text, offset, inLink) => markPieces(text, offset, inLink, ranges),
            },
      )}
      {truncated ? (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="ml-0.5 text-base font-normal text-text-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          {moreLabel}
        </button>
      ) : null}
    </p>
  );
}
