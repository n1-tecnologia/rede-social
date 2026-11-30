import { describe, expect, it } from 'vitest';
import {
  FEED_AUDIENCES,
  FEED_COMMUNITY_ISSUES,
  FEED_GRID_PAGE_SIZE,
  FEED_MAX_PAGE_SIZE,
  FEED_MAX_PINNED_POSTS,
  FEED_MEDIA_ISSUES,
  FEED_MEMBER_ISSUES,
  FEED_PIN_LIMIT_REACHED,
  feedAuthorCountSchema,
  feedAuthorParamsSchema,
  feedPageSchema,
  feedPinResultSchema,
  feedPostSchema,
  feedQuerySchema,
  postCommunitySchema,
  postLockedAuthorSchema,
} from '../contracts/index';

/**
 * 09-03 (SOCIAL-03, SOCIAL-04, EXPL-02; D-471, D-473) expressed as the module's PUBLISHED CONTRACT,
 * asserted without a database: the new `scope` query key and the new optional `audience` post key.
 *
 * Two rules live here:
 *
 *  1. **`scope` is a closed, optional enum on a `.strict()` query.** The only value is `explorar`;
 *     any other string and any unknown key are refusals, so a typo cannot silently widen a read
 *     (the 03-03 rule).
 *  2. **`audience` is OPTIONAL and emitted only as `'followers'`** (the 08.2 Pitfall 10 rule): the
 *     schema is `.strict()` and the web parses with it, so an older web must never meet a new key
 *     while `social` is off for every tenant. Absent means the organization's voice.
 */

const UUID = '11111111-1111-4111-8111-111111111111';
const OTHER_UUID = '22222222-2222-4222-8222-222222222222';

const POST = {
  id: UUID,
  createdAt: '2026-10-19T12:00:00.000000Z',
  editedAt: null,
  caption: 'olá',
  author: { membershipId: OTHER_UUID, displayName: 'Helena', avatarAssetId: null },
  likeCount: 0,
  commentCount: 0,
  viewerLiked: false,
  communityId: null,
  community: null,
  canManage: true,
  mediaKind: 'none' as const,
  media: [],
  linkPreview: null,
};

describe('feedQuerySchema.scope (EXPL-02)', () => {
  it('1. parses { scope: "explorar" } and keeps the value', () => {
    const parsed = feedQuerySchema.safeParse({ scope: 'explorar' });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.scope).toBe('explorar');
  });

  it('2. a query with no scope still parses and leaves scope undefined', () => {
    const parsed = feedQuerySchema.safeParse({});
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.scope).toBeUndefined();
  });

  it('3. refuses any other scope value', () => {
    expect(feedQuerySchema.safeParse({ scope: 'seguindo' }).success).toBe(false);
    expect(feedQuerySchema.safeParse({ scope: '' }).success).toBe(false);
  });

  it('4. is still strict: an unknown key is refused next to a valid scope', () => {
    expect(feedQuerySchema.safeParse({ scope: 'explorar', ranking: 'top' }).success).toBe(false);
  });
});

describe('feedPostSchema.audience (D-471, D-473)', () => {
  it('5. parses a post with audience "followers" and keeps it', () => {
    const parsed = feedPostSchema.safeParse({ ...POST, audience: 'followers' });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.audience).toBe('followers');
  });

  it('6. parses a post with no audience key (the organization voice)', () => {
    const parsed = feedPostSchema.safeParse(POST);
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.audience).toBeUndefined();
  });

  it('7b. 10-05 (D-709): parses audience "community" (a post stamped for a member community) and keeps it', () => {
    expect([...FEED_AUDIENCES]).toEqual(['tenant', 'followers', 'community']);
    const parsed = feedPostSchema.safeParse({ ...POST, audience: 'community' });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.audience).toBe('community');
  });

  it('7. refuses an audience outside the closed vocabulary', () => {
    expect(feedPostSchema.safeParse({ ...POST, audience: 'other' }).success).toBe(false);
  });
});

describe('feedPageSchema.followsAnyone (UI-D-494, 09-04)', () => {
  const PAGE = { items: [], nextCursor: null };

  it('8. parses a page with followsAnyone true and keeps it', () => {
    const parsed = feedPageSchema.safeParse({ ...PAGE, followsAnyone: true });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.followsAnyone).toBe(true);
  });

  it('9. parses a page with followsAnyone false and keeps it', () => {
    const parsed = feedPageSchema.safeParse({ ...PAGE, followsAnyone: false });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.followsAnyone).toBe(false);
  });

  it('10. parses a page without the key (every non-Explorar read and every non-empty page)', () => {
    const parsed = feedPageSchema.safeParse({ ...PAGE, items: [POST] });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.followsAnyone).toBeUndefined();
  });

  it('11. refuses a non-boolean followsAnyone', () => {
    expect(feedPageSchema.safeParse({ ...PAGE, followsAnyone: 'yes' }).success).toBe(false);
  });
});

describe('postLockedAuthorSchema (D-469, 09-05): what a stranger learns about a followers-only post', () => {
  const AUTHOR = { membershipId: OTHER_UUID, displayName: 'Helena Küster', avatarAssetId: null };

  it('12. parses the author and keeps the three keys', () => {
    const parsed = postLockedAuthorSchema.safeParse(AUTHOR);
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data).toEqual(AUTHOR);
  });

  it('13. accepts an avatar asset id', () => {
    expect(postLockedAuthorSchema.safeParse({ ...AUTHOR, avatarAssetId: UUID }).success).toBe(true);
  });

  it('14. refuses an extra key such as caption: the locked answer discloses nothing else (PR-2)', () => {
    expect(postLockedAuthorSchema.safeParse({ ...AUTHOR, caption: 'segredo' }).success).toBe(false);
    expect(postLockedAuthorSchema.safeParse({ ...AUTHOR, likeCount: 3 }).success).toBe(false);
  });

  it('15. refuses a missing display name and a non-uuid membership id', () => {
    expect(postLockedAuthorSchema.safeParse({ ...AUTHOR, displayName: undefined }).success).toBe(
      false,
    );
    expect(postLockedAuthorSchema.safeParse({ ...AUTHOR, membershipId: 'x' }).success).toBe(false);
  });
});

/**
 * 09-06 (D-473): the member authoring refusals live in their OWN closed set, carried as
 * `details.member`. The web switches exhaustively on the media and community sets ("a new refusal
 * code cannot compile until it has copy"), so adding a word to either would break the web before the
 * composer plan gives it copy; a separate set changes no existing switch.
 */
describe('FEED_MEMBER_ISSUES (D-473)', () => {
  it('is exactly the three member refusals, in this order', () => {
    expect([...FEED_MEMBER_ISSUES]).toEqual([
      'member_no_attachments',
      'member_no_community',
      'member_video_off',
    ]);
  });

  it('leaves the media and community vocabularies exactly as they were', () => {
    expect([...FEED_MEDIA_ISSUES]).toEqual([
      'too_many_images',
      'too_many_attachments',
      'gallery_and_video',
      'asset_not_usable',
    ]);
    expect([...FEED_COMMUNITY_ISSUES]).toEqual(['archived']);
  });

  it('shares no word with the media or community sets', () => {
    const others = new Set<string>([...FEED_MEDIA_ISSUES, ...FEED_COMMUNITY_ISSUES]);
    for (const word of FEED_MEMBER_ISSUES) expect(others.has(word)).toBe(false);
  });
});

/**
 * 09-07 (D-475): `removal` tells a holder of `moderation.manage` that a member post is theirs to
 * take down. OPTIONAL and emitted only as `'moderation'` (the 08.2 Pitfall 10 rule): the schema is
 * `.strict()` and the web parses with it, so an older web must never meet a new key while `social`
 * is off for every tenant. `canManage` stays author-only.
 */
describe('feedPostSchema.removal (D-475)', () => {
  it('parses a post with removal "moderation" and keeps it', () => {
    const parsed = feedPostSchema.safeParse({ ...POST, canManage: false, removal: 'moderation' });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.removal).toBe('moderation');
  });

  it('parses a post with no removal key and leaves it undefined', () => {
    const parsed = feedPostSchema.safeParse(POST);
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.removal).toBeUndefined();
  });

  it('refuses null, "own" and any other value: the key is never emitted as null', () => {
    expect(feedPostSchema.safeParse({ ...POST, removal: null }).success).toBe(false);
    expect(feedPostSchema.safeParse({ ...POST, removal: 'own' }).success).toBe(false);
    expect(feedPostSchema.safeParse({ ...POST, removal: 'admin' }).success).toBe(false);
  });
});

describe('postCommunitySchema.actions compatibility, previous and new release (11.1-05, BPERM-16, BPERM-27)', () => {
  const previous = { id: UUID, name: 'Turma', slug: 'turma' };
  const next = { ...previous, actions: { like: true, comment: false, share: true } };

  it('a previous-release community summary parses unchanged, inside a post too', () => {
    expect(postCommunitySchema.parse(previous)).toEqual(previous);
    expect(
      feedPostSchema.parse({ ...POST, communityId: UUID, community: previous }).community,
    ).toEqual(previous);
  });

  it('a new-release summary with actions parses, inside a post too', () => {
    expect(postCommunitySchema.parse(next)).toEqual(next);
    expect(feedPostSchema.parse({ ...POST, communityId: UUID, community: next }).community).toEqual(
      next,
    );
  });

  it('an unknown extra key is still refused, on the summary and inside actions', () => {
    expect(postCommunitySchema.safeParse({ ...next, extra: 1 }).success).toBe(false);
    expect(
      postCommunitySchema.safeParse({ ...previous, actions: { ...next.actions, post: true } })
        .success,
    ).toBe(false);
  });
});

/**
 * 12.6 (GRID-02, D-898, D-909): `authorId` is ONE more optional key on the strict feed query, a FILTER and never an
 * authorisation. It is a strict uuid, so an empty value, surrounding whitespace, a trailing newline, a braced uuid and
 * a non-ASCII digit are refusals (nothing from the query string reaches SQL before this parse), and a query that
 * carries only the old keys parses exactly as before (the ordinary feed is byte-identical).
 */
describe('feedQuerySchema.authorId (GRID-02)', () => {
  it('1. a uuid parses and keeps its value', () => {
    const parsed = feedQuerySchema.safeParse({ authorId: UUID });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.authorId).toBe(UUID);
  });

  it('2. an empty value is a refusal, never read as "no filter" (EP-002)', () => {
    expect(feedQuerySchema.safeParse({ authorId: '' }).success).toBe(false);
  });

  it('3. whitespace, a trailing newline, braces and a non-ASCII digit are refusals (EP-003)', () => {
    expect(feedQuerySchema.safeParse({ authorId: ` ${UUID}` }).success).toBe(false);
    expect(feedQuerySchema.safeParse({ authorId: `${UUID} ` }).success).toBe(false);
    expect(feedQuerySchema.safeParse({ authorId: `${UUID}\n` }).success).toBe(false);
    expect(feedQuerySchema.safeParse({ authorId: `{${UUID}}` }).success).toBe(false);
    // An Arabic-Indic digit in place of an ASCII one: a unicode digit is never a hex digit here.
    expect(
      feedQuerySchema.safeParse({ authorId: UUID.replace('1111-', '\u0661111-') }).success,
    ).toBe(false);
  });

  it('4. an uppercase uuid parses to the same value Postgres will resolve (case-insensitive uuid)', () => {
    const upper = UUID.replace('4111', '4AAA').toUpperCase();
    const parsed = feedQuerySchema.safeParse({ authorId: upper });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.authorId?.toLowerCase()).toBe(upper.toLowerCase());
  });

  it('5. the object stays strict: an unknown key still fails', () => {
    expect(feedQuerySchema.safeParse({ authorId: UUID, author: 'x' }).success).toBe(false);
  });

  it('6. a query with only the old keys parses unchanged: no authorId key appears', () => {
    const parsed = feedQuerySchema.safeParse({ limit: '10', media: 'video' });
    expect(parsed.success).toBe(true);
    expect(parsed.success && 'authorId' in parsed.data).toBe(false);
    expect(parsed.success && parsed.data.limit).toBe(10);
  });

  it('7. FEED_GRID_PAGE_SIZE is 24: rows of three close, and it is under the feed maximum (D-909)', () => {
    expect(FEED_GRID_PAGE_SIZE).toBe(24);
    expect(FEED_GRID_PAGE_SIZE % 3).toBe(0);
    expect(FEED_GRID_PAGE_SIZE).toBeLessThan(FEED_MAX_PAGE_SIZE);
    expect(feedQuerySchema.safeParse({ limit: String(FEED_GRID_PAGE_SIZE) }).success).toBe(true);
  });
});

/**
 * 12.6 (GRID-14, D-910): the count is a sibling read with its own strict envelope; the page and the post carry no count key.
 */
describe('feedAuthorCountSchema and feedAuthorParamsSchema (GRID-14)', () => {
  it('1. { count } parses for 0, a small number and a number past ten thousand', () => {
    for (const count of [0, 3, 24, 25, 12_345]) {
      const parsed = feedAuthorCountSchema.safeParse({ count });
      expect(parsed.success).toBe(true);
      expect(parsed.success && parsed.data.count).toBe(count);
    }
  });

  it('2. a negative count, a float, a string and a missing count are refusals', () => {
    expect(feedAuthorCountSchema.safeParse({ count: -1 }).success).toBe(false);
    expect(feedAuthorCountSchema.safeParse({ count: 1.5 }).success).toBe(false);
    expect(feedAuthorCountSchema.safeParse({ count: '3' }).success).toBe(false);
    expect(feedAuthorCountSchema.safeParse({}).success).toBe(false);
  });

  it('3. the envelope is strict: an extra key fails', () => {
    expect(feedAuthorCountSchema.safeParse({ count: 1, items: [] }).success).toBe(false);
    expect(feedAuthorCountSchema.safeParse({ count: 1, total: 1 }).success).toBe(false);
  });

  it('4. the params are a strict uuid: whitespace, braces and a non-ASCII digit fail', () => {
    expect(feedAuthorParamsSchema.safeParse({ membershipId: UUID }).success).toBe(true);
    expect(feedAuthorParamsSchema.safeParse({ membershipId: '' }).success).toBe(false);
    expect(feedAuthorParamsSchema.safeParse({ membershipId: ` ${UUID}` }).success).toBe(false);
    expect(feedAuthorParamsSchema.safeParse({ membershipId: `{${UUID}}` }).success).toBe(false);
    expect(
      feedAuthorParamsSchema.safeParse({ membershipId: UUID.replace('1111-', '\u0661111-') })
        .success,
    ).toBe(false);
  });

  it('5. the page and the post schemas gained no count key (the count lives on its own route)', () => {
    expect(feedPageSchema.safeParse({ items: [], nextCursor: null, count: 3 }).success).toBe(false);
    expect(feedPostSchema.safeParse({ ...POST, count: 3 }).success).toBe(false);
    expect(feedPageSchema.safeParse({ items: [], nextCursor: null }).success).toBe(true);
  });
});

/**
 * 12.7 (D-911, D-912, D-915, D-924; PIN-15): the pin keys of a post are OPTIONAL and emitted only as `true`, so the
 * already-deployed web, which parses `feedPostSchema` strictly, never meets a required or a falsy key.
 */
describe('feedPostSchema.pinned and canPin, feedPinResultSchema (PIN-15, D-924)', () => {
  it('1. a post with pinned true and canPin true parses and keeps both', () => {
    const parsed = feedPostSchema.safeParse({ ...POST, pinned: true, canPin: true });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.pinned).toBe(true);
    expect(parsed.success && parsed.data.canPin).toBe(true);
  });

  it('2. either key false or null is refused: the keys are true or absent, never falsy', () => {
    expect(feedPostSchema.safeParse({ ...POST, pinned: false }).success).toBe(false);
    expect(feedPostSchema.safeParse({ ...POST, pinned: null }).success).toBe(false);
    expect(feedPostSchema.safeParse({ ...POST, canPin: false }).success).toBe(false);
    expect(feedPostSchema.safeParse({ ...POST, canPin: null }).success).toBe(false);
  });

  it('3. a post without the keys parses unchanged and leaves them undefined', () => {
    const parsed = feedPostSchema.safeParse(POST);
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.pinned).toBeUndefined();
    expect(parsed.success && parsed.data.canPin).toBeUndefined();
  });

  it('4. feedPinResultSchema accepts both states and refuses an extra key', () => {
    expect(feedPinResultSchema.safeParse({ pinned: true }).success).toBe(true);
    expect(feedPinResultSchema.safeParse({ pinned: false }).success).toBe(true);
    expect(feedPinResultSchema.safeParse({ pinned: true, pinnedAt: 'x' }).success).toBe(false);
    expect(feedPinResultSchema.safeParse({}).success).toBe(false);
    expect(feedPinResultSchema.safeParse({ pinned: null }).success).toBe(false);
  });

  it('5. the limit is 3, under the feed maximum, and the refusal code is limit_reached', () => {
    expect(FEED_MAX_PINNED_POSTS).toBe(3);
    expect(FEED_MAX_PINNED_POSTS).toBeLessThan(FEED_MAX_PAGE_SIZE);
    expect(FEED_PIN_LIMIT_REACHED).toBe('limit_reached');
  });
});
