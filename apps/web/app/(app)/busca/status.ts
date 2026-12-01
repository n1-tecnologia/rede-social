/**
 * The sentence the search page's `sr-only` status line holds once a read settles (12.8-10, SRCH-28,
 * UI-D-934). Built on the server, from the catalog, by the page for page one and by the refresh action
 * for a re-read, so the client surface never composes a word. It is a pure function of the translator
 * and what the read returned; the term is only ever an interpolated React text value.
 *
 * - page one with posts and no next page: the plural `found` with the count;
 * - page one with a next page: `foundMore`, with NO invented number (the total is unknown);
 * - zero posts: `none`;
 * - a failed read: `error`.
 */
export type SearchStatusTranslator = (
  key: string,
  values?: Record<string, string | number>,
) => string;

export type SearchStatusRead = { itemCount: number; hasMore: boolean } | 'error';

export function searchStatusSentence(
  t: SearchStatusTranslator,
  term: string,
  read: SearchStatusRead,
): string {
  if (read === 'error') return t('search.status.error');
  if (read.itemCount === 0) return t('search.status.none', { term });
  if (read.hasMore) return t('search.status.foundMore', { term });
  return t('search.status.found', { count: read.itemCount, term });
}
