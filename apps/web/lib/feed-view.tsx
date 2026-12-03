import { attachmentKindFor } from '@rede-social/contracts/media';
import { avatarUrlFor } from '@rede-social/contracts/profiles';
import type { FeedComment, FeedPost, PostMediaItem } from '@rede-social/module-feed/contracts';
import type {
  AttachmentDescriptor,
  CommentView,
  PostCardMediaView,
  PostCardView,
  PostMediaImage,
} from '@rede-social/module-feed/ui';
import type { getTranslations } from 'next-intl/server';
import { FeedVideo } from '@/components/media/FeedVideo';
import { type AdminIconChoice, adminIconFor } from '@/lib/admin-icon';
import {
  type InstagramByMember,
  type InstagramLink,
  instagramLabel,
  instagramUrl,
  isInstagramHandle,
} from '@/lib/profile-instagram';

/**
 * `FeedPost` / `FeedComment` (the wire contracts) → the views the presentational components need.
 *
 * **Why this is its own module and not part of `lib/registry.tsx`.** The home slot renders page 1
 * and `inicio/feed-actions.ts` renders every page after it; if each built its own view the two
 * would drift on the time zone, on the media node or on the profile route the first time one of
 * them changed — the same failure mode the "one fetch implementation" rule (D-58, Pitfall 9)
 * exists to prevent, one layer up. Registry imports the actions and the actions import this, so
 * there is no cycle and exactly one mapping.
 *
 * Everything locale- or route-shaped lives HERE rather than in the module package: `@rede-social/module-feed`
 * ships no language (PWA-03) and knows no route table (MOD-02).
 *
 * The only VALUE this file imports from the module is nothing at all — the module types are
 * type-only imports, erased at build, so `lib/registry.tsx` stays the single composition point that
 * imports a module's `ui` package for real (D-42).
 */

type Translator = Awaited<ReturnType<typeof getTranslations>>;

/**
 * A post's and a comment's absolute timestamp, in the TENANT's zone (06-09, UI-D-203).
 *
 * The zone is `bootstrap.tenant.timezone` — the tenant's own `tenants.timezone` row, parsed on the
 * server — and every caller passes it in: a page or a home renderer from the bootstrap it already
 * holds, a server action from `getBootstrap()` (cached per request). Nothing here reads a zone
 * from a request parameter or from the device (T-06-57). Formatting is still timezone-PINNED rather
 * than local, because the same ISO instant must render identically on the server and after
 * hydration (UI-D-14); the pin is now the tenant's zone instead of a constant.
 *
 * One `Intl.DateTimeFormat` per zone, memoised: constructing one is the expensive part, and a feed
 * page formats every card with the same zone.
 */
const absoluteFormatters = new Map<string, Intl.DateTimeFormat>();

export function absoluteTimeFormatter(timeZone: string): Intl.DateTimeFormat {
  let format = absoluteFormatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('pt-BR', {
      timeZone,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
    absoluteFormatters.set(timeZone, format);
  }
  return format;
}

/**
 * "há 2 h" — re-exported from `lib/relative-time.ts`, which is where it lives since 05-06 so that a
 * module needing only the formatter does not also pull `FeedVideo` and the env-validating server
 * action behind it. Every existing caller of `relativeFrom` from this module is unchanged.
 */
import { relativeFrom } from '@/lib/relative-time';

export { relativeFrom };

/**
 * Byte sizes in pt-BR ("1,2 MB"). The FORMATTING lives here rather than inside the module for the
 * same reason the timestamps do: `@rede-social/module-feed` ships no language (PWA-03), and a locale baked
 * into a reusable package would travel to every other Rede Social project that installs it.
 *
 * Binary units, one decimal, and `null` when the stored size is unknown — the row then renders the
 * type ALONE, never a dangling separator (UI-SPEC E07/partial).
 */
const SIZE_UNITS = ['B', 'KB', 'MB', 'GB'] as const;
const sizeFormat = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

function formatBytes(bytes: number | null): string | null {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return null;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < SIZE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${sizeFormat.format(unit === 0 ? Math.round(value) : value)} ${SIZE_UNITS[unit]}`;
}

/**
 * One attached file as its download row describes it: the filename, "PDF", the formatted size and the
 * row's accessible name. The card's attachment rows and, since 2026-12-01, the community page's
 * "Documentos" tab share it, so the two never word a file differently.
 */
export function attachmentDescriptor(item: PostMediaItem, tf: Translator): AttachmentDescriptor {
  const filename = item.filename ?? '';
  return {
    assetId: item.assetId,
    filename,
    typeLabel: tf(`attachment.type.${attachmentKindFor(item.mime)}`),
    sizeLabel: formatBytes(item.bytes),
    downloadLabel: tf('attachment.download', { name: filename }),
  };
}

/**
 * The post's media band, resolved for the presentational card (04-04): the gallery in `position`
 * order with its per-slide labels already interpolated, the attachment rows with their formatted
 * sizes, and — only on the video branch — the ALREADY-CREATED `FeedVideo` element.
 *
 * Passing the ELEMENT rather than the component is what lets an app-scoped client component cross
 * into a module package: `FeedVideo` binds a server action for its per-request playback token
 * (D-44) and the next-intl catalog, and 02-08 found Flight refuses a component object outright.
 * An element survives BOTH boundaries this file's callers cross — a server component's props and a
 * server action's return value — which is what lets page 1 and page 2 share one mapping.
 *
 * `alt` is deliberately the empty string: `media_assets` carries no alt text, and a filename is not
 * a description — UI-SPEC asks for a decorative empty alt rather than a guessed one.
 */
function postMediaView(post: FeedPost, tf: Translator): PostCardMediaView {
  const images = post.media.filter((item) => item.kind === 'image');
  const video = post.media.find((item) => item.kind === 'video');

  return {
    mediaKind: post.mediaKind,
    images: images.map(
      (item, index): PostMediaImage => ({
        assetId: item.assetId,
        variantWidths: item.variantWidths,
        alt: '',
        label: tf('gallery.slide', { index: index + 1, total: images.length }),
        width: item.width,
        height: item.height,
      }),
    ),
    attachments: post.media
      .filter((item) => item.kind === 'file')
      .map((item) => attachmentDescriptor(item, tf)),
    // Instagram style (2026-10-05): the video at its own proportion, edge to edge, with the vendor's
    // bar (2026-11-18) that handles its own taps on the video; one tap pauses, two like. The stored
    // size is the frame's ratio from the first paint.
    video: video ? (
      <FeedVideo
        assetId={video.assetId}
        status={video.status}
        width={video.width}
        height={video.height}
      />
    ) : undefined,
    // MEDIA-04. The API projects a preview ONLY once it has resolved, so `post.linkPreview` is
    // already null while one is pending, failed or refused — the card is simply absent and the
    // caption's auto-linked URL is the whole rendering (UI-D-11 / UI-D-13). `imageAssetId` is null
    // in V1 (the worker does not copy remote thumbnails into Storage), so the ladder is empty and
    // the card renders body-only rather than hot-linking a third-party host into the tenant's page.
    linkPreview:
      post.linkPreview === null
        ? undefined
        : {
            preview: {
              status: post.linkPreview.status,
              url: post.linkPreview.url,
              hostname: post.linkPreview.hostname,
              title: post.linkPreview.title,
              description: post.linkPreview.description,
              provider: post.linkPreview.provider,
              imageAssetId: post.linkPreview.imageAssetId,
              imageVariantWidths: [],
              // 08-08 (UI-D-282): the server-computed inline player URL, YouTube/Vimeo only.
              ...(post.linkPreview.embedUrl ? { embedUrl: post.linkPreview.embedUrl } : {}),
            },
            ariaLabel: tf('linkPreview.label', {
              title: post.linkPreview.title ?? post.linkPreview.hostname,
            }),
            providerLabel:
              post.linkPreview.provider === null
                ? undefined
                : tf(`linkPreview.provider.${post.linkPreview.provider}`),
            ...(post.linkPreview.embedUrl && post.linkPreview.provider !== null
              ? {
                  playLabel: tf('linkPreview.play', { title: post.linkPreview.title ?? '' }),
                  playUntitledLabel: tf('linkPreview.playUntitled'),
                  frameTitle: tf('linkPreview.frameTitle', {
                    provider: tf(`linkPreview.provider.${post.linkPreview.provider}`),
                    title: post.linkPreview.title ?? post.linkPreview.hostname,
                  }),
                }
              : {}),
          },
  };
}

/** No author's handle: what a caller that looked none up gets (the default). */
const NO_INSTAGRAMS: InstagramByMember = new Map();

/**
 * The `@handle` line under an author's name (2026-10-09): the text, Instagram's address for it and
 * the link's accessible name ("Ver @seuperfil no Instagram"). The post header, the Reel and the
 * profile header (`/perfil`, `/membros/[id]`) all render this one shape, so the three can never word
 * or address the same handle differently. `handle` is a validated one (`lib/profile-instagram.ts`).
 */
export function instagramLinkView(handle: string, tf: Translator): InstagramLink {
  const label = instagramLabel(handle);
  return { label, href: instagramUrl(handle), ariaLabel: tf('post.instagram', { handle: label }) };
}

/**
 * The module's UI resolves no URL, formats no date and knows no route table; this does all three.
 *
 * `timeZone` is `bootstrap.tenant.timezone` (see `absoluteTimeFormatter`), required so a caller
 * cannot forget it and fall back to some other clock.
 *
 * `shareOrigin` is `primaryHostOrigin()`'s answer — `https://{primaryHost}` on a tenant host, `null`
 * everywhere else — and it is what turns a post id into the FEED-07 link (D-56). It is a PARAMETER
 * rather than a lookup inside this function for the same reason `now` and `tf` are: this module is
 * reached from a page, from a server action and from the post route, and only the caller is in a
 * request context that can resolve it. A `null` origin yields a `null` `shareUrl`, and the card
 * then offers no share affordance at all rather than a link to the wrong origin (T-04-51).
 *
 * `instagrams` (2026-10-09) is each author's Instagram handle by `membershipId`, looked up by the
 * caller (`lib/author-instagram.ts`, a parameter for the same reason `shareOrigin` is); see
 * `postCardBase`. Without it no card carries the line.
 */
export function postCardView(
  post: FeedPost,
  now: number,
  tf: Translator,
  shareOrigin: string | null,
  timeZone: string,
  adminLabel: string | null = null,
  adminIconChoice: AdminIconChoice | null = null,
  instagrams: InstagramByMember = NO_INSTAGRAMS,
): PostCardView {
  const base = postCardBase(post, now, tf, shareOrigin, instagrams);
  // The viewer's own icon pick (`lib/admin-icon.ts`) marks only the viewer's own posts.
  const adminIcon =
    adminLabel === null ? null : adminIconFor(adminIconChoice, post.author.membershipId);
  return {
    ...base,
    author:
      adminLabel === null
        ? base.author
        : { ...base.author, adminLabel, ...(adminIcon === null ? {} : { adminIcon }) },
    createdAtAbsolute: absoluteTimeFormatter(timeZone).format(new Date(post.createdAt)),
  };
}

/**
 * The crown beside a post's author (2026-10-06, the REINE prototype's badge on an administrator):
 * the crown's accessible name, or `null` for none. Pass the result to `postCardView`.
 *
 * **By the post's stamped audience (09-08, D-482, UI-D-509).** The author's role is not on the wire
 * (D-47), so the module flag cannot tell an administrator's post from a member's, and the legacy
 * `postingPolicy` setting cannot either. What the wire does carry is the audience the server stamped
 * from the author's role when the post was written (`FeedPost.audience`, emitted as `'followers'` for
 * a member post and, since 10-05, as `'community'` for a member's post inside a member community): that
 * is the whole input. A member post (either value) never wears the mark; every other post keeps it, so
 * with `social` off (no member post can exist) every post keeps today's mark.
 * Evaluate it PER POST, at every site that builds a card.
 */
export function postAdminLabel(post: Pick<FeedPost, 'audience'>, tf: Translator): string | null {
  // 10-05 (D-709): a post stamped `'community'` is a MEMBER's (the creator's), never the organization's
  // voice, so it never carries the Administrador mark either.
  return post.audience === 'followers' || post.audience === 'community'
    ? null
    : tf('post.adminBadge');
}

/** The surfaces that may offer an authoring entry (composer FAB, header button, empty-state CTA). */
export type ComposerEntrySurface = 'inicio' | 'community' | 'reels' | 'explorar';

/**
 * Whether a surface offers the composer entry to a viewer (09-08, D-472, UI-D-496), read from the
 * COMPOSED permissions - the SAME set the API's guards evaluate - and never from a role comparison.
 *
 * Every authoring entry is `feed.post.create` plus the permission that says WHOSE VOICE the surface
 * speaks in (RESEARCH Pitfall 1): Início, a community's page and the Reels empty state are the
 * organization's voice, marked by `content.publish` (a kernel permission only `admin_tenant` holds);
 * Explorar is the member's, marked by `social.participate`. So an administrator is offered the entry
 * in Início and never in Explorar, a member the reverse, and a member never meets a composer on a
 * surface that publishes as the organization. The API refuses independently either way.
 */
export function composerEntryFor(
  surface: ComposerEntrySurface,
  permissions: readonly string[],
): boolean {
  if (!permissions.includes('feed.post.create')) return false;
  return permissions.includes(surface === 'explorar' ? 'social.participate' : 'content.publish');
}

/**
 * Whether the composer a viewer opens is the MEMBER variant (09-09, D-472, D-473, UI-D-504): they
 * speak in a member's voice (`social.participate`) and not in the organization's (`content.publish`).
 * The same pair of permissions `composerEntryFor` reads, so the entry a viewer was offered and the
 * variant they land on can never disagree. Never a role comparison; the API re-decides every write.
 */
export function isMemberComposer(permissions: readonly string[]): boolean {
  return permissions.includes('social.participate') && !permissions.includes('content.publish');
}

/**
 * Everything on the card except its absolute timestamp — the ONE mapping `postCardView` and the
 * Reel (`lib/reels.ts`) share. A Reel renders no date at all, so it takes this and never needs a
 * zone; a card always goes through `postCardView`, which adds the absolute time in the tenant's
 * zone. Splitting it here keeps a single mapping for the author link, the counts and the share link
 * without inventing a zone for a surface that shows none.
 *
 * `instagrams` (2026-10-09): the author's handle, when the map has a valid one, becomes the
 * `author.handle` line (`instagramLinkView`); an author without one gets no key at all, so the
 * header draws no empty line.
 */
export function postCardBase(
  post: FeedPost,
  now: number,
  tf: Translator,
  shareOrigin: string | null,
  instagrams: InstagramByMember = NO_INSTAGRAMS,
): Omit<PostCardView, 'createdAtAbsolute'> {
  const handle = instagrams.get(post.author.membershipId);
  return {
    id: post.id,
    caption: post.caption,
    // UI-D-374 (08.2): a locked community's sample has no share link at all (a member who opens it
    // without access would land on the locked page anyway, and the card shows no share control).
    // 11.1-19 (WR-01, D-888, UI-D-888): a viewer whose per-post share fact is false gets no url
    // either, so NO surface offers the entry (the action row's send glyph, the "..." sheet's
    // "Copiar link", the Reels share): a null url is the one switch each of them already reads, and
    // the "..." control keeps its own rule (manageable, a url or reportable). The fact comes through
    // `postActionsView`, the one reader. This is the screen's hiding only (D-889): the server issues
    // and gates no link.
    shareUrl:
      shareOrigin === null || post.access === 'sample' || !postActionsView(post).share
        ? null
        : `${shareOrigin}/post/${post.id}`,
    ...(post.access === 'sample' ? { readOnly: true } : {}),
    // 11.1-14 (UI-D-889): the viewer's own like/comment/share for this post, set here beside
    // `readOnly` so every surface that draws a card (every list, the community page, the post
    // detail and its deep link) reads ONE fact; a function cannot cross the server boundary the
    // list's pages travel. Only when something is withheld: absent reads as all true.
    ...cardActionsOf(post),
    author: {
      displayName: post.author.displayName,
      // D-52: the post is attributed to the PERSON, and their profile opens by direct link (D-47).
      profileHref: `/membros/${post.author.membershipId}`,
      // 11-20 (D-733): the membership id the block call is keyed by (never a user id, T-11-34).
      membershipId: post.author.membershipId,
      avatarUrl: avatarUrlFor(post.author.avatarAssetId),
      ...(handle !== undefined && isInstagramHandle(handle)
        ? { handle: instagramLinkView(handle, tf) }
        : {}),
    },
    createdAtIso: post.createdAt,
    createdAtRelative: relativeFrom(post.createdAt, now),
    /**
     * D-71 / UI-D-36 — "em {Comunidade}", composed HERE for the same two reasons `profileHref` and
     * `shareUrl` are: `@rede-social/module-feed` knows no route table (MOD-02) and ships no language
     * (PWA-03). The module receives a finished string and a finished href and renders them; it
     * never learns the word "em" or the shape of `/comunidades/{id}`.
     *
     * `null` passes straight through as `null`, which is what makes a tenant-wide post render its
     * `<time>` alone rather than a middot with nothing after it.
     */
    community:
      post.community === null
        ? null
        : {
            label: tf('post.communityLabel', { community: post.community.name }),
            href: `/comunidades/${post.community.id}`,
            ariaLabel: tf('post.communityAriaLabel', { community: post.community.name }),
          },
    // UI-D-15: the marker is a BOOLEAN here, not a second date — the meta row appends "editado" and
    // never a timestamp of its own.
    edited: post.editedAt !== null,
    // FEED-03. `canManage` is the API's OWN answer (its author predicate), copied THROUGH and never
    // recomputed here by comparing the viewer's id to the author's — the `canDelete` rule 04-07 set
    // for comments. It selects the overflow menu's variant; the API's predicate is what decides the
    // write. `editHref` is built here for the same reason `profileHref` and `shareUrl` are: the
    // module knows no route table (MOD-02), and a menu row pointing at a screen the viewer would be
    // refused on is worse than no row at all.
    canManage: post.canManage,
    editHref: post.canManage ? `/post/${post.id}/editar` : null,
    // 09-09 (D-473, D-475): the stamped audience and the moderator's removal statement ride the card
    // as the API sent them, and ONLY when present - an organization post carries neither key. The
    // menu decides its rows and wording from this data; no role is compared anywhere.
    ...(post.audience ? { audience: post.audience } : {}),
    ...(post.removal ? { removal: post.removal } : {}),
    // 11-20 (D-616, D-733): the report and block riders ride the card as the API sent them (an absent
    // one reads false), and ONLY when true, so a card of an API that predates them is unchanged.
    ...(post.canReport === true ? { canReport: true } : {}),
    ...(post.canBlock === true ? { canBlock: true } : {}),
    // 12.7 (D-912, D-925): the API's pin datum rides the card as sent, ONLY when true, so a card of an API
    // that predates it is unchanged. Never derived from `canManage`, a role or an audience.
    ...(post.canPin === true ? { canPin: true } : {}),
    ...(post.pinned === true ? { pinned: true } : {}),
    likeCount: post.likeCount,
    commentCount: post.commentCount,
    viewerLiked: post.viewerLiked,
    ariaLabel: tf('post.label', { name: post.author.displayName }),
    media: postMediaView(post, tf),
  };
}

/**
 * `FeedPost` → the shape the composer pre-fills the EDIT route with (04-09, FEED-03).
 *
 * It lives beside `postCardView` for the same reason that one does: byte sizes and type labels are
 * locale- and catalog-shaped, and a second `formatBytes` inside the form would print "1.2 MB" on
 * the edit screen and "1,2 MB" on the card for the same file.
 *
 * `hasLinkPreview` is a BOOLEAN, not the preview itself: the composer's row is inert copy plus a
 * remove control (UI-D-11) and has nothing to render from a resolved card. It is true only for a
 * preview the API actually projected — a pending or refused one is already null on the wire, which
 * is the silence UI-D-13 asks for carried into the edit screen unchanged.
 */
export type ComposerImageDraft = { assetId: string; variantWidths: number[] };
export type ComposerVideoDraft = { assetId: string; status: PostMediaItem['status'] };
export type ComposerAttachmentDraft = {
  assetId: string;
  filename: string;
  typeLabel: string;
  sizeLabel: string | null;
};
export type ComposerDraft = {
  caption: string;
  images: ComposerImageDraft[];
  video: ComposerVideoDraft | null;
  attachments: ComposerAttachmentDraft[];
  hasLinkPreview: boolean;
  /**
   * D-72 / UI-D-45 — where the post was PUBLISHED, carried into the edit screen so the picker row
   * can render READ-ONLY with the destination it actually has.
   *
   * It is the post's own `community`, not a lookup against the tenant's active list: a post whose
   * community has since been ARCHIVED still has to show where it lives, and an archived community
   * is deliberately absent from that list.
   */
  community: { id: string; name: string } | null;
};

export function composerDraft(post: FeedPost, tf: Translator): ComposerDraft {
  const video = post.media.find((item) => item.kind === 'video');
  return {
    caption: post.caption,
    community:
      post.community === null ? null : { id: post.community.id, name: post.community.name },
    images: post.media
      .filter((item) => item.kind === 'image')
      .map((item) => ({ assetId: item.assetId, variantWidths: item.variantWidths })),
    video: video ? { assetId: video.assetId, status: video.status } : null,
    attachments: post.media
      .filter((item) => item.kind === 'file')
      .map((item) => ({
        assetId: item.assetId,
        filename: item.filename ?? '',
        typeLabel: tf(`attachment.type.${attachmentKindFor(item.mime)}`),
        sizeLabel: formatBytes(item.bytes),
      })),
    hasLinkPreview: post.linkPreview !== null,
  };
}

/**
 * `FeedComment` (the wire contract) → `CommentView` (what the presentational row needs), and the
 * one place UI-D-24 becomes pixels.
 *
 * **A removed author gets NO name and NO link here.** The API already nulls `displayName` and
 * `membershipId` when `authorRemoved` is true, and this function does not try to fill either in:
 * the row's label comes from the catalog inside the component, and `profileHref` stays null so
 * there is no href for a member to follow to a profile that is gone (T-04-45). Reconstructing
 * `/membros/{id}` from anything else would defeat the projection's whole point.
 *
 * `canDelete` is copied THROUGH from the server (T-04-44) — never recomputed here by comparing the
 * viewer's id to the author's. The control it draws is a convenience; the API's own predicate is
 * what actually decides, and a client-side guess that disagreed with it would either hide a
 * legitimate control or offer one that always 404s.
 */
export function commentView(
  comment: FeedComment,
  now: number,
  nowLabel: string,
  timeZone: string,
): CommentView {
  // A comment written seconds ago reads "agora" rather than "há 0 s" (UI-D-14); the ISO value and
  // the absolute title are still real, so the `<time>` element stays machine-readable.
  const elapsed = now - new Date(comment.createdAt).getTime();
  const relative = elapsed < 60_000 ? nowLabel : relativeFrom(comment.createdAt, now);

  return {
    id: comment.id,
    body: comment.body,
    author: {
      displayName: comment.author.displayName,
      profileHref:
        comment.authorRemoved || comment.author.membershipId === null
          ? null
          : `/membros/${comment.author.membershipId}`,
      avatarUrl: avatarUrlFor(comment.author.avatarAssetId),
      // 11-20 (D-733): the membership id the block call is keyed by; null with a removed author.
      membershipId: comment.author.membershipId,
    },
    authorRemoved: comment.authorRemoved,
    createdAtIso: comment.createdAt,
    createdAtRelative: relative,
    createdAtAbsolute: absoluteTimeFormatter(timeZone).format(new Date(comment.createdAt)),
    likeCount: comment.likeCount,
    viewerLiked: comment.viewerLiked,
    replyCount: comment.replyCount,
    isReply: comment.isReply,
    canDelete: comment.canDelete,
    // 08-01 (UI-D-276): copied THROUGH, like `canDelete`. An API that predates it sends nothing, and
    // the row then reads `canDelete ? 'own' : null` — the shipped behaviour (release-order rule).
    removal: comment.removal ?? (comment.canDelete ? 'own' : null),
    // 11-20 (D-616, D-733, UI-D-632): the report and block riders, copied through like `canDelete`
    // and only when true; an API that predates them sends nothing and the menu draws neither row.
    ...(comment.canReport === true ? { canReport: true } : {}),
    ...(comment.canBlock === true ? { canBlock: true } : {}),
  };
}

/**
 * `{ actions }` for the card view, or nothing when the viewer keeps all three controls (the shipped
 * card, byte for byte). It reads `postActionsView` and no role, product or entitlement.
 */
function cardActionsOf(post: Pick<FeedPost, 'community' | 'commentCount'>): {
  actions?: { like: boolean; comment: boolean; share: boolean };
} {
  const { like, comment, share } = postActionsView(post);
  return like && comment && share ? {} : { actions: { like, comment, share } };
}

/**
 * 11.1-10 (UI-D-888, UI-D-889, A-UI-11, BPERM-21): the controls of one post card as FINISHED FACTS.
 * `post.community.actions` is the viewer's own `like`, `comment` and `share` in the post's community,
 * emitted only when one of the three is false. ABSENT reads as all true: an API older than the web, a
 * post with no community and a post in a member community (which carries no `actions`) all keep
 * today's behaviour, the server refusing the write whatever the screen shows. `showRow` is false only
 * when all three are false (the shipped row-less meta); `commentCountOpensList` keeps the comment
 * count the button that opens the read-only list when comments exist and the row is absent. It reads
 * no role and no product.
 */
export type PostActionsView = {
  like: boolean;
  comment: boolean;
  share: boolean;
  showRow: boolean;
  commentCountOpensList: boolean;
};

/** What `postActionsView` reads of a post: its community (with the viewer's fact) and its count. */
export type FeedPostActionsFacts = Pick<FeedPost, 'community' | 'commentCount'>;

export function postActionsView(post: FeedPostActionsFacts): PostActionsView {
  const actions = post.community?.actions;
  const like = actions?.like ?? true;
  const comment = actions?.comment ?? true;
  const share = actions?.share ?? true;
  const showRow = like || comment || share;
  return {
    like,
    comment,
    share,
    showRow,
    commentCountOpensList: !showRow && post.commentCount > 0,
  };
}
