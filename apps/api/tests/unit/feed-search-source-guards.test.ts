import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * 12.8-04 (SRCH-34, SRCH-14; D-930 amended, D-943; T-12.8-07, T-12.8-10) — two guards that read the SOURCE of the search,
 * because a regression in either is invisible to every behavioural test:
 *
 *  1. NO LOG NAMES THE TERM. The runtime capture in `feed-search.test.ts` ("12.8 secrecy") proves what the code writes today;
 *     this reads the two regions that handle the term, by function boundary, and fails if any logger call there names `q`,
 *     `term`, `needle`, `caption` or `query` (the shape of the read is `limit`, counts and booleans, never the term).
 *  2. THE COST BOUND IS REAL. The ids-first branch of `feedPage` opens its transaction with
 *     `set local statement_timeout = '5s'`, that text exists exactly once in the feed service, and nothing else sets a
 *     `statement_timeout` there, so a refactor cannot lose the bound for a dense term.
 *
 * EXTRACTION REGIONS (named so a refactor that moves one fails loudly instead of passing vacuously: every region is asserted
 * found, non-empty and recognisable before anything is asserted about its contents):
 *   - REGION A: `listSearch` in `packages/modules/feed/server/service.ts`, from `export async function listSearch(` to the
 *     first line that is a lone `}` in column 0.
 *   - REGION B: the `q` branch of the list handler in `packages/modules/feed/server/routes.ts`, from the line that tests
 *     `query.q !== undefined` to its matching closing brace.
 *   - REGION C: `feedPage` in `service.ts`, from `async function feedPage(` to its lone `}` in column 0, and inside it the
 *     ids-first branch, from `options.idsFirst` to the `: await withTenantTx` that opens the flat branch.
 */

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const read = (relative: string): string => readFileSync(`${REPO}${relative}`, 'utf8');

const SERVICE = read('packages/modules/feed/server/service.ts');
const ROUTES = read('packages/modules/feed/server/routes.ts');

/** Block and line comments out (a docblock that SAYS "never log the term" must not trip the guard). */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}

/** The text from `start` to the first line that is a lone `}` in column 0 (a top-level function's close). */
function topLevelFunction(source: string, start: string): string {
  const from = source.indexOf(start);
  if (from === -1) return '';
  const close = source.indexOf('\n}\n', from);
  return close === -1 ? '' : source.slice(from, close + 2);
}

/** The block that opens at the first `{` after `opener` and ends at its matching `}` (comments stripped before counting). */
function braceBlock(source: string, opener: string): string {
  const from = source.indexOf(opener);
  if (from === -1) return '';
  const open = source.indexOf('{', from);
  if (open === -1) return '';
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const ch = source[i];
    if (ch === '{') depth++;
    if (ch === '}') {
      depth--;
      if (depth === 0) return source.slice(from, i + 1);
    }
  }
  return '';
}

/** The argument text of a call whose callee starts at `from` (parentheses matched, strings are not special-cased). */
function callArguments(source: string, from: number): string {
  const open = source.indexOf('(', from);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '(') depth++;
    if (source[i] === ')') {
      depth--;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  return source.slice(open + 1);
}

const LOG_CALL = /\b(?:log|logger|rootLogger|console)\.[A-Za-z]+\(/g;
/** The names that carry the term or a caption. `query.limit` is a number the log MAY carry, so it is removed first. */
const FORBIDDEN = /\b(?:q|term|needle|caption|query)\b/i;

/** Every logger call of `region` (comments stripped) whose arguments name the term, as the offending argument texts. */
function termLeaks(region: string): string[] {
  const code = stripComments(region);
  const leaks: string[] = [];
  for (const match of code.matchAll(LOG_CALL)) {
    const args = callArguments(code, match.index ?? 0).replaceAll('query.limit', 'limit');
    if (FORBIDDEN.test(args)) leaks.push(args.trim());
  }
  return leaks;
}

/** The number of logger calls of `region`, so the guard can prove it looked at something. */
function logCalls(region: string): number {
  return [...stripComments(region).matchAll(LOG_CALL)].length;
}

const regionA = topLevelFunction(SERVICE, 'export async function listSearch(');
const regionB = braceBlock(ROUTES, 'if (query.q !== undefined)');
const regionC = topLevelFunction(SERVICE, 'async function feedPage(');

describe('12.8 source guard: no logger call in the search names the term (SRCH-34, D-943, T-12.8-10)', () => {
  it('the extraction regions are found, non-empty and recognisable (a moved function fails here, not silently)', () => {
    expect(regionA.length).toBeGreaterThan(200);
    expect(regionA).toContain('searchTermIssue(query.q');
    expect(regionA).toContain('feedPage(');
    expect(regionB.length).toBeGreaterThan(200);
    expect(regionB).toContain('listSearch(');
    expect(regionB).toContain('search_conflict');
    // The guard is looking at the one log call of the service: if it ever finds none, the shape log moved and so did the guard.
    expect(logCalls(regionA)).toBeGreaterThanOrEqual(1);
  });

  it('REGION A (listSearch) and REGION B (the q branch of the route handler) log nothing that names q, term, needle, caption or query', () => {
    expect(termLeaks(regionA)).toEqual([]);
    expect(termLeaks(regionB)).toEqual([]);
  });

  it('the guard itself is not vacuous: it flags each way a term can reach a log call and lets the shape through', () => {
    for (const leak of [
      "log.info({ q }, 'x')",
      "log.info({ q: query.q }, 'feed searched')",
      "logger.warn({ term }, 'x')",
      "console.log('searched', needle)",
      "rootLogger.error({ caption: row.caption }, 'x')",
      "log.info({ event: 'feed.search', query }, 'x')",
      "log.info({ event: 'feed.search', limit: query.limit, q: query.q }, 'x')",
    ]) {
      expect(termLeaks(leak), leak).toHaveLength(1);
    }
    for (const clean of [
      "log.info({ event: 'feed.search', limit: query.limit, returned: 3, hasQuery: true }, 'feed searched')",
      "// log.info({ q }, 'a comment that says never to do this')",
      "/* console.log(term) */ log.info({ returned: 1 }, 'x')",
      'const term = normaliseSearchTerm(query.q ?? "")',
    ]) {
      expect(termLeaks(clean), clean).toEqual([]);
    }
  });
});

describe('12.8 source guard: the dense-term bound is a statement_timeout of 5s in the ids-first transaction (D-930, T-12.8-07)', () => {
  const TIMEOUT = "set local statement_timeout = '5s'";
  const idsBranch = (() => {
    const from = regionC.indexOf('options.idsFirst');
    const to = regionC.indexOf(': await withTenantTx(ctx, (tx)');
    return from === -1 || to === -1 || to < from ? '' : regionC.slice(from, to);
  })();

  it('the extraction regions are found, non-empty and recognisable', () => {
    expect(regionC.length).toBeGreaterThan(500);
    expect(idsBranch.length).toBeGreaterThan(200);
    expect(idsBranch).toContain('with page as materialized');
  });

  it('the ids-first branch sets the timeout before it reads, and the text exists exactly once in the feed service', () => {
    const code = stripComments(idsBranch);
    expect(code).toContain(TIMEOUT);
    // The first statement of the transaction: the bound is in force before the page is read.
    expect(code.indexOf(TIMEOUT)).toBeLessThan(code.indexOf('with page as materialized'));
    expect(SERVICE.split(TIMEOUT).length - 1).toBe(1);
  });

  it('no statement_timeout is set anywhere else in the search path (service, routes, or the flat page)', () => {
    expect(stripComments(SERVICE).match(/statement_timeout/g) ?? []).toHaveLength(1);
    expect(stripComments(ROUTES)).not.toMatch(/statement_timeout/);
    // The flat (non-search) branch of feedPage carries no timeout of its own.
    const flat = regionC.slice(regionC.indexOf(': await withTenantTx(ctx, (tx)'));
    expect(stripComments(flat)).not.toMatch(/statement_timeout/);
  });
});
