import { describe, expect, it } from 'vitest';
import { captionWindow, foldChar, type HighlightRange, highlightRanges } from '../ui/highlight';

/**
 * 12.8-08 (SRCH-29; D-934, D-942; T-12.8-08, T-12.8-09): the web half of the search match.
 *
 * The database folds with `app.imm_unaccent(lower(x))`; this fold must agree with it for the letters
 * that matter (the values pinned in `supabase/tests/245-feed-search.sql`, 12.8-02) and must DEGRADE
 * quietly, with no range and no error, for the letters the database folds and the web does not.
 * A unit test cannot call Postgres, so the database's answers are literals here.
 */

function marked(caption: string, term: string): string[] {
  return highlightRanges(caption, term).map((r) => caption.slice(r.start, r.end));
}

describe('1. the Portuguese letter set folds to its ASCII base, both ways and both cases', () => {
  const PAIRS: Array<[string, string]> = [
    ['á', 'a'],
    ['à', 'a'],
    ['â', 'a'],
    ['ã', 'a'],
    ['ä', 'a'],
    ['å', 'a'],
    ['ç', 'c'],
    ['é', 'e'],
    ['è', 'e'],
    ['ê', 'e'],
    ['ë', 'e'],
    ['í', 'i'],
    ['ì', 'i'],
    ['î', 'i'],
    ['ï', 'i'],
    ['ñ', 'n'],
    ['ó', 'o'],
    ['ò', 'o'],
    ['ô', 'o'],
    ['õ', 'o'],
    ['ö', 'o'],
    ['ú', 'u'],
    ['ù', 'u'],
    ['û', 'u'],
    ['ü', 'u'],
    ['ý', 'y'],
    ['ÿ', 'y'],
  ];

  it.each(PAIRS)('%s folds to %s, and so does its capital', (letter, base) => {
    expect(foldChar(letter)).toBe(base);
    expect(foldChar(letter.toUpperCase())).toBe(base);
  });

  it.each(PAIRS)('a term typed as %s marks the accented original in %s caption', (letter, base) => {
    const caption = `x ${letter}${letter.toUpperCase()} #`;
    expect(marked(caption, base)).toEqual([letter, letter.toUpperCase()]);
    expect(marked(caption, letter.toUpperCase())).toEqual([letter, letter.toUpperCase()]);
  });

  it('a term without accents marks the accented word, keeping the accent and the case typed', () => {
    expect(marked('Ação de São Paulo', 'acao')).toEqual(['Ação']);
    expect(marked('AÇÃO', 'acao')).toEqual(['AÇÃO']);
    expect(marked('Muñoz', 'MUNOZ')).toEqual(['Muñoz']);
  });

  it('a term typed WITH accents marks the unaccented caption', () => {
    expect(marked('sao paulo', 'são')).toEqual(['sao']);
  });
});

describe('2. the typographic quotes a phone types (D-942)', () => {
  it('a curly apostrophe in the caption is marked by a term typed with the straight one', () => {
    expect(marked('o copo d’água', "d'agua")).toEqual(['d’água']);
    expect(marked('o copo d‘água', "d'agua")).toEqual(['d‘água']);
  });

  it('a straight apostrophe in the caption is marked by a term typed curly', () => {
    expect(marked("o copo d'água", 'd’agua')).toEqual(["d'água"]);
  });

  it('curly double quotes match straight ones and the other way round', () => {
    expect(marked('ele disse “oi” ontem', '"oi"')).toEqual(['“oi”']);
    expect(marked('ele disse "oi" ontem', '“oi”')).toEqual(['"oi"']);
  });

  it('foldChar maps the four quotes', () => {
    expect(foldChar('‘')).toBe("'");
    expect(foldChar('’')).toBe("'");
    expect(foldChar('“')).toBe('"');
    expect(foldChar('”')).toBe('"');
  });
});

describe('3. the divergence list: the database folds, the web does not, and nothing breaks', () => {
  // [caption character(s), what Postgres folds them to, as measured in 12.8-02]
  const DIVERGENCES: Array<[string, string, string]> = [
    ['german sharp s', 'Straße', 'strasse'],
    ['capital sharp s', 'STRAẞE', 'strasse'],
    ['ae ligature letter', 'cæsar', 'caesar'],
    ['oe ligature letter', 'cœur', 'coeur'],
    ['fi ligature', 'ﬁnal', 'final'],
    ['ffi ligature', 'oﬃce', 'office'],
    ['st ligature', 'ﬆop', 'stop'],
    ['o with stroke', 'Søren', 'soren'],
    ['l with stroke', 'Łódź', 'lodz'],
    ['d with stroke', 'Đorđe', 'dorde'],
    ['dotless i', 'ısı', 'isi'],
    ['ij ligature', 'ĳs', 'ijs'],
    ['fullwidth word', 'ｆｕｌｌ', 'full'],
    ['one half', '½ xícara', '1/2'],
  ];

  it.each(DIVERGENCES)(
    '%s: the term the database folds to finds no range here and never throws',
    (_name, caption, term) => {
      expect(() => highlightRanges(caption, term)).not.toThrow();
      expect(highlightRanges(caption, term)).toEqual([]);
    },
  );

  it('a divergent letter the member types is simply not found, never an error', () => {
    expect(highlightRanges('Straße', 'ß')).toEqual([{ start: 4, end: 5 }]);
    expect(highlightRanges('Strasse', 'ß')).toEqual([]);
  });
});

describe('4. the offset map', () => {
  it('maps the match back through an astral emoji before it, in UTF-16 offsets', () => {
    const caption = '😀 Gonçalves';
    const [range] = highlightRanges(caption, 'goncal') as HighlightRange[];
    expect(range).toEqual({ start: 3, end: 9 });
    expect(caption.slice(range?.start, range?.end)).toBe('Gonçal');
  });

  it('marks an emoji that is part of the match as one whole code point', () => {
    const caption = 'oi 😀 tchau';
    expect(marked(caption, '😀')).toEqual(['😀']);
    const [range] = highlightRanges(caption, 'oi 😀');
    expect(range).toEqual({ start: 0, end: 5 });
  });

  it('never splits a surrogate pair at either end', () => {
    for (const caption of ['😀a', 'a😀', '😀😀😀']) {
      for (const r of highlightRanges(caption, 'a')) {
        expect(caption.charCodeAt(r.start) & 0xfc00).not.toBe(0xdc00);
        expect(caption.charCodeAt(r.end) & 0xfc00).not.toBe(0xdc00);
      }
    }
  });

  it('marks a decomposed letter (e plus a combining mark) as one unit, mark included', () => {
    const caption = 'café aberto';
    const [range] = highlightRanges(caption, 'cafe');
    expect(caption.slice(range?.start, range?.end)).toBe('café');
    expect(marked('ão', 'ao')).toEqual(['ão']);
  });

  it('a fold that changes the length does not shift the next range', () => {
    // "İ" decomposes to I + a dot mark: one original code point, one folded character.
    const caption = 'İstanbul e istanbul';
    const ranges = highlightRanges(caption, 'istanbul');
    expect(ranges.map((r) => caption.slice(r.start, r.end))).toEqual(['İstanbul', 'istanbul']);
    // A precomposed letter that expands to base + mark and back keeps the later offsets exact.
    const accents = 'ção ção ção';
    expect(highlightRanges(accents, 'cao')).toEqual([
      { start: 0, end: 3 },
      { start: 4, end: 7 },
      { start: 8, end: 11 },
    ]);
  });
});

describe('5. the literals: %, _ and a backslash mean themselves', () => {
  it('a percent sign matches only a percent sign', () => {
    expect(marked('100% certo e 100 certo', '%')).toEqual(['%']);
    expect(marked('abc', '%')).toEqual([]);
    expect(marked('a%b e aXb', 'a%b')).toEqual(['a%b']);
  });

  it('an underscore matches only an underscore', () => {
    expect(marked('a_b e aXb', 'a_b')).toEqual(['a_b']);
    expect(marked('aXb', '_')).toEqual([]);
  });

  it('a backslash matches only a backslash', () => {
    expect(marked('a\\b e aXb', 'a\\b')).toEqual(['a\\b']);
    expect(marked('aXb', '\\')).toEqual([]);
  });

  it('regular-expression characters in the term are plain characters', () => {
    expect(marked('a.b e axb', 'a.b')).toEqual(['a.b']);
    expect(marked('(oi) e oi', '(oi)')).toEqual(['(oi)']);
    expect(marked('x*y', '*')).toEqual(['*']);
    expect(highlightRanges('abc', '[')).toEqual([]);
  });
});

describe('6. order, adjacency and non-overlap', () => {
  it('adjacent matches are separate ranges, left to right', () => {
    expect(highlightRanges('aaaa', 'aa')).toEqual([
      { start: 0, end: 2 },
      { start: 2, end: 4 },
    ]);
  });

  it('overlapping candidates are consumed left to right, never counted twice', () => {
    expect(highlightRanges('aaa', 'aa')).toEqual([{ start: 0, end: 2 }]);
  });

  it('repeated matches ascend, in the original case', () => {
    const caption = 'Gato, gato e GATO';
    const ranges = highlightRanges(caption, 'gato');
    expect(ranges.map((r) => caption.slice(r.start, r.end))).toEqual(['Gato', 'gato', 'GATO']);
    for (let i = 1; i < ranges.length; i += 1) {
      expect((ranges[i] as HighlightRange).start).toBeGreaterThanOrEqual(
        (ranges[i - 1] as HighlightRange).end,
      );
    }
  });
});

describe('7. empty and degenerate input', () => {
  it('an empty term gives none', () => {
    expect(highlightRanges('abc', '')).toEqual([]);
  });

  it('an empty caption gives none', () => {
    expect(highlightRanges('', 'abc')).toEqual([]);
  });

  it('a term longer than the caption gives none', () => {
    expect(highlightRanges('ab', 'abc')).toEqual([]);
  });

  it('a term made only of combining marks folds to nothing and gives none', () => {
    expect(highlightRanges('abc', '́̂̃')).toEqual([]);
  });

  it('a whole-caption match is one range over the whole caption', () => {
    expect(highlightRanges('Ção', 'cao')).toEqual([{ start: 0, end: 3 }]);
  });
});

describe('8. a catastrophic-looking term is just a string (T-12.8-08)', () => {
  it('(a+)+$ against 10,000 letters returns at once with no range', () => {
    const caption = 'a'.repeat(10_000);
    const started = performance.now();
    expect(highlightRanges(caption, '(a+)+$')).toEqual([]);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('a long term of a single letter against a long caption stays linear', () => {
    const caption = 'a'.repeat(10_000);
    const started = performance.now();
    expect(highlightRanges(caption, 'a'.repeat(80)).length).toBe(125);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe('9. HTML-looking text is just ranges over text (T-12.8-09)', () => {
  const HTML = '<img src=x onerror=alert(1)>';

  it('as the caption: the term finds its characters and no markup is produced', () => {
    const caption = `veja ${HTML} agora`;
    expect(marked(caption, 'onerror')).toEqual(['onerror']);
    expect(marked(caption, '<img')).toEqual(['<img']);
  });

  it('as the term: found literally, and absent from a caption without it', () => {
    expect(marked(`oi ${HTML}`, HTML)).toEqual([HTML]);
    expect(highlightRanges('oi', HTML)).toEqual([]);
  });

  it('the module holds no markup sink and no pattern built from a term', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('../ui/highlight.ts', import.meta.url), 'utf8');
    expect(source).not.toContain('dangerouslySetInnerHTML');
    expect(source).not.toMatch(/new RegExp|RegExp\(/);
    expect(source).not.toContain("from 'react'");
  });
});

describe('10. captionWindow (D-934, UI-D-931)', () => {
  const TRUNCATE = 100;

  /** A legend of words with a unique marker starting at `at`. */
  function legend(
    length: number,
    at: number,
    marker = 'ALVO',
  ): { text: string; ranges: HighlightRange[] } {
    const filler = 'palavra '.repeat(Math.ceil(length / 8)).slice(0, length);
    const text = `${filler.slice(0, at)}${marker}${filler.slice(at + marker.length)}`;
    return { text, ranges: highlightRanges(text, marker) };
  }

  it('no range: the feed own cut', () => {
    const { text } = legend(300, 0);
    expect(captionWindow(text, [], TRUNCATE)).toEqual({
      start: 0,
      end: 100,
      leading: false,
      truncated: true,
    });
  });

  it('a legend shorter than the cut: the whole legend, not truncated', () => {
    const text = 'um legenda curta com alvo';
    const ranges = highlightRanges(text, 'alvo');
    expect(captionWindow(text, ranges, TRUNCATE)).toEqual({
      start: 0,
      end: text.length,
      leading: false,
      truncated: false,
    });
  });

  it('a first match ending EXACTLY at 100 keeps the feed own cut', () => {
    const { text, ranges } = legend(300, 96); // ALVO at 96..100
    expect(ranges[0]).toEqual({ start: 96, end: 100 });
    expect(captionWindow(text, ranges, TRUNCATE)).toEqual({
      start: 0,
      end: 100,
      leading: false,
      truncated: true,
    });
  });

  it('a first match ending at 101 turns into the window', () => {
    const { text, ranges } = legend(300, 97); // ALVO at 97..101
    expect(ranges[0]).toEqual({ start: 97, end: 101 });
    const window = captionWindow(text, ranges, TRUNCATE);
    expect(window.leading).toBe(true);
    expect(window.start).toBeGreaterThan(0);
    expect(window.start).toBeLessThanOrEqual(97 - 30);
    expect(window.end).toBeGreaterThanOrEqual(101);
    expect(window.end - window.start).toBeGreaterThanOrEqual(TRUNCATE);
    expect(window.truncated).toBe(true);
  });

  it('a match that starts at 0 but ends after the cut: no leading, ends where the match ends', () => {
    const marker = 'x'.repeat(120);
    const text = `${marker} e mais um pouco de texto depois do alvo`;
    const ranges = highlightRanges(text, marker);
    const window = captionWindow(text, ranges, TRUNCATE);
    expect(window.start).toBe(0);
    expect(window.leading).toBe(false);
    expect(window.end).toBe(120);
    expect(window.truncated).toBe(true);
  });

  it('a match near the end of a long legend: the window reaches the end and is not truncated', () => {
    const { text, ranges } = legend(400, 390);
    const window = captionWindow(text, ranges, TRUNCATE);
    expect(window.end).toBe(text.length);
    expect(window.truncated).toBe(false);
    expect(window.leading).toBe(true);
    // the end is clamped to the legend, so the window is shorter than the cut by design
    expect(window.start).toBeLessThanOrEqual(390 - 30);
  });

  it('moves the start back to the word beginning when a space is within 15 characters', () => {
    // 'x' filler with one space at 140; the match starts at 190, so the raw start is 160, mid-word.
    const text = `${'x'.repeat(140)} ${'y'.repeat(49)} ALVO ${'z'.repeat(200)}`;
    const ranges = highlightRanges(text, 'alvo');
    expect(ranges[0]).toEqual({ start: 191, end: 195 });
    // raw start 161 sits inside the word of y's (space at 141 is 20 back: too far) => a hard cut
    const hard = captionWindow(text, ranges, TRUNCATE);
    expect(hard.start).toBe(161);
    // now a space 10 back from the raw start: the start lands just after it
    const near = `${'x'.repeat(150)} ${'y'.repeat(9)}${'w'.repeat(30)} ALVO ${'z'.repeat(200)}`;
    const nearRanges = highlightRanges(near, 'alvo');
    const first = (nearRanges[0] as HighlightRange).start; // 150 + 1 + 39 + 1 = 191
    expect(first).toBe(191);
    const moved = captionWindow(near, nearRanges, TRUNCATE);
    expect(moved.start).toBe(151); // right after the space at 150: 10 back from the raw start 161
    expect(near[moved.start - 1]).toBe(' ');
    expect(moved.leading).toBe(true);
  });

  it('a hard cut when no space is within 15 characters back', () => {
    const text = `${'x'.repeat(300)}ALVO${'z'.repeat(50)}`;
    const ranges = highlightRanges(text, 'alvo');
    const window = captionWindow(text, ranges, TRUNCATE);
    expect(window.start).toBe(300 - 30);
    expect(window.end).toBeGreaterThanOrEqual(304);
  });

  it('the lead is about 30 characters before the match', () => {
    const { text, ranges } = legend(500, 250);
    const window = captionWindow(text, ranges, TRUNCATE);
    const lead = 250 - window.start;
    expect(lead).toBeGreaterThanOrEqual(30);
    expect(lead).toBeLessThanOrEqual(30 + 15);
  });

  it('the window never opens on a gap', () => {
    const text = `${'x'.repeat(200)} ${' '.repeat(5)}${'y'.repeat(20)}ALVO${'z'.repeat(100)}`;
    // raw start lands in the run of spaces: it moves forward to the first letter after them
    const ranges = highlightRanges(text, 'alvo');
    const window = captionWindow(text, ranges, TRUNCATE);
    expect(text[window.start]).not.toBe(' ');
  });

  it('a start that would split a surrogate pair moves back one', () => {
    // The emoji sits at 271..272 and the match at 302, so the raw start (302 - 30 = 272) is the
    // emoji's low surrogate: the window opens on the whole emoji instead.
    const text = `${'x'.repeat(271)}😀${'x'.repeat(29)}ALVO${'z'.repeat(100)}`;
    const ranges = highlightRanges(text, 'alvo');
    expect((ranges[0] as HighlightRange).start).toBe(302);
    const window = captionWindow(text, ranges, TRUNCATE);
    expect(window.start).toBe(271);
    expect(text.codePointAt(window.start)).toBe(0x1f600);
  });

  it('an end that would split a surrogate pair moves forward one', () => {
    // The window opens at 170 and runs 100 characters, so its raw end is 270: the emoji at 269..270
    // would be cut in two, and the window takes the whole emoji.
    const text = `${'x'.repeat(200)}ALVO${'x'.repeat(65)}😀${'x'.repeat(50)}`;
    const ranges = highlightRanges(text, 'alvo');
    expect(text.codePointAt(269)).toBe(0x1f600);
    const window = captionWindow(text, ranges, TRUNCATE);
    expect(window.start).toBe(170);
    expect(window.end).toBe(271);
    expect(window.truncated).toBe(true);
  });
});
