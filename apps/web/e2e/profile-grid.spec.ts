import { expect, type Page, test } from '@playwright/test';
import feedMessages from '../messages/pt-BR/feed.json' with { type: 'json' };
import profileMessages from '../messages/pt-BR/profile.json' with { type: 'json' };
import socialMessages from '../messages/pt-BR/social.json' with { type: 'json' };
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
  unfollowMember,
} from './social-admin';

/**
 * Phase 12.6 - the publications grid of the profile, end to end on a phone (plan 12.6-10; GRID-21..
 * GRID-25; D-897..D-900, D-908, D-910; UIC-22, UIC-36, UIC-38).
 *
 * Seven cases, run on the phone project only (the iPhone 14 preset; `pixel-chromium` is scoped to two
 * other specs and the desktop project is skipped here: the geometry under test is the phone's):
 *  1. a member's own `/perfil`: the counts row with "Publicações" first, the grid newest first, the
 *     video tile with its play chip, a tap opens `/post/{id}` and the back control returns to the
 *     profile;
 *  2. a stranger on another member's profile: the lock block and the lock glyph, no tile and no digit;
 *     one tap on Seguir swaps the lock for the grid and the hidden heading takes the focus;
 *  3. the administrator's own `/perfil`: the lone "Publicações" cell above the organization's grid;
 *  4. a member of a tenant with `social` off: today's profile, no cell, no grid, no empty state;
 *  5. UIC-36: the audience changes while the grid is open, then a tile is tapped: the shipped "Siga
 *     para ver" screen or "Publicação não encontrada", never a raw error;
 *  6. UIC-38: a post deleted on its own page is gone from the grid and the count after going back;
 *  7. UIC-22: at 320 and 390 px the tiles measure about 105 and 129 px and the page does not scroll
 *     sideways; a long unbroken caption stays inside its square and the corner chip clears the edge.
 *
 * **Seed.** `rede-lab` has `social` ON and `rede-demo` OFF (both with `feed`). Every member and post
 * this spec writes carries the `grade-` e-mail prefix and the `Teste grade` caption prefix and goes in
 * `afterAll`, so the pinned feed totals other specs read never move. Posts are written through the
 * admin connection and stamped as MEMBER posts (`visibility = 'followers'`, D-473), the audience a
 * stranger is locked out of.
 *
 * **Owner rows (nothing here is asserted by this file).** The real scroll over 24, 48 and 200 tiles,
 * the spoken announcement of an appended page, VoiceOver and TalkBack reading the grid, the scroll
 * position on return from a post (UIC-37 known gap: only page one survives the round trip) and a
 * real phone on a real tenant host are the owner's ledger rows.
 *
 * `serviceWorkers: 'block'` (the 03-05 lesson): a registered worker could answer a navigation from its
 * own cache instead of the server.
 */

test.skip(
  isRemote,
  'local stack only (members and posts are written through the admin connection)',
);
test.skip(({ isMobile }) => !isMobile, 'the grid is measured on the phone viewport');
test.use({ serviceWorkers: 'block' });

/** The catalog is the source of copy - never a literal in a spec. */
const S = socialMessages.social;
const F = feedMessages.feed;
const P = profileMessages.profile;

const PREFIX = 'Teste grade';
const EMAIL_PREFIX = 'grade-';
const LAB = 'rede-lab';
/** A per-run stamp so a crashed earlier run can never collide with this one. */
const RUN = Date.now().toString(36);

const email = (who: string) => `${EMAIL_PREFIX}${who}-${RUN}@rede-lab.local`;
const OWNER = email('dono');
const STRANGER = email('estranho');
const FOLLOWER = email('seguidor');
const DELETER = email('apagar');
const MEASURED = email('medida');
const OWNER_NAME = `${PREFIX} Dono`;
const DELETER_NAME = `${PREFIX} Apagar`;
const MEASURED_NAME = `${PREFIX} Medida`;

/** The plural catalog message `{count, plural, =0 {a} one {b} other {c}}` read for one count. */
function plural(message: string, count: number): string {
  const match = message.match(/=0 \{([^}]*)\} one \{([^}]*)\} other \{([^}]*)\}/);
  if (!match) throw new Error(`not a plural message: ${message}`);
  if (count === 0) return match[1] ?? '';
  return (count === 1 ? match[2] : match[3]) ?? '';
}

/** `Seguir {name}` as the control's accessible name. */
const followName = (name: string) => S.follow.ariaFollow.replace('{name}', name);

/** The counts row of the viewer's own profile: three cells (Publicações, Seguidores, Seguindo). */
const threeCellRow = (page: Page) => page.locator('div.grid.grid-cols-3.border-y');
/** The admin's lone cell. */
const loneCellRow = (page: Page) => page.locator('div.grid.grid-cols-1.border-y');
const tiles = (page: Page) => page.getByTestId('profile-post-tile');
const gridSection = (page: Page) => page.getByTestId('profile-grid-section');

test.describe('12.6 profile grid - the publications grid on a phone', () => {
  let ownerId = '';
  let textPostId = '';
  let videoPostId = '';
  let deletablePostId = '';

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    for (const who of [OWNER, STRANGER, FOLLOWER, DELETER, MEASURED]) {
      await createMember(who, SEED_PASSWORD, LAB, 'member');
    }
    await setMemberDisplayName(OWNER, LAB, OWNER_NAME);
    await setMemberDisplayName(DELETER, LAB, DELETER_NAME);
    await setMemberDisplayName(MEASURED, LAB, MEASURED_NAME);
    ownerId = await membershipIdFor(OWNER, LAB);

    // The owner's two posts: the text one first, the ready video newer (so the video heads the grid).
    textPostId = await createFeedPostAs(OWNER, LAB, `${PREFIX} legenda curta do dono ${RUN}`);
    await markAsMemberPost(textPostId);
    const video = await createVideoPostAs(OWNER, LAB, `${PREFIX} video do dono ${RUN}`);
    videoPostId = video.postId;
    await markAsMemberPost(videoPostId);

    // The deleter's one post, deleted from its own page in case 6.
    deletablePostId = await createFeedPostAs(DELETER, LAB, `${PREFIX} para apagar ${RUN}`);
    await markAsMemberPost(deletablePostId);

    // The measured profile: a long unbroken caption and a ready video (the chip), both newest-first.
    const long = await createFeedPostAs(MEASURED, LAB, `${PREFIX} ${'x'.repeat(240)}`);
    await markAsMemberPost(long);
    const measuredVideo = await createVideoPostAs(MEASURED, LAB, `${PREFIX} video medido ${RUN}`);
    await markAsMemberPost(measuredVideo.postId);

    await followMember(FOLLOWER, OWNER, LAB);
  });

  test.afterAll(async () => {
    await deleteFollowsOfPrefix(EMAIL_PREFIX);
    await deleteReelsFixtures(PREFIX);
    for (const who of [OWNER, STRANGER, FOLLOWER, DELETER, MEASURED]) await deleteUserByEmail(who);
    await closeSocialAdmin();
    await closeAdmin();
  });

  test('1. a member opens /perfil: Publicações first, the grid newest first, the play chip, a tap and the way back', async ({
    page,
  }) => {
    await login(page, OWNER, SEED_PASSWORD, hosts.lab);
    await page.goto(`${hosts.lab}/perfil`);

    // The counts row has three cells and the posts cell is the FIRST one, showing the live count (2).
    const row = threeCellRow(page);
    await expect(row).toBeVisible();
    const first = row.locator('> *').first();
    await expect(first).toContainText(plural(S.counts.posts, 2));
    await expect(first).toContainText('2');

    // The grid: one hidden heading, two tiles, newest first (the video, then the text post).
    await expect(gridSection(page)).toBeVisible();
    await expect(
      page.getByRole('heading', { name: P.grid.title, includeHidden: true }),
    ).toHaveCount(1);
    await expect(tiles(page)).toHaveCount(2);
    await expect(tiles(page).nth(0)).toHaveAttribute('href', `/post/${videoPostId}`);
    await expect(tiles(page).nth(0)).toHaveAttribute('data-kind', 'video');
    await expect(tiles(page).nth(0).getByTestId('profile-post-tile-chip')).toBeVisible();
    await expect(tiles(page).nth(1)).toHaveAttribute('href', `/post/${textPostId}`);
    await expect(tiles(page).nth(1)).toHaveAttribute('data-kind', 'text');

    // The order of the page: the counts row above the grid (16px apart), the grid full-bleed.
    const rowBox = await row.boundingBox();
    const gridBox = await page.getByTestId('profile-post-grid').boundingBox();
    expect(rowBox).not.toBeNull();
    expect(gridBox).not.toBeNull();
    expect(gridBox?.y ?? 0).toBeGreaterThan((rowBox?.y ?? 0) + (rowBox?.height ?? 0));
    expect(gridBox?.x ?? 1).toBeLessThanOrEqual(1);

    // A tap opens the post page (D-908) and the back control returns to the profile with page one.
    await tiles(page).nth(1).click();
    await expect(page).toHaveURL(new RegExp(`/post/${textPostId}$`));
    await page
      .getByRole('link', { name: F.post.back })
      .or(page.getByRole('button', { name: F.post.back }))
      .first()
      .click();
    await expect(page).toHaveURL(/\/perfil$/);
    await expect(tiles(page)).toHaveCount(2);
  });

  test('2. a stranger meets the lock and no tile; one tap on Seguir opens the grid with the focus on its heading', async ({
    page,
  }) => {
    await login(page, STRANGER, SEED_PASSWORD, hosts.lab);
    await page.goto(`${hosts.lab}/membros/${ownerId}`);

    // The lock block in the grid's place, the lock glyph in the counts row: no tile, no digit.
    const section = gridSection(page);
    await expect(section.getByText(S.gridLock.title)).toBeVisible();
    await expect(tiles(page)).toHaveCount(0);
    await expect(section).not.toContainText(/\d/);
    await expect(page.getByRole('group', { name: S.counts.postsLocked })).toBeVisible();

    // One tap on the block's own Seguir: the lock is replaced by the grid and the heading is focused.
    await section.getByRole('button', { name: followName(OWNER_NAME) }).click();
    await expect(tiles(page)).toHaveCount(2);
    await expect(page.locator(`#profile-grid-heading-${ownerId}`)).toBeFocused();
    await expect(page.getByText(S.gridLock.title)).toHaveCount(0);
  });

  test('3. the administrator /perfil shows the lone Publicações cell above the grid', async ({
    page,
  }) => {
    await login(page, users.labAdmin, SEED_PASSWORD, hosts.lab);
    await page.goto(`${hosts.lab}/perfil`);

    // The admin has no follower counts (D-467): one centred cell, no follower or following cell.
    const cell = loneCellRow(page);
    await expect(cell).toBeVisible();
    await expect(cell).toContainText(plural(S.counts.posts, 1));
    await expect(cell).not.toContainText(S.counts.following);
    await expect(threeCellRow(page)).toHaveCount(0);

    // The organization's posts are the admin's grid, directly under the cell.
    await expect(gridSection(page)).toBeVisible();
    expect(await tiles(page).count()).toBeGreaterThan(0);
    const cellBox = await cell.boundingBox();
    const gridBox = await page.getByTestId('profile-post-grid').boundingBox();
    expect(gridBox?.y ?? 0).toBeGreaterThan((cellBox?.y ?? 0) + (cellBox?.height ?? 0));
  });

  test('4. a member of a tenant with social off sees today profile: no cell, no grid, no empty state', async ({
    page,
  }) => {
    await login(page, users.demoMember, SEED_PASSWORD, hosts.demo);
    await page.goto(`${hosts.demo}/perfil`);

    await expect(page.getByRole('heading', { level: 2 }).first()).toBeVisible();
    await expect(gridSection(page)).toHaveCount(0);
    await expect(tiles(page)).toHaveCount(0);
    await expect(threeCellRow(page)).toHaveCount(0);
    await expect(loneCellRow(page)).toHaveCount(0);
    await expect(page.getByText(P.grid.empty.own.title)).toHaveCount(0);
    await expect(page.getByLabel(P.grid.loading)).toHaveCount(0);
  });

  test('5. UIC-36: the audience changes while the grid is open and the tap lands on a shipped screen', async ({
    page,
  }) => {
    await login(page, FOLLOWER, SEED_PASSWORD, hosts.lab);
    await page.goto(`${hosts.lab}/membros/${ownerId}`);
    await expect(tiles(page)).toHaveCount(2);

    // The follower stops following after the page was served; the open grid is now stale.
    await unfollowMember(FOLLOWER, OWNER, LAB);
    await page.locator('[data-kind="text"]').first().click();
    await expect(page).toHaveURL(new RegExp(`/post/${textPostId}$`));

    const locked = page.getByRole('heading', {
      name: S.locked.title.replace('{name}', OWNER_NAME),
    });
    const notFound = page.getByRole('heading', { name: F.notFound.title });
    await expect(locked.or(notFound)).toBeVisible();
    // Never the post, never a raw error.
    await expect(page.locator('[data-post-id]')).toHaveCount(0);
  });

  test('6. UIC-38: a post deleted on its own page is gone from the grid and the count after going back', async ({
    page,
  }) => {
    await login(page, DELETER, SEED_PASSWORD, hosts.lab);
    await page.goto(`${hosts.lab}/perfil`);
    await expect(tiles(page)).toHaveCount(1);
    await expect(threeCellRow(page).locator('> *').first()).toContainText('1');

    await tiles(page).first().click();
    await expect(page).toHaveURL(new RegExp(`/post/${deletablePostId}$`));
    const card = page.locator(`[data-post-id="${deletablePostId}"]`);
    await card.getByRole('button', { name: F.actions.more, exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: F.menu.delete }).click();
    await page
      .getByRole('dialog', { name: F.delete.title, exact: true })
      .getByRole('button', { name: F.delete.confirm, exact: true })
      .click();
    await expect(page.getByRole('status').filter({ hasText: F.toasts.deleted })).toBeVisible();

    // Back to the profile through the history, never through a fresh address: a cached page must
    // never outlive the delete.
    for (let step = 0; step < 4 && !/\/perfil$/.test(page.url()); step += 1) {
      await page.goBack();
    }
    await expect(page).toHaveURL(/\/perfil$/);
    await expect(tiles(page)).toHaveCount(0);
    await expect(page.getByText(P.grid.empty.own.title)).toBeVisible();
    await expect(threeCellRow(page).locator('> *').first()).toContainText('0');
  });

  test('7. UIC-22: at 320 and 390px the tiles measure about 105 and 129px and nothing scrolls sideways', async ({
    page,
  }) => {
    await login(page, MEASURED, SEED_PASSWORD, hosts.lab);

    for (const [width, expected] of [
      [320, 105],
      [390, 129],
    ] as const) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`${hosts.lab}/perfil`);
      await expect(tiles(page)).toHaveCount(2);

      for (const index of [0, 1]) {
        const box = await tiles(page).nth(index).boundingBox();
        expect(Math.abs((box?.width ?? 0) - expected)).toBeLessThanOrEqual(2);
        expect(Math.abs((box?.height ?? 0) - (box?.width ?? 0))).toBeLessThanOrEqual(1);
      }

      // The page has no horizontal overflow.
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth).toBeLessThanOrEqual(width);

      // The text tile's four-line clamp stays inside its square.
      const text = page.locator('[data-kind="text"]').first();
      const textBox = await text.boundingBox();
      const caption = await text.locator('.line-clamp-4').first().boundingBox();
      expect(caption).not.toBeNull();
      expect(caption?.x ?? 0).toBeGreaterThanOrEqual((textBox?.x ?? 0) - 1);
      expect((caption?.x ?? 0) + (caption?.width ?? 0)).toBeLessThanOrEqual(
        (textBox?.x ?? 0) + (textBox?.width ?? 0) + 1,
      );
      expect((caption?.y ?? 0) + (caption?.height ?? 0)).toBeLessThanOrEqual(
        (textBox?.y ?? 0) + (textBox?.height ?? 0) + 1,
      );

      // The corner chip of the video tile clears the tile's edge.
      const video = page.locator('[data-kind="video"]').first();
      const videoBox = await video.boundingBox();
      const chip = await video.getByTestId('profile-post-tile-chip').boundingBox();
      expect(chip).not.toBeNull();
      expect((chip?.x ?? 0) + (chip?.width ?? 0)).toBeLessThan(
        (videoBox?.x ?? 0) + (videoBox?.width ?? 0),
      );
      expect(chip?.y ?? 0).toBeGreaterThan(videoBox?.y ?? 0);
    }
  });
});
