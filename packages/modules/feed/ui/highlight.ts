/**
 * The search highlight's matcher (SRCH-29; D-934, D-942): which parts of a legend hold the member's
 * term, as UTF-16 ranges into the ORIGINAL string, so the caller can draw a `<mark>` over the letters
 * the author actually typed (accent kept).
 *
 * The database finds a post with `app.imm_unaccent(lower(caption)) like '%' || fold(term) || '%'`.
 * This file folds the same way for every letter that matters in the product (the Portuguese,
 * Spanish and French letters, the case, a decomposed accent, the typographic quotes a phone types):
 * the code point is decomposed (NFD), every Unicode mark is dropped, then it is lower-cased.
 * The letters the database folds and this fold does not (`ß`, `æ`, `œ`, the ligatures, `ø`, `ł`,
 * `đ`, the fullwidth forms, `½`) simply never match here: the card shows without a mark, which is
 * the whole degradation, never an error and never a missing result (the web never filters).
 *
 * The scan is a LITERAL substring search over the folded text (`indexOf`). No regular expression is
 * ever built from the term, so there is no ReDoS vector (T-12.8-08), and `%`, `_` and a backslash
 * mean themselves. This module returns numbers, never markup (T-12.8-09). It ships no words.
 */

/** A found stretch of the original string: UTF-16 offsets, `end` exclusive. */
export type HighlightRange = { start: number; end: number };

/** What `captionWindow` decides to show (UTF-16 offsets into the caption). */
export type CaptionWindow = {
  start: number;
  end: number;
  /** A "… " before the slice: the legend was cut at its front. */
  leading: boolean;
  /** Text remains after the slice: the "… mais" control shows. */
  truncated: boolean;
};

const MARKS = /\p{M}/gu;

/**
 * The fold of ONE code point (D-934, D-942): the four typographic quotes first (`‘` and `’` to an
 * ASCII apostrophe, `“` and `”` to a straight double quote, the way the database folds them),
 * otherwise NFD, drop every mark, lower-case. A mark on its own folds to the empty string.
 */
export function foldChar(ch: string): string {
  switch (ch) {
    case '‘':
    case '’':
      return "'";
    case '“':
    case '”':
      return '"';
    default:
      return ch.normalize('NFD').replace(MARKS, '').toLowerCase();
  }
}

/** The fold of a whole string, and for each folded character the original code point it came from. */
function foldWithMap(text: string): { folded: string; starts: number[]; ends: number[] } {
  let folded = '';
  const starts: number[] = [];
  const ends: number[] = [];
  let offset = 0;
  for (const ch of text) {
    const next = offset + ch.length;
    const piece = foldChar(ch);
    if (piece.length === 0) {
      // A combining mark: it folds to nothing, so it belongs to the letter before it. The mark is
      // part of the unit the member sees, and a range that ended before it would cut it in two.
      if (ends.length > 0) ends[ends.length - 1] = next;
    } else {
      for (let i = 0; i < piece.length; i += 1) {
        starts.push(offset);
        ends.push(next);
      }
      folded += piece;
    }
    offset = next;
  }
  return { folded, starts, ends };
}

/**
 * The ranges of `caption` that hold `term` once both are folded: ascending, non-overlapping, left to
 * right, `end` exclusive, in the ORIGINAL string's UTF-16 offsets (a range never splits a surrogate
 * pair). An empty term, an empty caption, a term longer than the caption or no match gives `[]`.
 * Never throws.
 */
export function highlightRanges(caption: string, term: string): HighlightRange[] {
  if (caption.length === 0 || term.length === 0) return [];

  let needle = '';
  for (const ch of term) needle += foldChar(ch);
  if (needle.length === 0) return [];

  const { folded, starts, ends } = foldWithMap(caption);
  if (needle.length > folded.length) return [];

  const ranges: HighlightRange[] = [];
  let from = 0;
  let lastEnd = 0;
  while (from <= folded.length - needle.length) {
    const at = folded.indexOf(needle, from);
    if (at === -1) break;
    const first = at;
    const last = at + needle.length - 1;
    // A fold that turns one character into several can make two folded matches touch the same
    // original code point: clamp so the ranges stay ascending and never overlap.
    const start = Math.max(starts[first] as number, lastEnd);
    const end = ends[last] as number;
    if (end > start) {
      ranges.push({ start, end });
      lastEnd = end;
    }
    from = at + needle.length;
  }
  return ranges;
}

/** The characters of lead the window gives the match (UI-D-931: "about 30"). */
export const WINDOW_LEAD = 30;
/** How far back the window start may move to land on a word boundary instead of mid-word. */
export const WINDOW_BACK = 15;

function isSpace(ch: string | undefined): boolean {
  return ch !== undefined && /\s/u.test(ch);
}

function isLowSurrogate(unit: number): boolean {
  return unit >= 0xdc00 && unit <= 0xdfff;
}

function isHighSurrogate(unit: number): boolean {
  return unit >= 0xd800 && unit <= 0xdbff;
}

/**
 * What the card shows of a legend when a term is marked (D-934, UI-D-931), a pure function of the
 * first range.
 *
 * - No range, or the first match ends at or before the card's cut (`truncateAt`): the feed's OWN cut,
 *   exactly as the card has always rendered it (the slice is the feed's, surrogate pairs included).
 * - Otherwise a WINDOW: it starts about `WINDOW_LEAD` characters before the match, moved back to just
 *   after the previous whitespace within `WINDOW_BACK` characters so it never starts mid-word (a hard
 *   cut when there is none), runs at least `truncateAt` characters and never ends before the match
 *   ends, then is cut hard like the feed. `leading` asks for the "… " before it, `truncated` for the
 *   shipped "… mais" after it. Neither bound splits a surrogate pair.
 *
 * The first match decides; later matches inside the window are marked by the caller.
 */
export function captionWindow(
  caption: string,
  ranges: readonly HighlightRange[],
  truncateAt: number,
): CaptionWindow {
  const first = ranges[0];
  if (first === undefined || first.end <= truncateAt) {
    return {
      start: 0,
      end: Math.min(truncateAt, caption.length),
      leading: false,
      truncated: caption.length > truncateAt,
    };
  }

  let start = Math.max(0, first.start - WINDOW_LEAD);
  if (start > 0 && !isSpace(caption[start]) && !isSpace(caption[start - 1])) {
    // Mid-word: move back to the first letter of the word if a space sits within WINDOW_BACK.
    for (let back = 1; back <= WINDOW_BACK && start - back >= 0; back += 1) {
      if (isSpace(caption[start - back])) {
        start = start - back + 1;
        break;
      }
    }
  }
  // Never open on a gap: the "… " already stands before the slice.
  while (start > 0 && start < first.start && isSpace(caption[start])) start += 1;
  if (start > 0 && isLowSurrogate(caption.charCodeAt(start))) start -= 1;

  let end = Math.min(caption.length, Math.max(start + truncateAt, first.end));
  if (end < caption.length && isHighSurrogate(caption.charCodeAt(end - 1))) end += 1;

  return { start, end, leading: start > 0, truncated: end < caption.length };
}
