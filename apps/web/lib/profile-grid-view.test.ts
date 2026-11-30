import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mediaPosterUrl } from '@rede-social/contracts/media';
import { KERNEL_PERMISSIONS } from '@rede-social/contracts/moderation';
import type { FeedPost, PostMediaItem } from '@rede-social/module-feed/contracts';
import { SOCIAL_PERMISSIONS } from '@rede-social/module-social/contracts';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import {
  gridTileView,
  type ProfileGridAskInput,
  profileGridAsk,
  TILE_EXCERPT_MAX,
  type TileKindName,
  type TileTranslator,
  tileExcerpt,
  tileKind,
  tileName,
} from './profile-grid-view';

/**
 * 12.6 (D-897, D-900): `profileGridAsk` is the ONE gate that decides whether a screen asks the API for
 * the grid. The table has a row for every cell of the rule.
 */

const PARTICIPATE = SOCIAL_PERMISSIONS.participate;
const MODERATE = KERNEL_PERMISSIONS.moderationManage;
const on = (...keys: string[]) => keys.map((key) => ({ key }));

type Row = [string, ProfileGridAskInput, boolean];

const rows: Row[] = [
  // The caller's OWN profile.
  [
    'own: a member with feed, social and social.participate asks',
    { target: 'own', role: 'member', permissions: [PARTICIPATE], modules: on('feed', 'social') },
    true,
  ],
  [
    'own: a member with social OFF asks nothing (no grid, no skeleton, no request)',
    { target: 'own', role: 'member', permissions: [PARTICIPATE], modules: on('feed') },
    false,
  ],
  [
    'own: a member without social.participate asks nothing',
    { target: 'own', role: 'member', permissions: [], modules: on('feed', 'social') },
    false,
  ],
  [
    'own: a member with social.participate but the feed module off asks nothing',
    { target: 'own', role: 'member', permissions: [PARTICIPATE], modules: on('social') },
    false,
  ],
  [
    'own: the admin keeps asking with social OFF',
    { target: 'own', role: 'admin_tenant', permissions: [MODERATE], modules: on('feed') },
    true,
  ],
  [
    'own: the admin with social ON asks',
    { target: 'own', role: 'admin_tenant', permissions: [], modules: on('feed', 'social') },
    true,
  ],
  [
    'own: a support user asks (the section decides whether an empty answer draws)',
    { target: 'own', role: 'support_tenant', permissions: [], modules: on('feed') },
    true,
  ],
  [
    'own: the admin with the feed module off asks nothing',
    { target: 'own', role: 'admin_tenant', permissions: [], modules: on('social') },
    false,
  ],
  [
    'own: no modules at all asks nothing',
    { target: 'own', role: 'admin_tenant', permissions: [PARTICIPATE, MODERATE], modules: [] },
    false,
  ],
  // ANOTHER member's profile.
  [
    'member: a member with feed, social and social.participate asks',
    { target: 'member', role: 'member', permissions: [PARTICIPATE], modules: on('feed', 'social') },
    true,
  ],
  [
    'member: the moderator (moderation.manage, no social.participate) asks',
    {
      target: 'member',
      role: 'admin_tenant',
      permissions: [MODERATE],
      modules: on('feed', 'social'),
    },
    true,
  ],
  [
    'member: a support viewer holding neither permission asks nothing',
    { target: 'member', role: 'support_tenant', permissions: [], modules: on('feed', 'social') },
    false,
  ],
  [
    'member: a member without social.participate and without moderation.manage asks nothing',
    { target: 'member', role: 'member', permissions: [], modules: on('feed', 'social') },
    false,
  ],
  [
    'member: social OFF asks nothing even for the moderator',
    { target: 'member', role: 'admin_tenant', permissions: [MODERATE], modules: on('feed') },
    false,
  ],
  [
    'member: social OFF asks nothing for a member',
    { target: 'member', role: 'member', permissions: [PARTICIPATE], modules: on('feed') },
    false,
  ],
  [
    'member: the feed module OFF asks nothing',
    {
      target: 'member',
      role: 'admin_tenant',
      permissions: [MODERATE, PARTICIPATE],
      modules: on('social'),
    },
    false,
  ],
  [
    'member: an unrelated module list asks nothing',
    {
      target: 'member',
      role: 'member',
      permissions: [PARTICIPATE],
      modules: on('events', 'communities'),
    },
    false,
  ],
];

describe('profileGridAsk (D-897, D-900)', () => {
  it.each(rows)('%s', (_label, input, expected) => {
    expect(profileGridAsk(input)).toBe(expected);
  });

  it('uses the published permission words, which are pinned here once', () => {
    // A drifted constant must fail a test instead of silently moving the whole table with it.
    expect(PARTICIPATE).toBe('social.participate');
    expect(MODERATE).toBe('moderation.manage');
  });
});

/* ── The tile functions (D-905..D-907, GRID-19, GRID-20; EP-052, EP-053; UIC-28, UIC-31, UIC-32) ──── */

/**
 * The `profile` catalog keys the tile reads (`grid.tile.*`) are added by plan 09; until then these
 * tests run the REAL next-intl translator over the UI-SPEC copy declared inline, so the ICU select and
 * the interpolation are the library's own, not a hand-written fake.
 */
const t: TileTranslator = createTranslator({
  locale: 'pt-BR',
  messages: {
    profile: {
      grid: {
        tile: {
          kind: '{kind, select, photo {foto} carousel {carrossel de fotos} video {vídeo} text {texto} link {link} file {arquivo} processing {vídeo em processamento} failed {vídeo com falha} other {publicação}}',
          name: 'Publicação de {name}, {kind}',
          nameWithCaption: 'Publicação de {name}, {kind}: {excerpt}',
          namePinned: 'Publicação de {name}, {kind}, fixada',
          nameWithCaptionPinned: 'Publicação de {name}, {kind}, fixada: {excerpt}',
        },
      },
    },
  },
  namespace: 'profile',
} as never);

const POST_ID = '11111111-1111-4111-8111-111111111111';
const AUTHOR_ID = '22222222-2222-4222-8222-222222222222';
const ASSET_A = '33333333-3333-4333-8333-333333333333';
const ASSET_B = '44444444-4444-4444-8444-444444444444';
const ASSET_FILE = '55555555-5555-4555-8555-555555555555';

function media(
  over: Partial<PostMediaItem> & Pick<PostMediaItem, 'assetId' | 'kind'>,
): PostMediaItem {
  return {
    position: 0,
    status: 'ready',
    width: 1080,
    height: 1080,
    mime:
      over.kind === 'video' ? 'video/mp4' : over.kind === 'file' ? 'application/pdf' : 'image/jpeg',
    bytes: 1000,
    filename: null,
    variantWidths: over.kind === 'image' ? [320, 640, 1600] : [],
    ...over,
  };
}

function post(over: Partial<FeedPost> = {}): FeedPost {
  return {
    id: POST_ID,
    createdAt: '2026-11-27T12:00:00.000Z',
    editedAt: null,
    caption: '',
    author: { membershipId: AUTHOR_ID, displayName: 'Helena Küster', avatarAssetId: null },
    likeCount: 0,
    commentCount: 0,
    viewerLiked: false,
    communityId: null,
    community: null,
    canManage: false,
    mediaKind: 'none',
    media: [],
    linkPreview: null,
    ...over,
  };
}

const PREVIEW = {
  status: 'resolved' as const,
  url: 'https://exemplo.test/artigo',
  title: 'Um artigo',
  description: null,
  siteName: null,
  hostname: 'exemplo.test',
  provider: null,
  imageAssetId: null,
};

const photo = (assetId = ASSET_A) => media({ assetId, kind: 'image' });
const video = (status: PostMediaItem['status']) =>
  media({ assetId: ASSET_B, kind: 'video', status });

describe('tileKind (D-905, D-906, D-907)', () => {
  const cases: [string, FeedPost, TileKindName][] = [
    ['photo: a gallery with one image', post({ mediaKind: 'gallery', media: [photo()] }), 'photo'],
    [
      'carousel: a gallery with two images',
      post({ mediaKind: 'gallery', media: [photo(ASSET_A), photo(ASSET_B)] }),
      'carousel',
    ],
    ['video: a ready video', post({ mediaKind: 'video', media: [video('ready')] }), 'video'],
    [
      'processing: a pending video',
      post({ mediaKind: 'video', media: [video('pending')] }),
      'processing',
    ],
    [
      'processing: a processing video',
      post({ mediaKind: 'video', media: [video('processing')] }),
      'processing',
    ],
    ['failed: a failed video', post({ mediaKind: 'video', media: [video('failed')] }), 'failed'],
    [
      'failed: a rejected video',
      post({ mediaKind: 'video', media: [video('rejected')] }),
      'failed',
    ],
    [
      'failed: a deleted video asset row',
      post({ mediaKind: 'video', media: [video('deleted')] }),
      'failed',
    ],
    [
      'failed: a video post whose media has no video row (the asset was removed), never a throw',
      post({ mediaKind: 'video', media: [] }),
      'failed',
    ],
    ['text: a caption only', post({ caption: 'Bom dia, pessoal' }), 'text'],
    [
      'link: a caption with a resolved link preview',
      post({ caption: 'Leiam isto https://exemplo.test/artigo', linkPreview: PREVIEW }),
      'link',
    ],
    [
      'text: a caption with a link preview that did not resolve',
      post({ caption: 'Leiam isto', linkPreview: { ...PREVIEW, status: 'pending' } }),
      'text',
    ],
    [
      'file: an attachment and an empty caption',
      post({ media: [media({ assetId: ASSET_FILE, kind: 'file', filename: 'guia.pdf' })] }),
      'file',
    ],
    [
      'file: an attachment and a whitespace-only caption',
      post({
        caption: '   \n ',
        media: [media({ assetId: ASSET_FILE, kind: 'file', filename: 'guia.pdf' })],
      }),
      'file',
    ],
    [
      'text: an attachment WITH a caption draws the caption',
      post({
        caption: 'Segue o guia',
        media: [media({ assetId: ASSET_FILE, kind: 'file', filename: 'guia.pdf' })],
      }),
      'text',
    ],
    ['text: a post with nothing at all is defended, never a throw', post(), 'text'],
    [
      'photo wins over a link preview',
      post({
        caption: 'https://exemplo.test',
        mediaKind: 'gallery',
        media: [photo()],
        linkPreview: PREVIEW,
      }),
      'photo',
    ],
    [
      'a gallery whose images were all removed falls back to the caption',
      post({ caption: 'Só o texto ficou', mediaKind: 'gallery', media: [] }),
      'text',
    ],
  ];

  it.each(cases)('%s', (_label, input, expected) => {
    expect(tileKind(input)).toBe(expected);
  });

  it('covers all eight kinds', () => {
    expect(new Set(cases.map(([, , kind]) => kind))).toEqual(
      new Set(['photo', 'carousel', 'video', 'processing', 'failed', 'text', 'link', 'file']),
    );
  });
});

describe('tileExcerpt (GRID-20, EP-052, EP-053, UIC-28, UIC-31)', () => {
  const words = (count: number) => Array.from({ length: count }, (_, i) => `p${i}`).join(' ');
  const graphemeCount = (value: string) => Array.from(new Intl.Segmenter().segment(value)).length;

  it('the cap is 120', () => {
    expect(TILE_EXCERPT_MAX).toBe(120);
  });

  it.each([
    ['empty', ''],
    ['whitespace only', '  \n\t  '],
  ])('EP-052: %s gives the empty string', (_label, caption) => {
    expect(tileExcerpt(caption)).toBe('');
  });

  it.each([1, 119, 120])('a caption of %i characters is returned whole', (size) => {
    const caption = 'a'.repeat(size);
    expect(tileExcerpt(caption)).toBe(caption);
  });

  it('121 characters with no space keep the first 120 graphemes and no ellipsis', () => {
    const out = tileExcerpt('a'.repeat(121));
    expect(out).toBe('a'.repeat(120));
    expect(out).not.toMatch(/[.…]/);
  });

  it('121 characters with spaces cut on a word boundary at or before 120', () => {
    const caption = words(60); // well over 120 characters
    const out = tileExcerpt(caption);
    expect(graphemeCount(out)).toBeLessThanOrEqual(120);
    expect(caption.startsWith(out)).toBe(true);
    // The next character of the caption is a space or the cut sits exactly on a boundary: no word split.
    expect(caption.charAt(out.length)).toBe(' ');
    expect(out.endsWith(' ')).toBe(false);
  });

  it('a space exactly after the 120th grapheme keeps all 120', () => {
    const caption = `${'a'.repeat(120)} resto da frase`;
    expect(tileExcerpt(caption)).toBe('a'.repeat(120));
  });

  it('newlines and runs of whitespace collapse to single spaces and the ends are trimmed', () => {
    expect(tileExcerpt('  Olá\n\nmundo\t\t  lindo \r\n')).toBe('Olá mundo lindo');
  });

  it('a bare URL is kept as text and is not rewritten', () => {
    expect(tileExcerpt('https://exemplo.test/a?b=1')).toBe('https://exemplo.test/a?b=1');
  });

  it('EP-053: an emoji ZWJ family at the cut is kept whole or dropped whole (UIC-31)', () => {
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}';
    // 119 letters, then a family cluster: the cluster is the 120th grapheme and fits.
    const fits = tileExcerpt(`${'a'.repeat(119)}${family}bbb`);
    expect(fits).toBe(`${'a'.repeat(119)}${family}`);
    // 120 letters, then the family: the cluster is the 121st and drops entirely.
    const drops = tileExcerpt(`${'a'.repeat(120)}${family}`);
    expect(drops).toBe('a'.repeat(120));
    for (const out of [fits, drops]) expect(out).not.toMatch(/\u200D$/);
  });

  it('EP-053: a combining accent (NFD) is never cut from its base letter (UIC-31)', () => {
    const nfd = 'e\u0301'; // one grapheme
    const out = tileExcerpt(`${'a'.repeat(119)}${nfd}tail`);
    expect(out).toBe(`${'a'.repeat(119)}${nfd}`);
    expect(graphemeCount(out)).toBe(120);
    const dropped = tileExcerpt(`${'a'.repeat(120)}${nfd}`);
    expect(dropped).toBe('a'.repeat(120));
    expect(dropped).not.toMatch(/[\u0300-\u036f]$/);
  });

  it('EP-053: a flag (two regional indicators) is one cluster and is never halved', () => {
    const flag = '\u{1F1E7}\u{1F1F7}';
    expect(tileExcerpt(`${'a'.repeat(119)}${flag}tail`)).toBe(`${'a'.repeat(119)}${flag}`);
    expect(tileExcerpt(`${'a'.repeat(120)}${flag}`)).toBe('a'.repeat(120));
  });

  it('EP-053: a right-to-left caption keeps whole clusters at the cut (UIC-31)', () => {
    const arabic = 'مرحبا بالعالم '.repeat(20);
    const out = tileExcerpt(arabic);
    expect(graphemeCount(out)).toBeLessThanOrEqual(120);
    expect(arabic.replace(/\s+/g, ' ').trim().startsWith(out)).toBe(true);
    expect(out.endsWith(' ')).toBe(false);
  });

  it('EP-053: the NFC and the NFD form of one caption give excerpts of equal grapheme length', () => {
    const nfc = `${'ação é útil '.repeat(30)}`.normalize('NFC');
    const nfd = nfc.normalize('NFD');
    expect(nfd).not.toBe(nfc);
    expect(graphemeCount(tileExcerpt(nfd))).toBe(graphemeCount(tileExcerpt(nfc)));
  });
});

describe('tileName (UIC-28, UIC-32)', () => {
  it('without a caption: "Publicação de {name}, {kind}" with no colon', () => {
    const input = post({ mediaKind: 'gallery', media: [photo()] });
    expect(tileName(input, 'photo', t)).toBe('Publicação de Helena Küster, foto');
  });

  it('with a caption: the excerpt follows a colon', () => {
    const input = post({ caption: 'Bom dia,\npessoal', mediaKind: 'gallery', media: [photo()] });
    expect(tileName(input, 'photo', t)).toBe('Publicação de Helena Küster, foto: Bom dia, pessoal');
  });

  it.each([
    ['photo', 'foto'],
    ['carousel', 'carrossel de fotos'],
    ['video', 'vídeo'],
    ['text', 'texto'],
    ['link', 'link'],
    ['file', 'arquivo'],
    ['processing', 'vídeo em processamento'],
    ['failed', 'vídeo com falha'],
  ] as const)('the kind word of %s is "%s"', (kind, word) => {
    expect(tileName(post(), kind, t)).toBe(`Publicação de Helena Küster, ${word}`);
  });

  it('UIC-28: the name holds the whole caption of a text tile that fits the clamp', () => {
    const caption = 'palavra '.repeat(14).trim(); // 111 characters
    const name = tileName(post({ caption }), 'text', t);
    expect(name.endsWith(`: ${caption}`)).toBe(true);
  });

  it('UIC-28: a longer caption is capped at 120 characters on a word boundary', () => {
    const caption = 'palavra '.repeat(40).trim();
    const name = tileName(post({ caption }), 'text', t);
    const excerpt = name.slice(name.indexOf(': ') + 2);
    expect(Array.from(new Intl.Segmenter().segment(excerpt)).length).toBeLessThanOrEqual(120);
    expect(excerpt.split(' ').every((word) => word === 'palavra')).toBe(true);
  });

  it('UIC-32: a 60-character display name stays one phrase, never cut', () => {
    const displayName = 'Maria Eduarda de Albuquerque Montenegro Vasconcelos Pereira!';
    expect(displayName).toHaveLength(60);
    const input = post({ author: { membershipId: AUTHOR_ID, displayName, avatarAssetId: null } });
    expect(tileName(input, 'text', t)).toBe(`Publicação de ${displayName}, texto`);
  });

  it('a display name with braces or markup is plain text, never parsed', () => {
    const displayName = '{kind} <b>Ana</b>';
    const input = post({ author: { membershipId: AUTHOR_ID, displayName, avatarAssetId: null } });
    expect(tileName(input, 'text', t)).toBe(`Publicação de ${displayName}, texto`);
  });
});

describe('gridTileView (GRID-19)', () => {
  const fixtures: [TileKindName, FeedPost][] = [
    ['photo', post({ caption: 'uma foto', mediaKind: 'gallery', media: [photo()] })],
    ['carousel', post({ mediaKind: 'gallery', media: [photo(ASSET_A), photo(ASSET_B)] })],
    ['video', post({ mediaKind: 'video', media: [video('ready')] })],
    ['processing', post({ mediaKind: 'video', media: [video('processing')] })],
    ['failed', post({ mediaKind: 'video', media: [] })],
    ['text', post({ caption: 'só texto' })],
    ['link', post({ caption: 'veja https://exemplo.test/artigo', linkPreview: PREVIEW })],
    ['file', post({ media: [media({ assetId: ASSET_FILE, kind: 'file', filename: 'guia.pdf' })] })],
  ];

  it.each(fixtures)('the %s view carries the post id, the link and a name', (kind, input) => {
    const view = gridTileView(input, t);
    expect(view.id).toBe(POST_ID);
    expect(view.href).toBe(`/post/${POST_ID}`);
    expect(view.name).toContain('Publicação de Helena Küster, ');
    expect(view.kind).toBe(kind === 'link' ? 'text' : kind);
  });

  it('a photo and a carousel carry the FIRST image as an asset id with its widths', () => {
    const single = gridTileView(fixtures[0]?.[1] as FeedPost, t);
    expect(single.photo).toEqual({ assetId: ASSET_A, variantWidths: [320, 640, 1600] });
    const many = gridTileView(fixtures[1]?.[1] as FeedPost, t);
    expect(many.photo).toEqual({ assetId: ASSET_A, variantWidths: [320, 640, 1600] });
  });

  it('only a ready video has a poster, and it is exactly what mediaPosterUrl derives', () => {
    const ready = gridTileView(fixtures[2]?.[1] as FeedPost, t);
    expect(ready.posterSrc).toBe(mediaPosterUrl(ASSET_B));
    for (const [kind, input] of fixtures) {
      if (kind === 'video') continue;
      expect(gridTileView(input, t).posterSrc).toBeNull();
    }
  });

  it('only a photo or a carousel has a photo', () => {
    for (const [kind, input] of fixtures) {
      const view = gridTileView(input, t);
      expect(view.photo === null).toBe(kind !== 'photo' && kind !== 'carousel');
    }
  });

  it('the excerpt is drawn for text, link and file tiles only', () => {
    expect(gridTileView(fixtures[5]?.[1] as FeedPost, t).excerpt).toBe('só texto');
    expect(gridTileView(fixtures[6]?.[1] as FeedPost, t).excerpt).toBe(
      'veja https://exemplo.test/artigo',
    );
    expect(gridTileView(fixtures[7]?.[1] as FeedPost, t).excerpt).toBe('');
    expect(gridTileView(fixtures[0]?.[1] as FeedPost, t).excerpt).toBe('');
  });

  it('no view holds a URL, a Mux host or a thumbnail address anywhere (JSON scan)', () => {
    for (const [, input] of fixtures.filter(([kind]) => kind !== 'link')) {
      const scan = JSON.stringify(gridTileView(input, t));
      expect(scan).not.toContain('http');
      expect(scan).not.toContain('image.mux.com');
      expect(scan).not.toContain('thumbnail.jpg');
    }
  });

  it('a post with no media, no caption and no link never throws', () => {
    expect(gridTileView(post(), t)).toMatchObject({ kind: 'text', excerpt: '', photo: null });
  });
});

describe('the pinned tile (12.7, D-919, D-925, UIC-12, UIC-13)', () => {
  const pinned = (over: Partial<FeedPost> = {}) => post({ pinned: true, ...over });

  it.each([
    ['photo', 'foto'],
    ['carousel', 'carrossel de fotos'],
    ['video', 'vídeo'],
    ['text', 'texto'],
    ['link', 'link'],
    ['file', 'arquivo'],
    ['processing', 'vídeo em processamento'],
    ['failed', 'vídeo com falha'],
  ] as const)('a pinned %s tile without a caption says "fixada" after the kind', (kind, word) => {
    expect(tileName(pinned(), kind, t)).toBe(`Publicação de Helena Küster, ${word}, fixada`);
  });

  it.each([
    ['photo', 'foto'],
    ['carousel', 'carrossel de fotos'],
    ['video', 'vídeo'],
    ['text', 'texto'],
    ['link', 'link'],
    ['file', 'arquivo'],
  ] as const)('a pinned %s tile with a caption puts "fixada" before the colon', (kind, word) => {
    expect(tileName(pinned({ caption: 'Bom dia,\npessoal' }), kind, t)).toBe(
      `Publicação de Helena Küster, ${word}, fixada: Bom dia, pessoal`,
    );
  });

  it('UIC-12: "fixada" sits outside the 120-grapheme cap; a 200-character caption is still cut on a word boundary', () => {
    const caption = 'palavra '.repeat(25).trim(); // 199 characters
    const name = tileName(pinned({ caption }), 'text', t);
    expect(name.startsWith('Publicação de Helena Küster, texto, fixada: ')).toBe(true);
    const excerpt = name.slice(name.indexOf(': ') + 2);
    expect(Array.from(new Intl.Segmenter().segment(excerpt)).length).toBeLessThanOrEqual(120);
    expect(excerpt.split(' ').every((word) => word === 'palavra')).toBe(true);
    expect(excerpt).toBe(tileExcerpt(caption));
  });

  it('an unpinned tile (no key, or a payload of an older API) keeps the Phase 12.6 name byte for byte', () => {
    expect(tileName(post(), 'text', t)).toBe('Publicação de Helena Küster, texto');
    expect(tileName(post({ caption: 'oi' }), 'text', t)).toBe(
      'Publicação de Helena Küster, texto: oi',
    );
  });

  it('gridTileView carries pinned: true for a pinned payload and its name says fixada', () => {
    const view = gridTileView(pinned({ caption: 'só texto' }), t);
    expect(view.pinned).toBe(true);
    expect(view.name).toBe('Publicação de Helena Küster, texto, fixada: só texto');
    expect(view.excerpt).toBe('só texto');
  });

  it('gridTileView has NO pinned key (not false) for an unpinned or an older payload', () => {
    for (const input of [
      post({ caption: 'oi' }),
      post({ mediaKind: 'gallery', media: [photo()] }),
    ]) {
      const view = gridTileView(input, t);
      expect('pinned' in view).toBe(false);
      expect(Object.keys(view).sort()).toEqual(
        ['excerpt', 'href', 'id', 'kind', 'name', 'photo', 'posterSrc'].sort(),
      );
    }
  });

  it("nothing in the file sorts, reorders or counts pins: the order is the API's (UI-D-917)", () => {
    const source = readFileSync(join(process.cwd(), 'lib', 'profile-grid-view.ts'), 'utf8');
    expect(source).not.toMatch(/\.sort\(|\.toSorted\(|\.reverse\(|\.toReversed\(/);
    expect(source).not.toMatch(/filter\([^)]*pinned/);
    expect(source).not.toMatch(/pinnedCount|countPinned|\.length[^;\n]*pinned/);
  });
});
