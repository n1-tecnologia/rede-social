import {
  FEED_SEARCH_MAX_CHARS,
  FEED_SEARCH_MIN_CHARS,
  foldedLength,
  normaliseSearchTerm,
} from '@rede-social/module-feed/contracts';

/**
 * 12.8 (SRCH-17, SRCH-24, D-931): the term helpers the search page, the lupa field and the actions
 * share. Pure functions of their input, with no Next, server or browser import, so a client
 * component and a server loader reach the SAME answer about whether a term is searchable. The
 * bounds are the contract's constants and are never written here as a number.
 */

/** True for a UTF-16 high surrogate: the first half of a pair, never valid at the end of a string. */
function isHighSurrogate(unit: number): boolean {
  return unit >= 0xd800 && unit <= 0xdbff;
}

/**
 * The term a `?q=` value or an input value yields: the first value when an array, trimmed and
 * whitespace-collapsed with the contract's rule, cut to the contract's maximum without leaving a
 * lone surrogate, and the empty string when absent.
 */
export function searchTermOf(raw: string | string[] | undefined): string {
  const first = Array.isArray(raw) ? raw[0] : raw;
  if (typeof first !== 'string') return '';
  let term = normaliseSearchTerm(first);
  if (term.length > FEED_SEARCH_MAX_CHARS) {
    term = term.slice(0, FEED_SEARCH_MAX_CHARS);
    if (isHighSurrogate(term.charCodeAt(term.length - 1))) term = term.slice(0, -1);
    term = term.trimEnd();
  }
  return term;
}

/** A term under the contract's minimum, counted after the accents are folded away, never calls the API. */
export function isSearchableTerm(term: string): boolean {
  return foldedLength(term) >= FEED_SEARCH_MIN_CHARS;
}

/** `/busca` for no term, else `/busca?q=<encoded term>`, encoded by `URLSearchParams` only. */
export function searchUrl(term: string): string {
  if (!term) return '/busca';
  return `/busca?${new URLSearchParams({ q: term }).toString()}`;
}
