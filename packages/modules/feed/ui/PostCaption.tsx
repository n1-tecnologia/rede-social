'use client';

import { type ReactNode, useState } from 'react';
import { captionWindow, type HighlightRange, highlightRanges } from './highlight';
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

/** The "… " that opens a window cut at its front: plain text, never a control (UI-D-931). */
const LEADING_ELLIPSIS = '\u2026 ';

export function PostCaption({ caption, truncateAt, moreLabel, highlight }: PostCaptionProps) {
  const [expanded, setExpanded] = useState(false);

  let start = 0;
  let end: number;
  let leading = false;
  let truncated: boolean;
  let ranges: HighlightRange[] = [];

  if (highlight === undefined || highlight.length === 0) {
    // The feed's own legend, untouched. Slice FIRST, then link, as it has always been delivered
    // (D-944): a URL cut at the end of the limit becomes a link to the CUT address. This phase
    // changes no rule of the feed's legend.
    truncated = !expanded && caption.length > truncateAt;
    end = truncated ? truncateAt : caption.length;
  } else {
    const found = highlightRanges(caption, highlight);
    if (expanded) {
      // "… mais" opens the FULL legend from its first character with every match marked.
      end = caption.length;
      truncated = false;
    } else {
      // The first match decides: the feed's cut when it sits inside it, else a window that keeps it
      // visible. A card never expands itself (UI-D-931).
      const window = captionWindow(caption, found, truncateAt);
      start = window.start;
      end = window.end;
      leading = window.leading;
      truncated = window.truncated;
    }
    // The ranges are made relative to the string `linkify` receives, and clipped to it, so a match
    // the cut crosses is marked on its visible part only.
    ranges = found
      .filter((range) => range.end > start && range.start < end)
      .map((range) => ({
        start: Math.max(range.start, start) - start,
        end: Math.min(range.end, end) - start,
      }));
  }

  const shown = caption.slice(start, end);

  return (
    <p className="whitespace-pre-wrap px-4 pt-3 text-base font-normal leading-relaxed text-text">
      {leading ? LEADING_ELLIPSIS : null}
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
