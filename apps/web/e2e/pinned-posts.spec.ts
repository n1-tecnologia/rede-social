import { expect, type Page, test } from '@playwright/test';
import feedMessages from '../messages/pt-BR/feed.json' with { type: 'json' };
import profileMessages from '../messages/pt-BR/profile.json' with { type: 'json' };
import {
  closeAdmin,
  createFeedPostAs,
  createMember,
  deleteReelsFixtures,
  deleteUserByEmail,
  setMemberDisplayName,
} from './admin';
import { hosts, isRemote, login, SEED_PASSWORD } from './fixtures';
import { closeSocialAdmin, deleteFollowsOfPrefix, markAsMemberPost } from './social-admin';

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

/** The post page's back control, a link or a button depending on the history. */
const backControl = (page: Page) =>
  page
    .getByRole('link', { name: F.post.back })
    .or(page.getByRole('button', { name: F.post.back }))
    .first();

test.describe('pinned posts', () => {
  const AUTHOR = email('autor');
  const AUTHOR_NAME = `${PREFIX} Autor`;
  let authorOlderId = '';

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    await createMember(AUTHOR, SEED_PASSWORD, LAB, 'member');
    await setMemberDisplayName(AUTHOR, LAB, AUTHOR_NAME);

    // Two member posts, the second newer: unpinned, the grid reads newest first, so the OLDER one is
    // the second tile until it is pinned.
    authorOlderId = await createFeedPostAs(AUTHOR, LAB, `${PREFIX} legenda antiga do autor ${RUN}`);
    await markAsMemberPost(authorOlderId);
    const newer = await createFeedPostAs(AUTHOR, LAB, `${PREFIX} legenda nova do autor ${RUN}`);
    await markAsMemberPost(newer);
  });

  test.afterAll(async () => {
    await deleteFollowsOfPrefix(EMAIL_PREFIX);
    await deleteReelsFixtures(PREFIX);
    await deleteUserByEmail(AUTHOR);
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
});
