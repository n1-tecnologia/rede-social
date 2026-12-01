import { FEED_SEARCH_MAX_CHARS } from '@rede-social/module-feed/contracts';
import { describe, expect, it } from 'vitest';
import { isSearchableTerm, searchTermOf, searchUrl } from './search-term';

/**
 * 12.8 (SRCH-17, SRCH-24, D-931): the term helpers are pure functions of their input and count with the
 * contract's constants. The claims:
 *
 *  1. `searchTermOf` takes the first value, trims and collapses whitespace, and yields '' when absent.
 *  2. It cuts to the contract's maximum and never leaves a lone high surrogate.
 *  3. `isSearchableTerm` is `foldedLength >= minimum`: marks do not count, code points do.
 *  4. `searchUrl` encodes through `URLSearchParams` and round-trips `&`, `=` and `#`.
 */

describe('searchTermOf', () => {
  it.each([
    ['an absent value', undefined, ''],
    ['an empty string', '', ''],
    ['an empty array', [], ''],
    ['a blank string', '   ', ''],
    ['an array: the first value wins', ['café', 'chá'], 'café'],
    ['leading and trailing spaces', '  ioga  ', 'ioga'],
    ['an internal run of spaces and tabs', 'aula \t  de   ioga', 'aula de ioga'],
  ])('T1: %s', (_label, raw, expected) => {
    expect(searchTermOf(raw)).toBe(expected);
  });

  it('T2: a term exactly at the cap is kept whole', () => {
    const term = 'a'.repeat(FEED_SEARCH_MAX_CHARS);
    expect(searchTermOf(term)).toBe(term);
  });

  it('T3: a term one unit over the cap is cut to the cap', () => {
    const term = 'a'.repeat(FEED_SEARCH_MAX_CHARS + 1);
    expect(searchTermOf(term)).toBe('a'.repeat(FEED_SEARCH_MAX_CHARS));
  });

  it('T4: an astral character split by the cut leaves no lone surrogate', () => {
    const term = `${'a'.repeat(FEED_SEARCH_MAX_CHARS - 1)}\u{1F600}tail`;
    const cut = searchTermOf(term);
    expect(cut).toBe('a'.repeat(FEED_SEARCH_MAX_CHARS - 1));
    expect(cut).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
  });

  it('T5: an astral character that fits entirely is kept', () => {
    const term = `${'a'.repeat(FEED_SEARCH_MAX_CHARS - 2)}\u{1F600}tail`;
    const cut = searchTermOf(term);
    expect(cut.endsWith('\u{1F600}')).toBe(true);
    expect(cut.length).toBe(FEED_SEARCH_MAX_CHARS);
  });

  it('T6: a cut that ends on a space does not keep the space', () => {
    const term = `${'a'.repeat(FEED_SEARCH_MAX_CHARS - 1)} bbbb`;
    expect(searchTermOf(term)).toBe('a'.repeat(FEED_SEARCH_MAX_CHARS - 1));
  });
});

describe('isSearchableTerm', () => {
  it.each([
    ['the empty term', '', false],
    ['a two-letter term', 'ab', false],
    ['a three-letter term', 'abc', true],
    ['three accented letters', 'çãé', true],
    ['two letters and a mark that folds away', 'áb́', false],
    ['a decomposed accent counts once', 'éab', true],
    ['marks only', '́̂̃', false],
    ['an 80-unit term', 'a'.repeat(FEED_SEARCH_MAX_CHARS), true],
  ])('S1: %s', (_label, term, expected) => {
    expect(isSearchableTerm(term)).toBe(expected);
  });
});

describe('searchUrl', () => {
  it('U1: an empty term is the bare page', () => {
    expect(searchUrl('')).toBe('/busca');
  });

  it('U2: an accented term is percent-encoded and round-trips', () => {
    const url = searchUrl('café com leite');
    expect(url.startsWith('/busca?q=')).toBe(true);
    expect(url).not.toContain(' ');
    expect(new URL(url, 'http://x.test').searchParams.get('q')).toBe('café com leite');
  });

  it('U3: & = and # cannot escape the value', () => {
    const term = 'a&b=c#d';
    const url = new URL(searchUrl(term), 'http://x.test');
    expect(url.searchParams.get('q')).toBe(term);
    expect(Array.from(url.searchParams.keys())).toEqual(['q']);
    expect(url.hash).toBe('');
  });
});
