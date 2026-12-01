import { describe, expect, it } from 'vitest';
import {
  FEED_SEARCH_MAX_CHARS,
  FEED_SEARCH_MIN_CHARS,
  feedQuerySchema,
  foldedLength,
  normaliseSearchTerm,
  searchTermIssue,
} from '../contracts/index';

/**
 * 12.8 (SRCH-02, SRCH-04, SRCH-12; D-931, EDGE-SRCH-02, EDGE-SRCH-11, EDGE-SRCH-12) expressed as the module's PUBLISHED
 * CONTRACT, asserted without a database: the bounds of a search term, the pure functions that measure it and the optional
 * `q` of the strict feed query.
 *
 * The minimum counts CODE POINTS of the NFD-stripped text (a marks-only term is too short, three emoji are three); the
 * maximum counts UTF-16 UNITS (the unit of an HTML `maxLength`, so three emoji are six units). Every function is a pure
 * function of the raw string, so concurrent identical requests receive identical answers.
 */

const MARK = '́'; // a combining acute accent
const EMOJI = '\u{1F600}'; // one code point, two UTF-16 units

describe('the bounds are published constants', () => {
  it('are 3 and 80', () => {
    expect(FEED_SEARCH_MIN_CHARS).toBe(3);
    expect(FEED_SEARCH_MAX_CHARS).toBe(80);
  });
});

describe('normaliseSearchTerm', () => {
  it.each([
    ['leading and trailing spaces', '   gonçalves  ', 'gonçalves'],
    ['an internal run of spaces', 'joão    gonçalves', 'joão gonçalves'],
    ['a tab and a newline between words', 'joão\t\ngonçalves', 'joão gonçalves'],
    ['a no-break space', 'joão gonçalves', 'joão gonçalves'],
    ['nothing to do', 'gonçalves', 'gonçalves'],
  ])('%s', (_name, raw, expected) => {
    expect(normaliseSearchTerm(raw)).toBe(expected);
  });

  it('never truncates (the bounds refuse, they do not cut)', () => {
    expect(normaliseSearchTerm('a'.repeat(200))).toHaveLength(200);
  });
});

describe('foldedLength', () => {
  it.each([
    ['Gonçalves is 9', 'Gonçalves', 9],
    ['a precomposed ção is 3', 'ção', 3],
    ['a decomposed e plus an acute is 1', `e${MARK}`, 1],
    ['three combining marks alone are 0', MARK.repeat(3), 0],
    ['three emoji are 3', EMOJI.repeat(3), 3],
    ['the empty string is 0', '', 0],
  ])('%s', (_name, term, expected) => {
    expect(foldedLength(term)).toBe(expected);
  });
});

describe('searchTermIssue', () => {
  it.each([
    ['the empty string', '', 'q_too_short'],
    ['two letters (2 characters)', 'ab', 'q_too_short'],
    ['two spaces then two letters', '  ab', 'q_too_short'],
    ['three combining marks (marks-only)', MARK.repeat(3), 'q_too_short'],
    ['one precomposed letter alone', 'ç', 'q_too_short'],
    ['exactly 3 characters', 'abc', null],
    ['exactly 3 characters after folding the accents away', 'çãó', null],
    ['exactly 80 ASCII letters', 'a'.repeat(80), null],
    ['81 ASCII letters', 'a'.repeat(81), 'q_too_long'],
    ['40 emoji (80 UTF-16 units)', EMOJI.repeat(40), null],
    ['41 emoji (82 UTF-16 units)', EMOJI.repeat(41), 'q_too_long'],
    ['80 characters made only of wildcard characters', '%_\\'.repeat(26).concat('%_'), null],
    ['3 characters made only of wildcard characters', '%_\\', null],
  ])('%s', (_name, raw, expected) => {
    expect(searchTermIssue(raw)).toBe(expected);
  });

  it('measures the NORMALISED term: surrounding spaces do not count towards the maximum', () => {
    expect(searchTermIssue(` ${'a'.repeat(80)} `)).toBeNull();
  });

  it('is a pure function of the string', () => {
    expect(searchTermIssue('ab')).toBe(searchTermIssue('ab'));
    expect(searchTermIssue('abc')).toBe(searchTermIssue('abc'));
  });
});

describe('feedQuerySchema `q`', () => {
  it('accepts a plain term', () => {
    expect(feedQuerySchema.safeParse({ q: 'gonçalves' }).success).toBe(true);
  });

  it('accepts q with limit 25 and refuses limit 26', () => {
    expect(feedQuerySchema.safeParse({ q: 'gonçalves', limit: '25' }).success).toBe(true);
    expect(feedQuerySchema.safeParse({ q: 'gonçalves', limit: '26' }).success).toBe(false);
  });

  it('stays strict: an unknown key fails beside a valid q', () => {
    expect(feedQuerySchema.safeParse({ q: 'gonçalves', extra: '1' }).success).toBe(false);
  });

  it.each([
    ['q_too_short', 'ab'],
    ['q_too_short', ''],
    ['q_too_short', MARK.repeat(3)],
    ['q_too_long', 'a'.repeat(81)],
  ])('a failing q reports the path q and exactly %s (%j)', (message, raw) => {
    const result = feedQuerySchema.safeParse({ q: raw });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues).toHaveLength(1);
    expect(result.error.issues[0]?.path).toEqual(['q']);
    expect(result.error.issues[0]?.message).toBe(message);
  });

  it('leaves q absent when it is absent', () => {
    const result = feedQuerySchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.q).toBeUndefined();
  });

  it('accepts q together with communityId (the conflict is the ROUTE decision, not the schema)', () => {
    const result = feedQuerySchema.safeParse({
      q: 'gonçalves',
      communityId: '11111111-1111-4111-8111-111111111111',
    });
    expect(result.success).toBe(true);
  });
});
