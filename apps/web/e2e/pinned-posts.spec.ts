import { expect, type Page, test } from '@playwright/test';
import feedMessages from '../messages/pt-BR/feed.json' with { type: 'json' };
import profileMessages from '../messages/pt-BR/profile.json' with { type: 'json' };
import {
  closeAdmin,
  createFeedPostAs,
  createMember,
  createVideoPostAs,
  deleteReelsFixtures,
  deleteUserByEmail,
  membershipIdFor,
  setMemberDisplayName,
} from './admin';
import { hosts, isRemote, login, SEED_PASSWORD, users } from './fixtures';
import {
  closeSocialAdmin,
  deleteFollowsOfPrefix,
  followMember,
  markAsMemberPost,
} from './social-admin';

/**
 * Phase 12.7 - pin posts on the author's own profile, end to end on a phone (plan 12.7-08; PIN-19,
 * PIN-21, PIN-22, PIN-26; D-911, D-916, D-918, D-919, D-922; UIC-22).
 *
 * Run on the phone project only (the iPhone 14 preset): the geometry under test is the phone's.
 * Every string the spec asserts is read from the pt-BR catalogs (`feed.json`, `profile.json`); there
 * is no pt-BR sentence in this file, so a copy change never breaks it and the literal guard passes.
 *
 * **Seed.** `rede-lab` has `social` ON. Every member and post this spec writes carries the `fixar-`
 * e-mail prefix and the `Teste fixar` caption prefix and goes in `afterAll` (the pin is a column of
 * the post, so removing the posts removes the pins). Posts are written through the admin connection
 * and stamped as MEMBER posts (`visibility = 'followers'`, D-473), the audience the profile grid reads.
 * Plan 12.7-07 added no seeded user; nothing here touches the seed.
 *
 * **Owner rows (nothing here asserts them).** The full visual judgement over photographs, under every
 * brand preset and at 2,000 characters (UIC-23..UIC-25), a real phone on a real tenant host, the one
 * scroll after a write over a tall grid, and VoiceOver / TalkBack reading the pinned tile are the
 * owner's ledger rows.
 *
 * `serviceWorkers: 'block'` (the 03-05 lesson): a registered worker could answer a navigation from its
 * own cache instead of the server.
 */

test.skip(
  isRemote,
  'local stack only (members and posts are written through the admin connection)',
);
test.skip(({ isMobile }) => !isMobile, 'the pin row and the pinned tile are measured on a phone');
test.use({ serviceWorkers: 'block' });

/** The catalog is the source of copy - never a literal in a spec. */
const F = feedMessages.feed;
const P = profileMessages.profile;

const PREFIX = 'Teste fixar';
const EMAIL_PREFIX = 'fixar-';
const LAB = 'rede-lab';
/** A per-run stamp so a crashed earlier run can never collide with this one. */
const RUN = Date.now().toString(36);

const email = (who: string) => `${EMAIL_PREFIX}${who}-${RUN}@rede-lab.local`;

/** A catalog `select` message read for one key: `{kind, select, text {texto} ...}` -> the text branch. */
function icuSelect(message: string, key: string): string {
  const match = message.match(new RegExp(`\\b${key} \\{([^}]*)\\}`));
  if (!match) throw new Error(`no ${key} branch in: ${message}`);
  return match[1] ?? '';
}

/** A catalog `plural` message with `one` and `other` branches read for one number (`#` is the number). */
function icuPlural(message: string, count: number): string {
  const match = message.match(/plural, one \{([^}]*)\} other \{([^}]*)\}/);
  if (!match) throw new Error(`not a plural message: ${message}`);
  return ((count === 1 ? match[1] : match[2]) ?? '').replaceAll('#', String(count));
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** What the pinned tile's accessible name starts with: `namePinned` for one kind and author name. */
function pinnedNameHead(authorName: string, kind: string): string {
  return P.grid.tile.namePinned
    .replace('{name}', authorName)
    .replace('{kind}', icuSelect(P.grid.tile.kind, kind));
}

/** What `namePinned` adds after the kind (and what an unpinned tile's name must never carry). */
const PINNED_SUFFIX = P.grid.tile.namePinned.split('{kind}')[1] ?? '';

const tiles = (page: Page) => page.getByTestId('profile-post-tile');
const pinChips = (page: Page) => page.getByTestId('profile-post-tile-pin-chip');
const postCard = (page: Page, postId: string) => page.locator(`[data-post-id="${postId}"]`);
/** The sheet of the post menu (a bottom sheet with the dialog role). */
const sheet = (page: Page) => page.getByRole('dialog');
/** The pin row, by the hook the row carries (its wording flips between the two catalog strings). */
const pinRow = (page: Page) => sheet(page).locator('[data-pin-row="true"]');
/** A notice (toast) with the catalog's sentence in it. */
const notice = (page: Page, sentence: string) =>
  page.getByRole('status').filter({ hasText: sentence });

/** Opens the post's own menu from the card on its page (or in a feed) and waits for the sheet. */
async function openMenu(page: Page, postId: string): Promise<void> {
  await postCard(page, postId).getByRole('button', { name: F.actions.more, exact: true }).click();
  await expect(sheet(page)).toBeVisible();
}

/** The post page of `postId`, with the card on screen. */
async function openPost(page: Page, postId: string): Promise<void> {
  await page.goto(`${hosts.lab}/post/${postId}`);
  await expect(postCard(page, postId)).toBeVisible();
}

/** Pins a post the way the author does: its page, its menu, the row, the success notice. */
async function pinFromPage(page: Page, postId: string): Promise<void> {
  await openPost(page, postId);
  await openMenu(page, postId);
  await expect(pinRow(page)).toContainText(F.menu.pin);
  await pinRow(page).click();
  await expect(notice(page, F.pin.pinned)).toBeVisible();
  await expect(sheet(page)).toBeHidden();
}

/** The post page of a post the viewer does NOT own: the menu opens and carries no pin row at all. */
async function expectNoPinRowOnPage(page: Page, postId: string): Promise<void> {
  await openPost(page, postId);
  await openMenu(page, postId);
  await expect(page.locator('[data-pin-row]')).toHaveCount(0);
  await expect(sheet(page).getByRole('button', { name: F.menu.pin })).toHaveCount(0);
  await expect(sheet(page).getByRole('button', { name: F.menu.unpin })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toBeHidden();
}

/** The post page's back control, a link or a button depending on the history. */
const backControl = (page: Page) =>
  page
    .getByRole('link', { name: F.post.back })
    .or(page.getByRole('button', { name: F.post.back }))
    .first();

/** One member post stamped as a member post (the audience the profile grid reads). */
async function memberPost(who: string, caption: string): Promise<string> {
  const id = await createFeedPostAs(who, LAB, caption);
  await markAsMemberPost(id);
  return id;
}

/** A ready video member post. */
async function memberVideoPost(who: string, caption: string): Promise<string> {
  const { postId } = await createVideoPostAs(who, LAB, caption);
  await markAsMemberPost(postId);
  return postId;
}

test.describe('pinned posts', () => {
  const AUTHOR = email('autor');
  const AUTHOR_NAME = `${PREFIX} Autor`;
  /** Case 2: a text post, a ready video post and a plain third post. */
  const ORDERER = email('ordem');
  const ORDERER_NAME = `${PREFIX} Ordem`;
  /** Case 3: four posts, three of them pinned before the fourth is tried. */
  const LIMITER = email('limite');
  const LIMITER_NAME = `${PREFIX} Limite`;
  /** Case 4: two posts, the older one pinned then unpinned. */
  const UNPINNER = email('desafixa');
  const UNPINNER_NAME = `${PREFIX} Desafixa`;
  /** Case 5: the author a follower and an administrator look at. */
  const SHOWN = email('vitrine');
  const SHOWN_NAME = `${PREFIX} Vitrine`;
  const FOLLOWER = email('seguidor');
  /** Case 6: the author whose Explorar menu and tile are inspected. */
  const FEEDER = email('explorar');
  const FEEDER_NAME = `${PREFIX} Explorar`;
  /** Case 7: three pinned tiles in the first row, measured at two widths. */
  const MEASURED = email('medida');
  const MEASURED_NAME = `${PREFIX} Medida`;
  const EVERYONE = [AUTHOR, ORDERER, LIMITER, UNPINNER, SHOWN, FOLLOWER, FEEDER, MEASURED];

  let authorOlderId = '';
  let ordererText = '';
  let ordererVideo = '';
  let ordererPlain = '';
  let limiterPosts: string[] = [];
  let unpinnerOlder = '';
  let unpinnerNewer = '';
  let shownId = '';
  let shownPosts: string[] = [];
  let feederPost = '';
  let measuredText = '';
  let measuredLong = '';
  let measuredVideo = '';

  test.beforeAll(async () => {
    test.setTimeout(180_000);
    for (const who of EVERYONE) await createMember(who, SEED_PASSWORD, LAB, 'member');
    for (const [who, name] of [
      [AUTHOR, AUTHOR_NAME],
      [ORDERER, ORDERER_NAME],
      [LIMITER, LIMITER_NAME],
      [UNPINNER, UNPINNER_NAME],
      [SHOWN, SHOWN_NAME],
      [FEEDER, FEEDER_NAME],
      [MEASURED, MEASURED_NAME],
    ] as const) {
      await setMemberDisplayName(who, LAB, name);
    }

    // Case 1: two member posts, the second newer: unpinned, the grid reads newest first, so the OLDER
    // one is the second tile until it is pinned.
    authorOlderId = await memberPost(AUTHOR, `${PREFIX} legenda antiga do autor ${RUN}`);
    await memberPost(AUTHOR, `${PREFIX} legenda nova do autor ${RUN}`);

    // Case 2: text, then video, then a plain one (unpinned order: plain, video, text).
    ordererText = await memberPost(ORDERER, `${PREFIX} texto da ordem ${RUN}`);
    ordererVideo = await memberVideoPost(ORDERER, `${PREFIX} video da ordem ${RUN}`);
    ordererPlain = await memberPost(ORDERER, `${PREFIX} simples da ordem ${RUN}`);

    // Case 3: four posts, oldest first.
    limiterPosts = [];
    for (const index of [1, 2, 3, 4]) {
      limiterPosts.push(await memberPost(LIMITER, `${PREFIX} limite ${index} ${RUN}`));
    }

    // Case 4: two posts, the older one is the one pinned.
    unpinnerOlder = await memberPost(UNPINNER, `${PREFIX} desafixa antiga ${RUN}`);
    unpinnerNewer = await memberPost(UNPINNER, `${PREFIX} desafixa nova ${RUN}`);

    // Case 5: three posts, two pinned by the author in the case, followed by FOLLOWER.
    shownId = await membershipIdFor(SHOWN, LAB);
    shownPosts = [];
    for (const index of [1, 2, 3]) {
      shownPosts.push(await memberPost(SHOWN, `${PREFIX} vitrine ${index} ${RUN}`));
    }
    await followMember(FOLLOWER, SHOWN, LAB);

    // Case 6: one post.
    feederPost = await memberPost(FEEDER, `${PREFIX} explorar unica ${RUN}`);

    // Case 7: a short text post, a text post with a long unbroken caption and a ready video.
    measuredText = await memberPost(MEASURED, `${PREFIX} medida curta ${RUN}`);
    measuredLong = await memberPost(MEASURED, `${PREFIX} ${'x'.repeat(240)}`);
    measuredVideo = await memberVideoPost(MEASURED, `${PREFIX} video medido ${RUN}`);
  });

  test.afterAll(async () => {
    await deleteFollowsOfPrefix(EMAIL_PREFIX);
    await deleteReelsFixtures(PREFIX);
    for (const who of EVERYONE) await deleteUserByEmail(who);
    await closeSocialAdmin();
    await closeAdmin();
  });

  test('1. an author pins their own post from its page and finds it first on the profile with the chip', async ({
    page,
  }) => {
    await login(page, AUTHOR, SEED_PASSWORD, hosts.lab);

    // Before: the newer post heads the grid, the older one is second and nothing is pinned.
    await page.goto(`${hosts.lab}/perfil`);
    await expect(tiles(page)).toHaveCount(2);
    await expect(pinChips(page)).toHaveCount(0);
    await expect(tiles(page).nth(1)).toHaveAttribute('href', `/post/${authorOlderId}`);

    // A tap on the older tile opens its page (the way an author really gets there).
    await tiles(page).nth(1).click();
    await expect(page).toHaveURL(new RegExp(`/post/${authorOlderId}$`));
    await expect(postCard(page, authorOlderId)).toBeVisible();

    // The menu: the pin row sits between the edit row and the copy-link row.
    await openMenu(page, authorOlderId);
    const edit = sheet(page).getByRole('link', { name: F.menu.edit });
    const copy = sheet(page).getByRole('button', { name: F.share.copyLink });
    await expect(pinRow(page)).toBeVisible();
    await expect(pinRow(page)).toContainText(F.menu.pin);
    const [editBox, pinBox, copyBox] = await Promise.all([
      edit.boundingBox(),
      pinRow(page).boundingBox(),
      copy.boundingBox(),
    ]);
    expect(editBox).not.toBeNull();
    expect(pinBox).not.toBeNull();
    expect(copyBox).not.toBeNull();
    expect(pinBox?.y ?? 0).toBeGreaterThan(editBox?.y ?? 0);
    expect(copyBox?.y ?? 0).toBeGreaterThan(pinBox?.y ?? 0);

    // The tap reaches the API and the success notice is the catalog's sentence.
    await pinRow(page).click();
    await expect(notice(page, F.pin.pinned)).toBeVisible();
    await expect(sheet(page)).toBeHidden();

    // Reopened, the same row now offers the opposite (D-912: the datum comes from the server).
    await openMenu(page, authorOlderId);
    await expect(pinRow(page)).toContainText(F.menu.unpin);
    await page.keyboard.press('Escape');
    await expect(sheet(page)).toBeHidden();

    // Back to the profile by the app's own navigation: the pinned post is the FIRST tile, with its
    // chip, and its accessible name says it is pinned.
    await backControl(page).click();
    await expect(page).toHaveURL(/\/perfil$/);
    await expect(tiles(page)).toHaveCount(2);
    const first = tiles(page).first();
    await expect(first).toHaveAttribute('href', `/post/${authorOlderId}`);
    await expect(first.getByTestId('profile-post-tile-pin-chip')).toBeVisible();
    await expect(pinChips(page)).toHaveCount(1);
    await expect(first).toHaveAccessibleName(
      new RegExp(`^${escapeRegExp(pinnedNameHead(AUTHOR_NAME, 'text'))}`),
    );
    // The other tile is unpinned: no chip and a name without the pinned wording.
    await expect(tiles(page).nth(1).getByTestId('profile-post-tile-pin-chip')).toHaveCount(0);
    await expect(tiles(page).nth(1)).not.toHaveAccessibleName(
      new RegExp(escapeRegExp(PINNED_SUFFIX)),
    );
  });

  test('2. two pins read most recently pinned first, a pinned video shows the pin chip and the play chip, one per corner', async ({
    page,
  }) => {
    await login(page, ORDERER, SEED_PASSWORD, hosts.lab);
    await pinFromPage(page, ordererText);
    await pinFromPage(page, ordererVideo);

    await page.goto(`${hosts.lab}/perfil`);
    await expect(tiles(page)).toHaveCount(3);
    // The video was pinned last, so it heads the grid; then the text post; the plain post is third.
    await expect(tiles(page).nth(0)).toHaveAttribute('href', `/post/${ordererVideo}`);
    await expect(tiles(page).nth(1)).toHaveAttribute('href', `/post/${ordererText}`);
    await expect(tiles(page).nth(2)).toHaveAttribute('href', `/post/${ordererPlain}`);
    await expect(pinChips(page)).toHaveCount(2);
    await expect(tiles(page).nth(0).getByTestId('profile-post-tile-pin-chip')).toBeVisible();
    await expect(tiles(page).nth(1).getByTestId('profile-post-tile-pin-chip')).toBeVisible();
    await expect(tiles(page).nth(2).getByTestId('profile-post-tile-pin-chip')).toHaveCount(0);

    // The video tile carries both chips, one per corner: pin on the left, play on the right.
    const video = tiles(page).nth(0);
    await expect(video).toHaveAttribute('data-kind', 'video');
    const tileBox = await video.boundingBox();
    const pinBox = await video.getByTestId('profile-post-tile-pin-chip').boundingBox();
    const playBox = await video.getByTestId('profile-post-tile-chip').boundingBox();
    expect(tileBox).not.toBeNull();
    expect(pinBox).not.toBeNull();
    expect(playBox).not.toBeNull();
    const middle = (tileBox?.x ?? 0) + (tileBox?.width ?? 0) / 2;
    expect((pinBox?.x ?? 0) + (pinBox?.width ?? 0)).toBeLessThan(middle);
    expect(playBox?.x ?? 0).toBeGreaterThan(middle);
    // Both sit in the top band.
    expect(pinBox?.y ?? 0).toBeLessThan((tileBox?.y ?? 0) + (tileBox?.height ?? 0) / 2);
    expect(playBox?.y ?? 0).toBeLessThan((tileBox?.y ?? 0) + (tileBox?.height ?? 0) / 2);
    // Only the pinned text tile has no play chip; the pinned video's name says it is pinned.
    await expect(tiles(page).nth(1).getByTestId('profile-post-tile-chip')).toHaveCount(0);
    await expect(video).toHaveAccessibleName(
      new RegExp(`^${escapeRegExp(pinnedNameHead(ORDERER_NAME, 'video'))}`),
    );
  });

  test('3. the fourth pin shows the limit notice with the server number and changes nothing', async ({
    page,
  }) => {
    await login(page, LIMITER, SEED_PASSWORD, hosts.lab);
    for (const id of limiterPosts.slice(0, 3)) await pinFromPage(page, id);

    const fourth = limiterPosts[3] ?? '';
    await openPost(page, fourth);
    await openMenu(page, fourth);
    await expect(pinRow(page)).toContainText(F.menu.pin);
    await pinRow(page).click();

    // The info notice is the catalog's plural sentence for the server's number, 3; the sheet closes.
    await expect(notice(page, icuPlural(F.pin.limit, 3))).toBeVisible();
    await expect(notice(page, F.pin.pinned)).toHaveCount(0);
    await expect(sheet(page)).toBeHidden();

    // Nothing changed: the row still offers to pin, and the profile still has exactly three pins.
    await openMenu(page, fourth);
    await expect(pinRow(page)).toContainText(F.menu.pin);
    await page.keyboard.press('Escape');
    await expect(sheet(page)).toBeHidden();

    await page.goto(`${hosts.lab}/perfil`);
    await expect(tiles(page)).toHaveCount(4);
    await expect(pinChips(page)).toHaveCount(3);
    await expect(tiles(page).nth(3)).toHaveAttribute('href', `/post/${fourth}`);
    await expect(tiles(page).nth(3).getByTestId('profile-post-tile-pin-chip')).toHaveCount(0);
  });

  test('4. an unpin returns the tile to its chronological place and removes the chip', async ({
    page,
  }) => {
    await login(page, UNPINNER, SEED_PASSWORD, hosts.lab);
    await pinFromPage(page, unpinnerOlder);

    await page.goto(`${hosts.lab}/perfil`);
    await expect(tiles(page).first()).toHaveAttribute('href', `/post/${unpinnerOlder}`);
    await expect(pinChips(page)).toHaveCount(1);

    await openPost(page, unpinnerOlder);
    await openMenu(page, unpinnerOlder);
    await expect(pinRow(page)).toContainText(F.menu.unpin);
    await pinRow(page).click();
    await expect(notice(page, F.pin.unpinned)).toBeVisible();
    await expect(sheet(page)).toBeHidden();

    // The row flipped back for the next tap.
    await openMenu(page, unpinnerOlder);
    await expect(pinRow(page)).toContainText(F.menu.pin);
    await page.keyboard.press('Escape');
    await expect(sheet(page)).toBeHidden();

    // Chronological again: the newer post first, no chip anywhere, no pinned wording in any name.
    await page.goto(`${hosts.lab}/perfil`);
    await expect(tiles(page)).toHaveCount(2);
    await expect(tiles(page).nth(0)).toHaveAttribute('href', `/post/${unpinnerNewer}`);
    await expect(tiles(page).nth(1)).toHaveAttribute('href', `/post/${unpinnerOlder}`);
    await expect(pinChips(page)).toHaveCount(0);
    await expect(tiles(page).nth(1)).not.toHaveAccessibleName(
      new RegExp(escapeRegExp(PINNED_SUFFIX)),
    );
  });

  test('5. a follower sees the pinned posts first with their chips and no pin row anywhere; the administrator no pin row either', async ({
    page,
  }) => {
    await login(page, SHOWN, SEED_PASSWORD, hosts.lab);
    await pinFromPage(page, shownPosts[0] ?? '');
    await pinFromPage(page, shownPosts[1] ?? '');

    // The follower: the pinned posts first (most recently pinned first), with their chips.
    await page.context().clearCookies();
    await login(page, FOLLOWER, SEED_PASSWORD, hosts.lab);
    await page.goto(`${hosts.lab}/membros/${shownId}`);
    await expect(tiles(page)).toHaveCount(3);
    await expect(tiles(page).nth(0)).toHaveAttribute('href', `/post/${shownPosts[1]}`);
    await expect(tiles(page).nth(1)).toHaveAttribute('href', `/post/${shownPosts[0]}`);
    await expect(tiles(page).nth(2)).toHaveAttribute('href', `/post/${shownPosts[2]}`);
    await expect(pinChips(page)).toHaveCount(2);
    await expect(tiles(page).nth(0).getByTestId('profile-post-tile-pin-chip')).toBeVisible();
    await expect(tiles(page).nth(1).getByTestId('profile-post-tile-pin-chip')).toBeVisible();
    await expect(tiles(page).nth(2).getByTestId('profile-post-tile-pin-chip')).toHaveCount(0);
    await expect(tiles(page).nth(0)).toHaveAccessibleName(
      new RegExp(`^${escapeRegExp(pinnedNameHead(SHOWN_NAME, 'text'))}`),
    );

    // On a pinned post's page the follower's menu has no pin row.
    await tiles(page).nth(0).click();
    await expect(page).toHaveURL(new RegExp(`/post/${shownPosts[1]}$`));
    await expect(postCard(page, shownPosts[1] ?? '')).toBeVisible();
    await expectNoPinRowOnPage(page, shownPosts[1] ?? '');

    // The administrator of the lab, on the author's own pinned post: no pin row either.
    await page.context().clearCookies();
    await login(page, users.labAdmin, SEED_PASSWORD, hosts.lab);
    await expectNoPinRowOnPage(page, shownPosts[1] ?? '');
  });

  test('6. the feed never offers the row, and a profile tile is one plain link', async ({
    page,
  }) => {
    await login(page, FEEDER, SEED_PASSWORD, hosts.lab);
    await pinFromPage(page, feederPost);

    // Explorar lists the author's own member post; its menu is the feed's: no pin row of any wording.
    await page.goto(`${hosts.lab}/inicio?aba=explorar`);
    await expect(postCard(page, feederPost)).toBeVisible();
    await openMenu(page, feederPost);
    await expect(sheet(page).getByRole('button', { name: F.menu.delete })).toBeVisible();
    await expect(page.locator('[data-pin-row]')).toHaveCount(0);
    await expect(sheet(page).getByRole('button', { name: F.menu.pin })).toHaveCount(0);
    await expect(sheet(page).getByRole('button', { name: F.menu.unpin })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(sheet(page)).toBeHidden();

    // On the profile the pinned tile is ONE link: no button, menu or popup trigger inside it.
    await page.goto(`${hosts.lab}/perfil`);
    await expect(tiles(page)).toHaveCount(1);
    const tile = tiles(page).first();
    expect(await tile.evaluate((node) => node.tagName)).toBe('A');
    await expect(tile).toHaveAttribute('href', `/post/${feederPost}`);
    await expect(tile.getByTestId('profile-post-tile-pin-chip')).toBeVisible();
    await expect(
      tile.locator('button, [role="button"], [role="menu"], [aria-haspopup], a'),
    ).toHaveCount(0);
  });

  test('7. UIC-22: at 320 and 390px each pin chip sits inside its tile, nothing scrolls sideways and a pinned text tile clears the chip band', async ({
    page,
  }) => {
    await login(page, MEASURED, SEED_PASSWORD, hosts.lab);
    // Pinned in this order the grid reads: video, short text, long text.
    await pinFromPage(page, measuredLong);
    await pinFromPage(page, measuredText);
    await pinFromPage(page, measuredVideo);

    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`${hosts.lab}/perfil`);
      await expect(tiles(page)).toHaveCount(3);
      await expect(pinChips(page)).toHaveCount(3);

      // The three first tiles: the chip lies inside its own tile, 8px from the top-left corner.
      for (const index of [0, 1, 2]) {
        const tile = tiles(page).nth(index);
        const tileBox = await tile.boundingBox();
        const chipBox = await tile.getByTestId('profile-post-tile-pin-chip').boundingBox();
        expect(tileBox).not.toBeNull();
        expect(chipBox).not.toBeNull();
        expect((chipBox?.x ?? 0) - (tileBox?.x ?? 0)).toBeGreaterThanOrEqual(8 - 1);
        expect((chipBox?.y ?? 0) - (tileBox?.y ?? 0)).toBeGreaterThanOrEqual(8 - 1);
        expect((chipBox?.x ?? 0) + (chipBox?.width ?? 0)).toBeLessThanOrEqual(
          (tileBox?.x ?? 0) + (tileBox?.width ?? 0),
        );
        expect((chipBox?.y ?? 0) + (chipBox?.height ?? 0)).toBeLessThanOrEqual(
          (tileBox?.y ?? 0) + (tileBox?.height ?? 0),
        );
      }

      // The page has no horizontal overflow.
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth).toBeLessThanOrEqual(width);

      // The pinned text tiles (the short one and the long unbroken one): the caption block starts
      // below the chip's band, and stays inside its square.
      for (const postId of [measuredText, measuredLong]) {
        const tile = page.locator(`[data-testid="profile-post-tile"][href="/post/${postId}"]`);
        await expect(tile).toHaveAttribute('data-kind', 'text');
        const tileBox = await tile.boundingBox();
        const chipBox = await tile.getByTestId('profile-post-tile-pin-chip').boundingBox();
        const caption = await tile.locator('[class*="line-clamp"]').first().boundingBox();
        expect(caption).not.toBeNull();
        expect(caption?.y ?? 0).toBeGreaterThanOrEqual(
          (chipBox?.y ?? 0) + (chipBox?.height ?? 0) - 1,
        );
        expect((caption?.x ?? 0) + (caption?.width ?? 0)).toBeLessThanOrEqual(
          (tileBox?.x ?? 0) + (tileBox?.width ?? 0) + 1,
        );
        expect((caption?.y ?? 0) + (caption?.height ?? 0)).toBeLessThanOrEqual(
          (tileBox?.y ?? 0) + (tileBox?.height ?? 0) + 1,
        );
      }
    }
  });
});
