'use client';

import { type AdminIconId, Card } from '@rede-social/ui';
import {
  type FocusEvent,
  Fragment,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useRef,
} from 'react';
import type { AttachmentDescriptor } from './AttachmentRow';
import { type LikeState, useOptimisticLike } from './LikeButton';
import type { LinkPreviewCardProps } from './LinkPreviewCard';
import { buildPostMeta, type CountTemplates, formatCountLabel } from './meta';
import { PostActions, type PostActionsShow } from './PostActions';
import { PostCaption } from './PostCaption';
import { PostHeader } from './PostHeader';
import { PostMedia, type PostMediaImage, type PostMediaLabels } from './PostMedia';

/**
 * One post, ready to render. The module's UI is PRESENTATIONAL: it fetches nothing, formats no date
 * and resolves no URL — the host (`apps/web/lib/feed-view.tsx`) turns a `FeedPost` from the
 * contracts into this view, because only the host knows the tenant's time zone, the media URL shape
 * and the route table.
 *
 * D-51: there is no title and no type chip, so the largest type inside a card is its 16px caption.
 */
/**
 * The media band as the HOST has already resolved it (04-04): the discriminator the renderer
 * branches on, the gallery in `position` order, the attachment rows with their formatted sizes, and
 * — for the video branch only — the ALREADY-CREATED player element. The module cannot build that
 * element itself: `VideoPlayer` binds an app-scoped server action for its per-request playback token
 * (D-44), so it is injected rather than imported (MOD-02).
 */
export type PostCardMediaView = {
  mediaKind: 'none' | 'gallery' | 'video';
  images: PostMediaImage[];
  attachments: AttachmentDescriptor[];
  video?: ReactNode;
  /** MEDIA-04: present only for a RESOLVED preview — the host projects nothing else (UI-D-11). */
  linkPreview?: LinkPreviewCardProps;
};

export type PostCardView = {
  id: string;
  caption: string;
  author: {
    displayName: string;
    /** `/membros/{membershipId}` (D-52). */
    profileHref: string;
    /** 11-20 (D-733): the author's membership id, for the block call; absent from a host that predates it. */
    membershipId?: string;
    avatarUrl: string | null;
    /** 2026-10-06: the mark's accessible name when the author is an administrator; else absent. */
    adminLabel?: string | null;
    /** The icon the administrator picked (the crown when absent). */
    adminIcon?: AdminIconId;
    /**
     * 2026-10-09: the author's Instagram line under the name (`PostHeader`'s `handle`), composed by
     * the host; absent when the author has none.
     */
    handle?: { label: string; href: string; ariaLabel: string };
  };
  createdAtIso: string;
  createdAtRelative: string;
  createdAtAbsolute: string;
  /**
   * D-71 — the "em {Comunidade}" segment of the header's meta row, already interpolated and already
   * routed by the host (`apps/web/lib/feed-view.tsx`). `null` is the tenant-wide post and renders
   * nothing; the community's own page suppresses it with `suppressCommunity` on the LIST, because
   * the whole list there shares one community and the label would restate the page (UI-D-36).
   */
  community?: { label: string; href: string; ariaLabel: string } | null;
  /**
   * `https://{primaryHost}/post/{id}` — composed on the SERVER from the tenant's VERIFIED primary
   * host (FEED-07, T-04-51). `null` wherever there is no such host to name (the platform and
   * generic shells), and the card then hands the share control no handler: an inert glyph is a far
   * better answer than a link carrying whichever alias origin the browser happened to be on.
   *
   * The card never BUILDS this and the module never reads a location of its own — this is the only
   * way a post URL reaches the UI at all.
   */
  shareUrl: string | null;
  /** UI-D-15: `edited_at` set by ANY persisted change, rendered as a marker with no date of its own. */
  edited: boolean;
  /**
   * FEED-03. The API's OWN answer to "may this viewer manage this post" — the same author predicate
   * `updatePost`/`softDeletePost` carry in their `where` clause — copied straight through and never
   * recomputed here by comparing ids. It selects the overflow menu's variant (04-09); it is not what
   * decides the outcome, which stays the API's predicate (the `canDelete` rule 04-07 set).
   */
  canManage: boolean;
  /** `/post/{id}/editar` when the viewer may edit it, else null. Built by the host (MOD-02). */
  editHref: string | null;
  /**
   * 09-09 (D-475, UI-D-497): `'moderation'` is the API's statement that THIS viewer may remove THIS
   * post as a moderator (a member post they did not write). Copied through from the API and never
   * derived from a role; the menu draws its "Remover publicação" row from it, and the API's own
   * statement re-decides the write.
   */
  removal?: 'moderation';
  /**
   * 11-20 (D-733, UI-D-632): the API's riders, copied through and never derived from a role. `canReport`: the
   * viewer did not write the post. `canBlock`: not their own AND the author is a member AND the viewer is a
   * member. They draw the post menu's "Denunciar publicação" and "Bloquear {nome}" rows.
   */
  canReport?: boolean;
  canBlock?: boolean;
  /**
   * 12.7 (D-911, D-912): the API's pin riders, copied through and never derived from a role or from
   * `canManage`. `canPin` is emitted only on the author's own post page and only when true; `pinned` only
   * when this post is pinned on its author's profile. They draw the post menu's "Fixar" or "Desafixar" row
   * (the feed's list menu never does) and the API re-decides every write. Absent reads as false.
   */
  canPin?: true;
  pinned?: true;
  /**
   * 09-09 (D-473): the stamped audience as the API sent it (`'followers'` for a member post; an organization
   * post carries no key on the wire). The menu reads it to word the author's delete for Explorar, and the host reads
   * it for the Administrador mark. 10-05 (D-709): `'community'` is a member's post inside a member community.
   * Both `'followers'` and `'community'` are a MEMBER's post: the Administrador mark and the organization wording
   * are only for a post without either (10-11, Pitfall 11).
   */
  audience?: 'tenant' | 'followers' | 'community';
  likeCount: number;
  commentCount: number;
  viewerLiked: boolean;
  /**
   * 2026-10-09: set by a host that learned the like pair from ANOTHER surface (`FeedList`'s
   * `itemOverrides`, fed by the Reels overlay). A new value re-seeds the card's like even when the
   * pair equals the one it was given before (`useOptimisticLike`'s `revision`).
   */
  likeRevision?: number;
  /** The card's accessible name, already interpolated by the host's catalog. */
  ariaLabel: string;
  media: PostCardMediaView;
  /**
   * UI-D-374 (08.2): set by the host's view builder for a locked community's SAMPLE (the feed's
   * `access: 'sample'`), so every surface that renders it — the community page, the post page —
   * gets the read-only card without a per-host flag. The `readOnly` prop, when given, wins.
   */
  readOnly?: boolean;
  /**
   * 11.1-14 (UI-D-889): the viewer's own `like`, `comment` and `share` for THIS post, as finished
   * facts set by the host's view builder (the same place `readOnly` is set, so every surface that
   * draws a card reads one fact). Absent means all three, today's behaviour. The `actions` prop of
   * the card, when given, wins.
   */
  actions?: PostCardActions;
};

/** The three controls of the card's action row, as booleans (11.1-14, UI-D-888). */
export type PostCardActions = PostActionsShow;

/**
 * What a like/unlike server action answers. The module models the refusal as a FLAG rather than a
 * message: the action returns a catalog key and the host owns the copy, so nothing server-controlled
 * reaches the DOM through this path (T-04-42).
 */
export type LikeOutcome =
  | { ok: true; liked: boolean; likeCount: number }
  /** `code` (08.2-09): the action's refusal code (`community_locked`), handed to `onLikeError`. */
  | { ok: false; code?: string };

/**
 * What the share control hands its host: the post it is on, and the already-composed url.
 *
 * The URL travels WITH the event rather than being looked up by the handler, so the share control
 * and 04-09's "copiar link" row cannot disagree about what they resolve to — there is one value and
 * both read it from the same view.
 */
export type PostShareTarget = { postId: string; url: string };

export type PostCardLabels = {
  /** The caption's "more" toggle. */
  more: string;
  like: string;
  unlike: string;
  comment: string;
  share: string;
  /** Accessible name of the overflow control; the menu itself is 04-09's. */
  moreOptions: string;
  likes: CountTemplates;
  comments: CountTemplates;
  edited: string;
  media: PostMediaLabels;
};

export type PostCardProps = {
  post: PostCardView;
  captionTruncateAt: number;
  /**
   * The search term to mark in the legend (12.8-08, D-933). Data, never a word the module ships;
   * absent, the card renders exactly as before.
   */
  highlight?: string;
  /** BCP-47 tag from the host: the module formats numbers for it but ships no words (PWA-03). */
  locale: string;
  labels: PostCardLabels;
  onLike: (postId: string) => Promise<LikeOutcome>;
  onUnlike: (postId: string) => Promise<LikeOutcome>;
  /**
   * Raised after a failed toggle has already reverted — the widget shows the generic toast. `code`
   * (08.2-09) is the refusal's code when the action answered one (`community_locked`, UI-D-376).
   */
  onLikeError?: (code?: string) => void;
  onOpenComments?: (postId: string) => void;
  /** Fires only when the post HAS a share url; see `PostCardView.shareUrl`. */
  onShare?: (target: PostShareTarget) => void;
  onMore?: (postId: string) => void;
  /**
   * 2026-10-09: one tap on the post's VIDEO calls this with the post's id instead of pausing it
   * (the host opens Reels at that video). Absent, or on a `readOnly` card, one tap pauses.
   */
  onOpenVideo?: (postId: string) => void;
  /** UI-D-36: the community page passes this for EVERY card it renders (D-71's suppression). */
  suppressCommunity?: boolean;
  /**
   * UI-D-374 (08.2): the sample post of a locked community. The host sets it from the feed's
   * `access: 'sample'` marker. The like/comment/share row is NOT rendered (absent, not inert), the
   * meta segments become plain left-aligned text (the comment count is never a button), the gallery
   * gets no double-tap like and the "…" menu is absent. Media, caption, attachments and link
   * previews are untouched: the server already decided this post may be read.
   */
  readOnly?: boolean;
  /**
   * 11.1-14 (UI-D-888, A-UI-11): which of the three controls the viewer may use. A false control is
   * not rendered and the rest close up; all three false draws the row-less meta with the comment
   * count still the button that opens the read-only list; `like` false makes the double tap inert.
   * Absent means all three (and `post.actions` is read), so a host that passes nothing renders
   * exactly as before. Finished facts only: the module compares no role and the server refuses the
   * write whatever the screen shows.
   */
  actions?: PostCardActions;
  /**
   * The phone's flat block whatever the window: the platform preview's device, where a `md:` variant
   * would read the PANEL's width and round the card inside a phone.
   */
  phone?: boolean;
};

const ALL_ACTIONS: PostCardActions = { like: true, comment: true, share: true };

/**
 * UI-D-893: when the control that held focus is no longer among the facts after a re-read, focus
 * moves to the nearest remaining control of the same row (the one that took its place, else the one
 * before it), else to the card itself (`tabindex="-1"`), never to `body`. Nothing is announced and
 * no scroll moves. It acts only when focus fell to the page: a member who moved on keeps their focus.
 */
function useActionFocus(show: PostCardActions) {
  const held = useRef<{ control: keyof PostCardActions | null; card: HTMLElement | null }>({
    control: null,
    card: null,
  });
  useLayoutEffect(() => {
    const { control, card } = held.current;
    if (control === null || card === null || show[control]) return;
    held.current.control = null;
    if (!card.isConnected) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body && active !== card) return;
    const order: (keyof PostCardActions)[] = ['like', 'comment', 'share'];
    const at = order.indexOf(control);
    const remaining = order.filter((key) => show[key]);
    const next =
      remaining.find((key) => order.indexOf(key) > at) ?? remaining[remaining.length - 1];
    const target =
      next === undefined
        ? null
        : card.querySelector<HTMLElement>(
            next === 'like' ? '[data-like-state]' : `[data-post-action="${next}"]`,
          );
    (target ?? card).focus({ preventScroll: true });
  }, [show]);
  return {
    onFocus: (event: FocusEvent<HTMLElement>) => {
      const target = event.target as HTMLElement;
      held.current.card = event.currentTarget;
      const row = target.closest<HTMLElement>('[data-like-state], [data-post-action]');
      held.current.control =
        row === null
          ? null
          : row.hasAttribute('data-like-state')
            ? 'like'
            : (row.getAttribute('data-post-action') as keyof PostCardActions);
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      // A blur from a control that was REMOVED keeps the memory (the effect needs it); a blur from
      // one still in the page is the member moving on.
      if ((event.target as HTMLElement).isConnected) held.current.control = null;
    },
  };
}

/** The phone's post: flat, no radius, no shadow, no dark hairline (it would draw at the screen's edges). */
const CARD_PHONE = 'rounded-none pb-1 shadow-none focus:outline-none dark:border-0';
/** The post: the phone's, then a card with rounded corners and the cards' shadow in the desktop column. */
const CARD = `${CARD_PHONE} md:rounded-2xl md:shadow-[0_1px_3px_rgba(22,35,59,.06)]`;

/**
 * `[proto]` `feed/PostCard.tsx` minus the mock hooks. On the phone the post is a FLAT full-bleed
 * block (the REINE timeline, 2026-10-02, over the Phase 4 rounded card): the shipped `Card` supplies
 * the `bg-card` surface and the `role`, with its 12px radius, shadow and dark hairline turned off, so
 * the white runs to both sides of the column and the page ground between posts does the separating.
 * From md up (2026-10-23, the product owner: no square cards) it is a card again in the centred
 * column, with 16px corners and the cards' shadow. Media is full-bleed inside it and text keeps the
 * `px-4` inner gutter. Its host leaves no side gutter around it (Início, the community page, the post
 * page).
 *
 * **One toggle, three entry points.** The like button, the double tap on the gallery and the count
 * in the meta row all read and write the SAME optimistic state, because a double tap that took a
 * second code path would be a second request and a second row (FEED-04).
 *
 * **No clock is read here** (UI-D-14): the relative string, the absolute title and the ISO value all
 * arrive as props, already formatted on the server.
 */
export function PostCard({
  post,
  captionTruncateAt,
  highlight,
  locale,
  labels,
  onLike,
  onUnlike,
  onLikeError,
  onOpenComments,
  onShare,
  onMore,
  onOpenVideo,
  suppressCommunity,
  readOnly: readOnlyProp,
  actions: actionsProp,
  phone = false,
}: PostCardProps) {
  const readOnly = readOnlyProp ?? post.readOnly === true;
  const show: PostCardActions = actionsProp ?? post.actions ?? ALL_ACTIONS;
  const rowless = !show.like && !show.comment && !show.share;
  const focusGuard = useActionFocus(show);
  // The refusal envelope becomes a rejection, which is the one signal the optimistic engine reverts
  // on — so a refused like and a failed request behave identically, as they must.
  const toggleRequest = useCallback(
    async (nextLiked: boolean): Promise<LikeState> => {
      const outcome = nextLiked ? await onLike(post.id) : await onUnlike(post.id);
      if (!outcome.ok) throw Object.assign(new Error('like_refused'), { code: outcome.code });
      return { liked: outcome.liked, likeCount: outcome.likeCount };
    },
    [onLike, onUnlike, post.id],
  );

  const { state, toggle, pulseKey } = useOptimisticLike({
    liked: post.viewerLiked,
    likeCount: post.likeCount,
    revision: post.likeRevision,
    onToggle: toggleRequest,
    onError: onLikeError,
  });

  // Bound to THIS post here, so the injected player only ever calls a plain "open".
  const postId = post.id;
  const openVideo = useCallback(() => onOpenVideo?.(postId), [onOpenVideo, postId]);

  // A post with no share url hands the control NO handler: it stays present but inert (04-06's
  // "the action row is always present" contract), which is what "omit the affordance rather than
  // emit a link to the wrong origin" means for a row whose geometry is fixed at three controls.
  const shareUrl = post.shareUrl;
  const share = onShare;
  const shareTarget =
    share && shareUrl ? () => share({ postId: post.id, url: shareUrl }) : undefined;

  const likeLabel = formatCountLabel(state.likeCount, labels.likes, locale);
  const commentLabel = formatCountLabel(post.commentCount, labels.comments, locale);
  const segments = buildPostMeta({
    likeLabel,
    commentLabel,
    relativeTime: post.createdAtRelative,
    editedLabel: post.edited ? labels.edited : null,
  });

  return (
    // `role="article"` on the shipped `Card` surface rather than a nested `<article>`: the card IS
    // the post, and one element with an accessible name reads better than a div wrapping a landmark.
    <Card
      role="article"
      aria-label={post.ariaLabel}
      // The post a host finds again (the Reels overlay hands the focus back to its video).
      data-post-id={post.id}
      // Focusable by script only: after a removal the list moves focus to the next card, and a
      // card that cannot take focus would drop it to the page (09-09, UI-D-497).
      tabIndex={-1}
      onFocus={focusGuard.onFocus}
      onBlur={focusGuard.onBlur}
      className={phone ? CARD_PHONE : CARD}
    >
      <PostHeader
        displayName={post.author.displayName}
        profileHref={post.author.profileHref}
        avatarUrl={post.author.avatarUrl}
        adminLabel={post.author.adminLabel}
        adminIcon={post.author.adminIcon}
        handle={post.author.handle}
        createdAtIso={post.createdAtIso}
        createdAtRelative={post.createdAtRelative}
        createdAtAbsolute={post.createdAtAbsolute}
        community={post.community ?? null}
        suppressCommunity={suppressCommunity}
        onMore={onMore && !readOnly ? () => onMore(post.id) : undefined}
        moreLabel={onMore && !readOnly ? labels.moreOptions : undefined}
      />
      <PostMedia
        mediaKind={post.media.mediaKind}
        images={post.media.images}
        video={post.media.video}
        attachments={post.media.attachments}
        linkPreview={post.media.linkPreview}
        onDoubleTapLike={readOnly || !show.like ? undefined : toggle}
        onOpenVideo={onOpenVideo && !readOnly ? openVideo : undefined}
        labels={labels.media}
      />
      <PostCaption
        caption={post.caption}
        truncateAt={captionTruncateAt}
        moreLabel={labels.more}
        highlight={highlight}
      />

      {readOnly || rowless ? (
        // UI-D-374: the same row and gutter, no controls at all, the segments as plain text on the
        // left. The relative time stays a segment exactly as on the normal card (whose header also
        // shows it): the sample reads as an ordinary post with its controls taken away (sketch 008
        // finding 2, resolved in 08.2-09 by the UI-SPEC's own meta list and E08 "only the time").
        // 11.1-14 (UI-D-888, A-UI-11): a viewer whose three facts are all false gets the SAME row-less
        // meta, with one difference: they may read the comments, so the comment count (present only
        // when comments exist) stays the button that opens the read-only list. A sample never does.
        <div className="flex items-center gap-2 px-4 pt-2 pb-3">
          <div
            data-post-meta
            {...(readOnly ? { 'data-read-only': true } : { 'data-row-less': true })}
            className="flex min-w-0 flex-wrap items-center gap-x-1 text-xs font-normal text-text-tertiary tabular-nums"
          >
            {segments.map((segment, index) => (
              <Fragment key={segment}>
                {index > 0 ? <span aria-hidden>·</span> : null}
                {!readOnly &&
                commentLabel !== null &&
                segment === commentLabel &&
                onOpenComments ? (
                  <button
                    type="button"
                    onClick={() => onOpenComments(post.id)}
                    className="font-bold text-text-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    {segment}
                  </button>
                ) : (
                  <span>{segment}</span>
                )}
              </Fragment>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 px-4 pt-2 pb-3">
          <PostActions
            show={show}
            liked={state.liked}
            countLabel={likeLabel}
            pulseKey={pulseKey}
            onToggleLike={toggle}
            onComment={onOpenComments ? () => onOpenComments(post.id) : undefined}
            onShare={shareTarget}
            labels={{
              like: labels.like,
              unlike: labels.unlike,
              comment: labels.comment,
              share: labels.share,
            }}
          />

          {/* Wraps rather than clips: at 320px an abbreviated four-digit count plus the edited marker
              has to stay readable, and a clipped number is a wrong number (UI-SPEC E02/overflow). */}
          <div
            data-post-meta
            className="flex min-w-0 flex-wrap items-center justify-end gap-x-1 text-xs font-normal text-text-tertiary tabular-nums"
          >
            {segments.map((segment, index) => (
              <Fragment key={segment}>
                {index > 0 ? <span aria-hidden>·</span> : null}
                {commentLabel !== null && segment === commentLabel && onOpenComments ? (
                  <button
                    type="button"
                    onClick={() => onOpenComments(post.id)}
                    className="font-bold text-text-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    {segment}
                  </button>
                ) : (
                  <span>{segment}</span>
                )}
              </Fragment>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}
