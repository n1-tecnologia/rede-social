import { expect, type Locator, type Page, type TestInfo, test } from '@playwright/test';
import { FEED_SEARCH_MAX_CHARS, FEED_SEARCH_MIN_CHARS } from '@rede-social/module-feed/contracts';
import feedMessages from '../messages/pt-BR/feed.json' with { type: 'json' };
import { hosts, login, SEED_PASSWORD, seededFeed, users } from './fixtures';
import { untilHydrated } from './hydration';

/** The catalog is the source of copy (UI-SPEC Copywriting Contract): never a literal in a spec. */
const F = feedMessages.feed;
const S = F.search;

/**
 * 12.8-11 (SRCH-21, SRCH-23 to SRCH-28; D-936, D-939; UI-D-922, UI-D-925, UI-D-926): the lupa in the
 * top bar and the `/busca` page, driven for real on a phone viewport.
 *
 * `mobile-chromium` (an iPhone 14 preset, a coarse pointer) is the project that matters: the lupa is a
 * slot of the phone's top bar and the keyboard rules (Enter closes it) are a phone rule. A case that
 * only holds on the desktop chrome skips on the phone, and the other way round, each with its reason.
 *
 * It reads the SEEDED posts and writes nothing: no admin helper, no post creation, no reseed. Every
 * word the spec types comes from a seeded caption (`seededFeed`), never from a literal, and every
 * sentence it asserts is read from the catalog, so a copy drift fails here.
 *
 * `serviceWorkers: 'block'` is the 03-05 lesson: a registered worker can answer a navigation from its
 * own cache, and a spec that asserts what the SERVER rendered would then assert what a previous run
 * left behind.
 */
test.use({ serviceWorkers: 'block' });

/** A word of a seeded caption, without its punctuation. */
function wordOf(caption: string, index: number): string {
  const word = caption.split(' ')[index];
  if (!word) throw new Error(`the seeded caption has no word at ${index}`);
  return word.replace(/[^\p{L}\p{N}-]/gu, '');
}

/**
 * The word of the NEWEST seeded post ("... Levem água e um caderno.": its last word), a word that is
 * in one seeded post and not in the oldest one.
 */
const WORD = wordOf(seededFeed.newest, seededFeed.newest.split(' ').length - 1);
/** A word of the OLDEST seeded post ("... a primeira publicação ..."), absent from the newest. */
const OTHER_WORD = wordOf(seededFeed.oldest, 4);
/** Fewer characters than the contract's minimum: the page shows the hint and writes nothing. */
const SHORT_TERM = WORD.slice(0, FEED_SEARCH_MIN_CHARS - 1);
/** A term nobody wrote, as long as the contract allows and with no break opportunity. */
const LONG_TERM = 'z'.repeat(FEED_SEARCH_MAX_CHARS);

/** Case and accent folding, the way the API matches a term. */
function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** The search field (`SearchBar`, id fixed by the surface), named by the catalog. */
function field(page: Page): Locator {
  return page.locator('#busca-campo');
}

/** The hint under the field (UI-D-926). */
function hint(page: Page): Locator {
  return page.locator('#busca-dica');
}

/** The polite status region the page writes only when a read settles (UI-D-926 rule 4, UI-D-934). */
function status(page: Page): Locator {
  return page.locator('main [role="status"][aria-atomic="true"].sr-only');
}

/** The body while a read is in flight: the skeleton takes the whole results region (UI-D-926 rule 3). */
function skeleton(page: Page): Locator {
  return page.locator('[data-search-results][aria-busy="true"]');
}

/** The cards of the results: the feed's own post cards inside the results region of the page. */
function resultCards(page: Page): Locator {
  return page.locator('[data-search-results]').getByRole('article');
}

/** The lupa of the phone's top bar: the registry slot of the feed module, named by the catalog. */
function lupa(page: Page): Locator {
  return page.locator('header[data-shell-topbar] a[data-slot="feed"]');
}

/** `/busca?q=` plus the term, the URL the page writes (the term is percent-encoded). */
function searchPath(term: string): string {
  return `/busca?q=${encodeURIComponent(term)}`;
}

/** The phone project: the lupa is a slot of the phone's top bar and Enter closing the keyboard is a phone rule. */
function onlyPhone(testInfo: TestInfo): void {
  test.skip(
    testInfo.project.name !== 'mobile-chromium',
    'the lupa is a slot of the phone top bar; this case drives it with a touch viewport',
  );
}

test.describe('12.8-11 — the lupa and the search page on a phone', () => {
  /** Signs in as the demo member and opens `/busca` (optionally with a term) once React owns the field. */
  async function openSearch(page: Page, term?: string): Promise<void> {
    await login(page, users.demoMember, SEED_PASSWORD, hosts.demo);
    await page.goto(`${hosts.demo}${term ? searchPath(term) : '/busca'}`);
    await untilHydrated(field(page));
  }

  test('SRCH-23, SRCH-24 (tracer): from the lupa in the top bar to the posts that contain the word, marked, in the feed cards', async ({
    page,
  }, testInfo) => {
    onlyPhone(testInfo);
    await login(page, users.demoMember, SEED_PASSWORD, hosts.demo);

    const bar = lupa(page);
    await expect(bar).toHaveAccessibleName(F.nav);
    await untilHydrated(bar);
    await bar.click();

    // The page opens with the field focused and the hint as the only body text (UI-D-925, UI-D-926).
    await expect(page).toHaveURL(/\/busca$/);
    await expect(lupa(page)).toHaveAttribute('aria-current', 'page');
    await expect(field(page)).toBeFocused();
    await untilHydrated(field(page));
    await expect(hint(page)).toBeVisible();
    await expect(hint(page)).toHaveText(S.hint);
    await expect(resultCards(page)).toHaveCount(0);

    // The word of one seeded caption; after the 300 ms pause the URL carries it.
    await field(page).fill(WORD);
    await expect(page).toHaveURL(`${hosts.demo}${searchPath(WORD)}`);

    // The posts that contain it, in the feed's own cards, with the word inside a `mark`, and no card
    // that lacks it.
    await expect(resultCards(page).first()).toBeVisible();
    const texts = await resultCards(page).allInnerTexts();
    expect(texts.length).toBeGreaterThan(0);
    for (const text of texts) expect(fold(text)).toContain(fold(WORD));
    const marks = resultCards(page).locator('mark');
    expect(await marks.count()).toBeGreaterThan(0);
    expect(fold(await marks.first().innerText())).toContain(fold(WORD));
    await expect(resultCards(page).filter({ hasText: seededFeed.oldest })).toHaveCount(0);
    // Arriving results never move focus (UI-D-934).
    await expect(field(page)).toBeFocused();
  });

  test('EDGE-SRCH-21 (ordering): on the phone the lupa sits immediately before Notificações in the top bar', async ({
    page,
  }, testInfo) => {
    onlyPhone(testInfo);
    await login(page, users.demoMember, SEED_PASSWORD, hosts.demo);
    const keys = await page
      .locator('header[data-shell-topbar] a[data-slot]')
      .evaluateAll((links) => links.map((a) => a.getAttribute('data-slot')));
    const at = keys.indexOf('feed');
    expect(at).toBeGreaterThanOrEqual(0);
    expect(keys[at + 1]).toBe('notifications');
  });

  test('SRCH-24, UI-D-926 rule 2: a two-letter term leaves the URL at /busca and shows only the hint, no skeleton and no card', async ({
    page,
  }, testInfo) => {
    onlyPhone(testInfo);
    await openSearch(page);

    await field(page).fill(SHORT_TERM);
    // A negative: wait longer than the 300 ms pause, so a write that would happen has happened.
    await page.waitForTimeout(700);
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe('/busca');
    await expect(hint(page)).toBeVisible();
    await expect(skeleton(page)).toHaveCount(0);
    await expect(resultCards(page)).toHaveCount(0);
  });

  test('SRCH-26, UI-D-932: a term nobody wrote shows the empty card naming it in curly quotes, wrapped inside the card at 390 and 320 px, with no button', async ({
    page,
  }, testInfo) => {
    onlyPhone(testInfo);
    await openSearch(page);

    await field(page).fill(LONG_TERM);
    await expect(page).toHaveURL(`${hosts.demo}${searchPath(LONG_TERM)}`);
    const title = page.getByRole('heading', {
      name: S.empty.title.replace('{term}', LONG_TERM),
      exact: true,
    });
    await expect(title).toBeVisible();
    await expect(page.locator('[data-search-results] button')).toHaveCount(0);

    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      const measure = await title.evaluate((el) => {
        const card = el.parentElement?.parentElement;
        if (!card) throw new Error('the empty title has no card around it');
        const root = document.querySelector('main.app-scroll');
        return {
          title: el.getBoundingClientRect().width,
          card: card.getBoundingClientRect().width,
          pageScroll: document.documentElement.scrollWidth,
          pageClient: document.documentElement.clientWidth,
          rootScroll: root?.scrollWidth ?? 0,
          rootClient: root?.clientWidth ?? 0,
        };
      });
      // The rendered width is the proof of `break-words max-w-full` a unit test cannot give.
      expect(measure.title, `the title box at ${width}px`).toBeLessThanOrEqual(measure.card + 0.5);
      expect(measure.pageScroll, `the page at ${width}px`).toBeLessThanOrEqual(measure.pageClient);
      expect(measure.rootScroll, `the scroll root at ${width}px`).toBeLessThanOrEqual(
        measure.rootClient,
      );
    }
  });

  test('SRCH-27, UI-D-925: Enter submits at once and closes the keyboard (the field loses focus on a coarse pointer)', async ({
    page,
  }, testInfo) => {
    onlyPhone(testInfo);
    await openSearch(page);

    const requested: number[] = [];
    page.on('request', (request) => {
      if (request.url().includes(`/busca?q=${encodeURIComponent(WORD)}`)) {
        requested.push(Date.now());
      }
    });
    const typedAt = Date.now();
    await field(page).fill(WORD);
    await field(page).press('Enter');
    await expect(page).toHaveURL(`${hosts.demo}${searchPath(WORD)}`);
    // A read the 300 ms pause started would leave no earlier than 300 ms after the typing; Enter's
    // leaves at once. (Under a loaded machine this bound is the first thing to suspect: `uptime`.)
    expect(requested.length).toBeGreaterThan(0);
    expect((requested[0] ?? Number.POSITIVE_INFINITY) - typedAt).toBeLessThan(300);
    await expect(field(page)).not.toBeFocused();
    await expect(resultCards(page).first()).toBeVisible();
  });

  test('SRCH-27, UI-D-925: the clear control empties the field, returns focus to it, drops the term from the URL and restores the hint', async ({
    page,
  }, testInfo) => {
    onlyPhone(testInfo);
    await openSearch(page);

    await field(page).fill(WORD);
    await expect(resultCards(page).first()).toBeVisible();
    await field(page).blur();
    await page.getByRole('button', { name: S.field.clear, exact: true }).click();

    await expect(field(page)).toHaveValue('');
    await expect(field(page)).toBeFocused();
    await expect(hint(page)).toBeVisible();
    await expect(page).toHaveURL(`${hosts.demo}/busca`);
    await expect(resultCards(page)).toHaveCount(0);
  });

  test('SRCH-26, UI-D-928: a result opens its post from the comment control and the browser back control returns to the same results with an unfocused field; a card is not a link as a whole', async ({
    page,
  }, testInfo) => {
    onlyPhone(testInfo);
    await openSearch(page);

    await field(page).fill(WORD);
    await expect(page).toHaveURL(`${hosts.demo}${searchPath(WORD)}`);
    const first = resultCards(page).first();
    await expect(first).toBeVisible();
    const before = await resultCards(page).count();

    // The card is not a link as a whole: no anchor to the post page inside it.
    await expect(first.locator('a[href^="/post/"]')).toHaveCount(0);
    const comment = first.getByRole('button', { name: F.actions.comment, exact: true });
    await untilHydrated(comment);
    await comment.click();
    await expect(page).toHaveURL(/\/post\/[^/?]+$/);

    await page.goBack();
    await expect(page).toHaveURL(`${hosts.demo}${searchPath(WORD)}`);
    await expect(resultCards(page)).toHaveCount(before);
    await expect(resultCards(page).filter({ hasText: seededFeed.newest })).toHaveCount(1);
    await expect(field(page)).toHaveValue(WORD);
    await expect(field(page)).not.toBeFocused();
  });

  test('SRCH-23 (EDGE-SRCH-23): a link shared as /busca?q=<word> opened after login renders the results on first paint, without typing', async ({
    page,
  }, testInfo) => {
    onlyPhone(testInfo);
    await openSearch(page, WORD);

    await expect(page).toHaveURL(`${hosts.demo}${searchPath(WORD)}`);
    await expect(resultCards(page).first()).toBeVisible();
    await expect(field(page)).toHaveValue(WORD);
    await expect(field(page)).not.toBeFocused();
    await expect(resultCards(page).locator('mark').first()).toBeVisible();
    await expect(resultCards(page).filter({ hasText: seededFeed.oldest })).toHaveCount(0);
  });

  test('UI-D-926 (stale): changing the term while the first read is held never shows the old term cards once the new term settles', async ({
    page,
  }, testInfo) => {
    onlyPhone(testInfo);
    await openSearch(page);

    // Holds ONLY the first term's read, so its answer can arrive late.
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(
      (url) => url.pathname === '/busca' && url.searchParams.get('q') === WORD,
      async (route) => {
        await gate;
        await route.continue();
      },
    );

    await field(page).fill(WORD);
    await expect(skeleton(page)).toBeVisible();
    await field(page).fill(OTHER_WORD);
    // The second pause has passed and the second term is written; now the first answer may arrive.
    await page.waitForTimeout(700);
    release();

    await expect(page).toHaveURL(`${hosts.demo}${searchPath(OTHER_WORD)}`);
    await expect(resultCards(page).first()).toBeVisible();
    // A negative: give a late answer the time it would need to land.
    await page.waitForTimeout(700);
    const texts = await resultCards(page).allInnerTexts();
    expect(texts.length).toBeGreaterThan(0);
    for (const text of texts) {
      expect(fold(text)).toContain(fold(OTHER_WORD));
      expect(fold(text)).not.toContain(fold(WORD));
    }
    await expect(field(page)).toHaveValue(OTHER_WORD);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });

  test('UI-D-926, UI-D-934 (status): the status region is empty before a read settles, holds a sentence once it settles, keeps it while the next read is in flight and is cleared under three characters, where the hint shows at once', async ({
    page,
  }, testInfo) => {
    onlyPhone(testInfo);
    await openSearch(page);
    await expect(status(page)).toHaveText('');

    await field(page).fill(WORD);
    await expect(resultCards(page).first()).toBeVisible();
    await expect(status(page)).toHaveText(/\S/);
    const settled = (await status(page).textContent()) ?? '';
    expect(settled).toContain(WORD);

    // The next read is held in flight: the skeleton is up and the sentence has not moved.
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(
      (url) => url.pathname === '/busca' && url.searchParams.get('q') === OTHER_WORD,
      async (route) => {
        await gate;
        await route.continue();
      },
    );
    await field(page).fill(OTHER_WORD);
    await expect(skeleton(page)).toBeVisible();
    await expect(status(page)).toHaveText(settled);
    release();
    await expect(resultCards(page).first()).toBeVisible();
    await expect(status(page)).toContainText(OTHER_WORD);
    await page.unrouteAll({ behavior: 'ignoreErrors' });

    // Erased to two characters: the hint at once (before the pause) and the status cleared.
    await field(page).fill(SHORT_TERM);
    await expect(hint(page)).toBeVisible({ timeout: 250 });
    await expect(status(page)).toHaveText('', { timeout: 250 });
  });

  test('UI-D-934 (keyboard walk): from the field, Tab visits the clear control, the first card author link, its menu, the legend "mais" when cut, media, like, comment, share and the comment count, in that order', async ({
    page,
  }, testInfo) => {
    onlyPhone(testInfo);
    await openSearch(page);

    await field(page).fill(WORD);
    await expect(resultCards(page).first()).toBeVisible();
    await expect(field(page)).toBeFocused();

    type Stop =
      | 'clear'
      | 'author'
      | 'menu'
      | 'more'
      | 'like'
      | 'comment'
      | 'share'
      | 'count'
      | 'other';
    const classify = (probe: {
      tag: string;
      href: string | null;
      name: string;
      inMeta: boolean;
    }): Stop => {
      if (probe.name === S.field.clear) return 'clear';
      if (probe.tag === 'A' && probe.href?.startsWith('/membros/')) return 'author';
      if (probe.name === F.actions.more) return 'menu';
      if (probe.name === F.caption.more) return 'more';
      if (probe.name === F.actions.like || probe.name === F.actions.unlike) return 'like';
      if (probe.name === F.actions.comment) return 'comment';
      if (probe.name === F.actions.share) return 'share';
      if (probe.tag === 'BUTTON' && probe.inMeta) return 'count';
      return 'other';
    };

    const seen: Stop[] = [];
    for (let press = 0; press < 14; press += 1) {
      await page.keyboard.press('Tab');
      const probe = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        return {
          tag: el?.tagName ?? '',
          href: el?.getAttribute('href') ?? null,
          name: el?.getAttribute('aria-label') ?? el?.textContent?.trim() ?? '',
          inMeta: Boolean(el?.closest('[data-post-meta]')),
        };
      });
      const stop = classify(probe);
      seen.push(stop);
      if (stop === 'count') break;
    }

    // What a card of the seeded post has: the legend "mais" only when it is cut (a short seeded
    // caption is not), and "other" stops only where the media sit (between the menu and the like).
    const order: readonly Stop[] = [
      'clear',
      'author',
      'menu',
      'more',
      'like',
      'comment',
      'share',
      'count',
    ];
    const named: Stop[] = seen.filter((stop) => stop !== 'other');
    expect(named).toEqual(order.filter((stop) => named.includes(stop)));
    for (const required of [
      'clear',
      'author',
      'menu',
      'like',
      'comment',
      'share',
      'count',
    ] as const) {
      expect(named, `the walk reached ${required}`).toContain(required);
    }
    const firstLike = seen.indexOf('like');
    const lastMenu = Math.max(seen.indexOf('menu'), seen.indexOf('more'));
    seen.forEach((stop, at) => {
      if (stop === 'other') {
        expect(
          at,
          'an unnamed stop sits between the menu and the like (the media)',
        ).toBeGreaterThan(lastMenu);
        expect(at).toBeLessThan(firstLike);
      }
    });
  });
});

test.describe('12.8-11 — the lupa in the desktop header', () => {
  test('D-939, UI-D-923: the desktop header shortcuts list the lupa immediately before Notificações, with no title and no tooltip', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', 'the shortcuts are the desktop chrome');
    await login(page, users.demoMember, SEED_PASSWORD, hosts.demo);

    const shortcuts = page.locator('header[data-shell-header] [data-shell-shortcuts]');
    const keys = await shortcuts
      .locator('a[data-slot]')
      .evaluateAll((links) => links.map((a) => a.getAttribute('data-slot')));
    const at = keys.indexOf('feed');
    expect(at).toBeGreaterThanOrEqual(0);
    expect(keys[at + 1]).toBe('notifications');

    const bar = shortcuts.locator('a[data-slot="feed"]');
    await expect(bar).toHaveAccessibleName(F.nav);
    await expect(bar).not.toHaveAttribute('title', /.*/);
    await bar.hover();
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    // The rail has no row for it.
    await expect(page.locator('[data-shell-nav="rail"] a[data-slot="feed"]')).toHaveCount(0);

    await untilHydrated(bar);
    await bar.click();
    await expect(page).toHaveURL(`${hosts.demo}/busca`);
    await expect(shortcuts.locator('a[data-slot="feed"]')).toHaveAttribute('aria-current', 'page');
  });
});
