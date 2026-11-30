import type { FeedComment, FeedPost } from '@rede-social/module-feed/contracts';
import { createTranslator } from 'next-intl';
import type { getTranslations } from 'next-intl/server';
import { describe, expect, it, vi } from 'vitest';
import { loadMessages } from '@/i18n/messages';
import type { AdminIconChoice } from '@/lib/admin-icon';
import {
  absoluteTimeFormatter,
  commentView,
  composerEntryFor,
  isMemberComposer,
  postActionsView,
  postAdminLabel,
  postCardBase,
  postCardView,
} from '@/lib/feed-view';

/**
 * 06-09 — every tenant timestamp on the tenant's clock (UI-D-203, D-66).
 *
 * The claim worth a test: the feed card's and the comment row's ABSOLUTE time are formatted in the
 * zone the caller passes (`bootstrap.tenant.timezone`), not in a pinned one. The same instant,
 * `2026-10-12T22:00:00Z`, reads 19:00 on a São Paulo tenant (UTC-3) and 18:00 on a Manaus tenant
 * (UTC-4). Brazil has had no daylight saving time since 2019, so the pair is stable all year.
 *
 * What is stubbed: `lib/env` (validated at import time, reached through `VideoPlayer`'s server
 * action) and `VideoPlayer` itself (a client component the card only embeds for a video post). What
 * is real: the mapping, `Intl`, and the pt-BR catalog through next-intl's own translator — the
 * pattern `reels.test.ts` uses.
 */

vi.mock('@/lib/env', () => ({
  env: {
    API_URL: 'http://api.test',
    PLATFORM_HOST: 'rede-social.test',
    NEXT_PUBLIC_SUPABASE_URL: 'http://supabase.test',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-key',
  },
}));

vi.mock('@/components/media/VideoPlayer', () => ({ VideoPlayer: () => null }));

type Translator = Awaited<ReturnType<typeof getTranslations>>;

const tf = createTranslator({
  locale: 'pt-BR',
  messages: loadMessages(),
  namespace: 'feed',
} as never) as unknown as Translator;

const SP = 'America/Sao_Paulo';
const MANAUS = 'America/Manaus';
const CREATED_AT = '2026-10-12T22:00:00.000Z';
const NOW = Date.parse('2026-10-13T12:00:00.000Z');
const MEMBERSHIP = '0e000000-0000-4000-8000-0000000000b1';

function post(): FeedPost {
  return {
    id: '0e000000-0000-4000-8000-0000000000a1',
    createdAt: CREATED_AT,
    editedAt: null,
    caption: 'Legenda',
    author: { membershipId: MEMBERSHIP, displayName: 'Ana Souza', avatarAssetId: null },
    likeCount: 0,
    commentCount: 0,
    viewerLiked: false,
    communityId: null,
    community: null,
    canManage: false,
    mediaKind: 'none',
    media: [],
    linkPreview: null,
  } satisfies FeedPost;
}

function comment(): FeedComment {
  return {
    id: '0e000000-0000-4000-8000-0000000000c1',
    body: 'Comentário',
    createdAt: CREATED_AT,
    author: { membershipId: MEMBERSHIP, displayName: 'Ana Souza', avatarAssetId: null },
    authorRemoved: false,
    likeCount: 0,
    viewerLiked: false,
    replyCount: 0,
    isReply: false,
    canDelete: false,
  } satisfies FeedComment;
}

describe('postCardView — the absolute time in the tenant zone (06-09)', () => {
  it('formats 2026-10-12T22:00Z as 12/10/2026, 19:00 on a São Paulo tenant', () => {
    expect(postCardView(post(), NOW, tf, null, SP).createdAtAbsolute).toBe('12/10/2026, 19:00');
  });

  it('formats the same instant one hour earlier (18:00) on a Manaus tenant', () => {
    expect(postCardView(post(), NOW, tf, null, MANAUS).createdAtAbsolute).toBe('12/10/2026, 18:00');
  });

  it('the ISO value and the relative label do not depend on the zone', () => {
    const sp = postCardView(post(), NOW, tf, null, SP);
    const manaus = postCardView(post(), NOW, tf, null, MANAUS);
    expect(sp.createdAtIso).toBe(CREATED_AT);
    expect(manaus.createdAtIso).toBe(CREATED_AT);
    expect(manaus.createdAtRelative).toBe(sp.createdAtRelative);
  });

  it('postCardBase is the card without an absolute time (the Reel mapping)', () => {
    const base = postCardBase(post(), NOW, tf, null);
    expect('createdAtAbsolute' in base).toBe(false);
    const { createdAtAbsolute: _absolute, ...card } = postCardView(post(), NOW, tf, null, SP);
    expect(base).toEqual(card);
  });

  it('an administrator author wears the crown label the host passes (2026-10-06)', () => {
    expect(postCardView(post(), NOW, tf, null, SP, 'Administrador').author.adminLabel).toBe(
      'Administrador',
    );
    expect(postCardView(post(), NOW, tf, null, SP).author.adminLabel).toBeUndefined();
  });

  it('the viewer’s own icon pick marks only the viewer’s own posts (2026-10-06)', () => {
    const mine: AdminIconChoice = { membershipId: MEMBERSHIP, icon: 'star' };
    const someoneElse: AdminIconChoice = {
      membershipId: '99999999-9999-4999-8999-999999999999',
      icon: 'gem',
    };
    const view = (choice: AdminIconChoice | null, label: string | null = 'Administrador') =>
      postCardView(post(), NOW, tf, null, SP, label, choice).author;
    expect(view(mine).adminIcon).toBe('star');
    // Another member's pick (another account on this device) leaves this author on the crown.
    expect('adminIcon' in view(someoneElse)).toBe(false);
    expect('adminIcon' in view(null)).toBe(false);
    // No mark at all, no icon either.
    expect('adminIcon' in view(mine, null)).toBe(false);
  });
});

describe('postAdminLabel — who wears the crown, by the post’s stamped audience (09-08, UI-D-509)', () => {
  const audience = (value: 'tenant' | 'followers' | 'community' | undefined) =>
    postAdminLabel({ ...(value === undefined ? {} : { audience: value }) }, tf);

  it('an organization post wears the mark: audience tenant, or none on the wire (social off)', () => {
    expect(audience('tenant')).toBe(tf('post.adminBadge'));
    expect(audience(undefined)).toBe(tf('post.adminBadge'));
  });

  it('a member post (audience followers) never wears it', () => {
    expect(audience('followers')).toBeNull();
  });

  it('10-11 (Pitfall 11, MCOMM-08): a member-community post (audience community) never wears it either', () => {
    expect(audience('community')).toBeNull();
    expect(postAdminLabel({ ...post(), audience: 'community' }, tf)).toBeNull();
  });

  it('10-11: the badge is decided for each of the three audience values and for none', () => {
    const badge = tf('post.adminBadge');
    expect(
      (['tenant', 'followers', 'community', undefined] as const).map((value) => audience(value)),
    ).toEqual([badge, null, null, badge]);
  });

  it('reads the post, not the module flag: the same call for any tenant', () => {
    expect(postAdminLabel(post(), tf)).toBe(tf('post.adminBadge'));
    expect(postAdminLabel({ ...post(), audience: 'followers' }, tf)).toBeNull();
  });
});

describe('composerEntryFor — whose voice a surface speaks in (09-08, D-472, UI-D-496)', () => {
  const admin = ['feed.post.create', 'content.publish', 'moderation.manage'];
  const member = ['feed.post.create', 'social.participate'];
  const memberWithoutSocial = ['feed.post.create'];
  const support: string[] = [];

  it('Início, a community and Reels are the organization’s voice: content.publish decides', () => {
    for (const surface of ['inicio', 'community', 'reels'] as const) {
      expect(composerEntryFor(surface, admin)).toBe(true);
      expect(composerEntryFor(surface, member)).toBe(false);
      expect(composerEntryFor(surface, memberWithoutSocial)).toBe(false);
      expect(composerEntryFor(surface, support)).toBe(false);
    }
  });

  it('Explorar is the member’s voice: social.participate decides, an admin never sees it', () => {
    expect(composerEntryFor('explorar', member)).toBe(true);
    expect(composerEntryFor('explorar', admin)).toBe(false);
    expect(composerEntryFor('explorar', support)).toBe(false);
  });

  it('both rules also need feed.post.create', () => {
    expect(composerEntryFor('inicio', ['content.publish'])).toBe(false);
    expect(composerEntryFor('explorar', ['social.participate'])).toBe(false);
  });
});

describe('isMemberComposer — the composer variant follows the composed permissions (09-09, D-472)', () => {
  it('a member voice without the organization voice opens the member variant', () => {
    expect(isMemberComposer(['feed.post.create', 'social.participate'])).toBe(true);
  });

  it('an administrator, a member without social and a viewer with no permission do not', () => {
    expect(isMemberComposer(['feed.post.create', 'content.publish', 'moderation.manage'])).toBe(
      false,
    );
    expect(isMemberComposer(['feed.post.create'])).toBe(false);
    expect(isMemberComposer([])).toBe(false);
  });

  it('holding both voices is the organization: the administrator composer', () => {
    expect(isMemberComposer(['social.participate', 'content.publish'])).toBe(false);
  });
});

describe('commentView — the absolute title in the tenant zone (06-09)', () => {
  it('formats 12/10/2026, 19:00 on a São Paulo tenant', () => {
    expect(commentView(comment(), NOW, 'agora', SP).createdAtAbsolute).toBe('12/10/2026, 19:00');
  });

  it('formats 12/10/2026, 18:00 on a Manaus tenant', () => {
    expect(commentView(comment(), NOW, 'agora', MANAUS).createdAtAbsolute).toBe(
      '12/10/2026, 18:00',
    );
  });
});

describe('absoluteTimeFormatter — one formatter per zone', () => {
  it('memoises per zone and keeps zones apart', () => {
    expect(absoluteTimeFormatter(SP)).toBe(absoluteTimeFormatter(SP));
    expect(absoluteTimeFormatter(MANAUS)).not.toBe(absoluteTimeFormatter(SP));
    expect(absoluteTimeFormatter(MANAUS).resolvedOptions().timeZone).toBe(MANAUS);
  });
});

describe('postCardBase — the audience and the removal control ride the card (09-09)', () => {
  it('carries neither key on an organization post', () => {
    const base = postCardBase(post(), NOW, tf, null);
    expect('removal' in base).toBe(false);
    expect('audience' in base).toBe(false);
  });

  it('copies the stamped audience of a member post', () => {
    const base = postCardBase({ ...post(), audience: 'followers' }, NOW, tf, null);
    expect(base.audience).toBe('followers');
    expect('removal' in base).toBe(false);
  });

  it('copies removal: moderation from the API, whatever the viewer role is', () => {
    const base = postCardBase(
      { ...post(), audience: 'followers', removal: 'moderation' },
      NOW,
      tf,
      null,
    );
    expect(base.removal).toBe('moderation');
    expect(base.audience).toBe('followers');
  });
});

describe('postCardView - the pin datum rides the card only when the API sent it (12.7, D-912, D-925)', () => {
  it('copies canPin and pinned when the payload carries them', () => {
    const view = postCardView({ ...post(), canPin: true, pinned: true }, NOW, tf, null, SP);
    expect(view.canPin).toBe(true);
    expect(view.pinned).toBe(true);
  });

  it('copies canPin alone for an own post that is not pinned', () => {
    const view = postCardView({ ...post(), canPin: true }, NOW, tf, null, SP);
    expect(view.canPin).toBe(true);
    expect('pinned' in view).toBe(false);
  });

  it('carries neither key for a payload without them (an API older than the web)', () => {
    const view = postCardView(post(), NOW, tf, null, SP);
    expect('canPin' in view).toBe(false);
    expect('pinned' in view).toBe(false);
  });

  it('never derives the row from canManage', () => {
    const view = postCardView({ ...post(), canManage: true }, NOW, tf, null, SP);
    expect('canPin' in view).toBe(false);
  });
});

describe('postCardBase — the inline player labels (08-08, UI-D-282)', () => {
  const EMBED = 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0';
  const withPreview = (embedUrl?: string, title: string | null = 'Encontro') =>
    ({
      ...post(),
      linkPreview: {
        status: 'resolved',
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        title,
        description: null,
        siteName: null,
        hostname: 'youtube.com',
        provider: 'youtube',
        imageAssetId: null,
        ...(embedUrl ? { embedUrl } : {}),
      },
    }) satisfies FeedPost;

  it('passes embedUrl and the pt-BR play, untitled and frame labels', () => {
    const card = postCardBase(withPreview(EMBED), NOW, tf, null);
    const link = card.media.linkPreview;
    expect(link?.preview.embedUrl).toBe(EMBED);
    expect(link?.playLabel).toBe('Assistir Encontro aqui');
    expect(link?.playUntitledLabel).toBe('Assistir vídeo aqui');
    expect(link?.frameTitle).toBe('YouTube: Encontro');
  });

  it('without embedUrl the card gets no player labels (the shipped external card)', () => {
    const link = postCardBase(withPreview(), NOW, tf, null).media.linkPreview;
    expect(link?.preview.embedUrl).toBeUndefined();
    expect(link?.playLabel).toBeUndefined();
    expect(link?.frameTitle).toBeUndefined();
  });
});

describe('postCardView — the locked sample (08.2-09, UI-D-374)', () => {
  const origin = 'https://rede-demo.test';

  it('a post marked access: sample is read-only and carries no share url', () => {
    const view = postCardView({ ...post(), access: 'sample' }, NOW, tf, origin, SP);
    expect(view.readOnly).toBe(true);
    expect(view.shareUrl).toBeNull();
  });

  it('an ordinary post keeps its share url and is not read-only', () => {
    const view = postCardView(post(), NOW, tf, origin, SP);
    expect(view.shareUrl).toBe(`${origin}/post/${post().id}`);
    expect('readOnly' in view).toBe(false);
  });
});

describe('postCardView — the author’s Instagram line (2026-10-09)', () => {
  const OTHER = '0e000000-0000-4000-8000-0000000000b2';
  const byOther = (): FeedPost => ({
    ...post(),
    id: '0e000000-0000-4000-8000-0000000000a2',
    author: { membershipId: OTHER, displayName: 'Bruno Lima', avatarAssetId: null },
  });

  it('maps the author’s handle to the label, the address and the catalog’s accessible name', () => {
    const instagrams = new Map([[MEMBERSHIP, 'ana.souza']]);
    const view = postCardView(post(), NOW, tf, null, SP, null, null, instagrams);
    expect(view.author.handle).toEqual({
      label: '@ana.souza',
      href: 'https://instagram.com/ana.souza',
      ariaLabel: 'Ver @ana.souza no Instagram',
    });
    // The Reel's mapping carries the same line.
    expect(postCardBase(post(), NOW, tf, null, instagrams).author.handle).toEqual(
      view.author.handle,
    );
    // The crown and the handle sit side by side on the same author.
    expect(
      postCardView(post(), NOW, tf, null, SP, 'Administrador', null, instagrams).author,
    ).toMatchObject({ adminLabel: 'Administrador', handle: { label: '@ana.souza' } });
  });

  it('without the map, or without the author in it, the card has no handle at all', () => {
    expect('handle' in postCardView(post(), NOW, tf, null, SP).author).toBe(false);
    const others = new Map([[OTHER, 'bruno.lima']]);
    expect('handle' in postCardView(post(), NOW, tf, null, SP, null, null, others).author).toBe(
      false,
    );
  });

  it('no leak between authors: each card reads its own author’s handle', () => {
    const instagrams = new Map([
      [MEMBERSHIP, 'ana.souza'],
      [OTHER, 'bruno.lima'],
    ]);
    const cards = [post(), byOther(), post()].map((item) =>
      postCardView(item, NOW, tf, null, SP, null, null, instagrams),
    );
    expect(cards.map((card) => card.author.handle?.label)).toEqual([
      '@ana.souza',
      '@bruno.lima',
      '@ana.souza',
    ]);
  });

  it('a value that is not a handle never becomes a link', () => {
    const forged = new Map([[MEMBERSHIP, 'javascript:alert(1)']]);
    expect('handle' in postCardView(post(), NOW, tf, null, SP, null, null, forged).author).toBe(
      false,
    );
  });
});

/**
 * 11.1-10 (UI-D-888, UI-D-889, A-UI-11, BPERM-21): `postActionsView` maps the finished per-post fact
 * `post.community.actions` to the controls a card draws. Absent reads as all true (an API older than
 * the web, a post with no community, a member community), the row closes only when all three are
 * false, and the comment count stays the button that opens the read-only list.
 */
describe('postActionsView (11.1-10)', () => {
  const community = (actions?: { like: boolean; comment: boolean; share: boolean }) => ({
    id: '33333333-3333-4333-8333-333333333333',
    name: 'Turma',
    slug: 'turma',
    ...(actions === undefined ? {} : { actions }),
  });
  const cases: Array<[boolean, boolean, boolean]> = [];
  for (const like of [true, false])
    for (const comment of [true, false])
      for (const share of [true, false]) cases.push([like, comment, share]);

  it.each(cases)(
    'like=%s comment=%s share=%s: the row is absent only for all three false',
    (like, comment, share) => {
      const view = postActionsView({
        community: community({ like, comment, share }),
        commentCount: 4,
      });
      expect(view).toEqual({
        like,
        comment,
        share,
        showRow: like || comment || share,
        commentCountOpensList: !(like || comment || share),
      });
    },
  );

  it('absent actions, a post with no community and a member community all read as all true', () => {
    for (const post of [
      { community: community(), commentCount: 3 },
      { community: null, commentCount: 3 },
    ]) {
      expect(postActionsView(post)).toEqual({
        like: true,
        comment: true,
        share: true,
        showRow: true,
        commentCountOpensList: false,
      });
    }
  });

  it('the comment count opens the list only when comments exist and the row is absent', () => {
    const none = { like: false, comment: false, share: false };
    expect(
      postActionsView({ community: community(none), commentCount: 0 }).commentCountOpensList,
    ).toBe(false);
    expect(
      postActionsView({ community: community(none), commentCount: 1 }).commentCountOpensList,
    ).toBe(true);
    expect(
      postActionsView({
        community: community({ like: true, comment: false, share: false }),
        commentCount: 9,
      }).commentCountOpensList,
    ).toBe(false);
  });
});

/**
 * 11.1-14 (UI-D-889, D-888): the per-post fact rides on the card view, so every surface that draws a
 * card (the community page list, Inicio, Explorar, the post detail and its deep link) reads one
 * fact. Absent reads as all true: a post with no community, a member community or an API that
 * predates the fact keeps the shipped card exactly, with no `actions` key at all.
 */
describe('postCardView carries the per-post fact (11.1-14)', () => {
  const withActions = (actions?: {
    like: boolean;
    comment: boolean;
    share: boolean;
  }): FeedPost => ({
    ...post(),
    community: {
      id: '33333333-3333-4333-8333-333333333333',
      name: 'Turma',
      slug: 'turma',
      ...(actions === undefined ? {} : { actions }),
    },
  });

  it('a post whose community fact withholds comment carries actions with comment false', () => {
    const view = postCardView(
      withActions({ like: true, comment: false, share: true }),
      NOW,
      tf,
      null,
      SP,
    );
    expect(view.actions).toEqual({ like: true, comment: false, share: true });
  });

  it('share false is carried and withholds the share url (D-888); the server builds nothing either way (D-889)', () => {
    const origin = 'https://turma.example.com';
    const id = '0e000000-0000-4000-8000-0000000000a1';
    const noShare = postCardView(
      withActions({ like: true, comment: true, share: false }),
      NOW,
      tf,
      origin,
      SP,
    );
    expect(noShare.actions).toEqual({ like: true, comment: true, share: false });
    // The screen hides the entry: no url, so no surface offers a copy row (WR-01, UI-D-888).
    expect(noShare.shareUrl).toBeNull();
    // Positive controls, each flipping one term back: share true, no fact, no community.
    for (const candidate of [
      withActions({ like: false, comment: false, share: true }),
      withActions({ like: true, comment: false, share: true }),
      withActions(),
      post(),
    ]) {
      expect(postCardView(candidate, NOW, tf, origin, SP).shareUrl).toBe(`${origin}/post/${id}`);
    }
    // Only the share term governs it: like or comment false keeps the url.
    for (const actions of [
      { like: false, comment: true, share: true },
      { like: true, comment: false, share: true },
    ]) {
      expect(postCardView(withActions(actions), NOW, tf, origin, SP).shareUrl).toBe(
        `${origin}/post/${id}`,
      );
    }
    // All three false withholds the url too; the other null conditions are unchanged.
    expect(
      postCardView(withActions({ like: false, comment: false, share: false }), NOW, tf, origin, SP)
        .shareUrl,
    ).toBeNull();
    expect(postCardView(withActions(), NOW, tf, null, SP).shareUrl).toBeNull();
    expect(
      postCardView({ ...withActions(), access: 'sample' }, NOW, tf, origin, SP).shareUrl,
    ).toBeNull();
  });

  it('a post with no community, a member community, no fact or all true has no actions key', () => {
    for (const candidate of [
      post(),
      withActions(),
      withActions({ like: true, comment: true, share: true }),
    ]) {
      expect('actions' in postCardView(candidate, NOW, tf, null, SP)).toBe(false);
    }
  });

  it('all three false is carried whole, for the row-less card', () => {
    const view = postCardView(
      withActions({ like: false, comment: false, share: false }),
      NOW,
      tf,
      null,
      SP,
    );
    expect(view.actions).toEqual({ like: false, comment: false, share: false });
  });

  it('the community segment and the wording do not change with the fact', () => {
    const open = postCardView(withActions(), NOW, tf, null, SP);
    const closed = postCardView(
      withActions({ like: false, comment: false, share: false }),
      NOW,
      tf,
      null,
      SP,
    );
    expect(closed.community).toEqual(open.community);
    expect(closed.ariaLabel).toBe(open.ariaLabel);
  });
});
