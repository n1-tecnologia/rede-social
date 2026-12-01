import { expect, type Locator, type Page, type TestInfo, test } from '@playwright/test';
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

/** Case and accent folding, the way the API matches a term. */
function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** The search field (`SearchBar`, id fixed by the surface), named by the catalog. */
function field(page: Page): Locator {
  return page.locator('#busca-campo');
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
    await expect(page.locator('#busca-dica')).toBeVisible();
    await expect(page.locator('#busca-dica')).toHaveText(S.hint);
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
    expect(fold((await marks.first().innerText()) ?? '')).toContain(fold(WORD));
    await expect(resultCards(page).filter({ hasText: seededFeed.oldest })).toHaveCount(0);
    // Arriving results never move focus (UI-D-934).
    await expect(field(page)).toBeFocused();
  });
});
