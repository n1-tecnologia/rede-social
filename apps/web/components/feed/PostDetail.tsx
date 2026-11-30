'use client';

import {
  type CommentAccessRefusal,
  CommentsList,
  type CommentsListProps,
  type LikeOutcome,
  PostCard,
  type PostCardLabels,
  type PostCardView,
  type PostDeleteVariant,
  PostMenu,
  type PostMenuLabels,
} from '@rede-social/module-feed/ui';
import { useToast } from '@rede-social/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { deletePostAction } from '@/app/(app)/inicio/feed-actions';
import type { pinPostAction, unpinPostAction } from '@/app/(app)/post/[postId]/pin-actions';
import type { ReelInteractionReport } from '@/components/reels/ReelsHost';
import type { ReelsOverlayBinding } from '@/components/reels/ReelsOverlay';
import { useReelsOverlay } from '@/components/reels/useReelsOverlay';
import { consumeFocusAfterFollow } from '@/components/social/post-focus';
import {
  isCommunityLockedCode,
  isFollowRequiredCode,
  isRefusedCode,
  useCommunityLockedRefusal,
  useFollowRequiredRefusal,
  useRefusedRefresh,
} from './community-locked';
import { type PostMenuSafety, useReportAndBlock } from './ReportAndBlock';
import { useDeletePost } from './useDeletePost';
import { usePinPost } from './usePinPost';
import { useSharePost } from './useSharePost';

/**
 * The body of `/post/[postId]` (D-56): the FULL `PostCard` — the identical component the feed
 * renders, never a "detail variant" — with the SAME `CommentsList` inline beneath it (D-59).
 *
 * **Why this client component exists at all.** The page is a server component and the card needs a
 * few things a server component cannot hand it: the generic toast a failed like raises
 * (`useToast` is a hook) and, from 04-08's share task, the four-branch share handler. Everything
 * else — the view, every label, every server action — is composed on the server and passed through
 * untouched, so this file decides nothing about what a post looks like.
 *
 * **The card is never withheld behind its comments** (UI-SPEC E10/E13 partial): the comment list
 * carries its own error and loading branches inside itself, so a comment page that failed renders
 * an inline retry WHERE THE ROWS WOULD BE and the post above it is unaffected.
 *
 * **One tap on its video opens Reels over the page** (2026-10-09, `useReelsOverlay`) when the tenant
 * has Reels (`reels`): there is no feed page to continue from, so the overlay starts at this video
 * and continues with the newest ones ("Todos"). A like or a comment made there shows on the card on
 * return (the report replaces the card's pair and count, with a revision that re-seeds its like).
 */
export type PostDetailProps = {
  post: PostCardView;
  captionTruncateAt: number;
  locale: string;
  labels: PostCardLabels;
  onLike: (postId: string) => Promise<LikeOutcome>;
  onUnlike: (postId: string) => Promise<LikeOutcome>;
  /** The one toast a failed like raises; never an inline message (UI-SPEC E09). */
  genericErrorLabel: string;
  /**
   * FEED-07. `title` is the tenant's display name: the OS share sheet names the COMMUNITY, never a
   * caption (T-04-52). The url itself rides `post.shareUrl`, composed on the server.
   */
  share: { title: string; copied: string };
  /**
   * FEED-03's overflow menu (04-09). The page hosts its own rather than reaching for `FeedList`'s:
   * there is ONE card here, and a delete has nowhere to leave a column from — it navigates back to
   * `/inicio`, because the screen the member is standing on has just stopped existing (UI-D-16).
   */
  menu: {
    labels: PostMenuLabels;
    deletedLabel: string;
    /** 09-09 (D-475): the toast of a moderator's removal ("Publicação removida."). */
    removedLabel: string;
    onDelete: typeof deletePostAction;
    /** 11-20 (D-616, D-733): present when the page offers Denunciar and Bloquear (see `FeedSurface`). */
    safety?: PostMenuSafety;
    /**
     * 12.7 (D-911, D-925): the two server actions behind the pin row. OPTIONAL: without them the menu gets
     * no handler and draws no row, whatever the payload says.
     */
    pin?: { pinAction: typeof pinPostAction; unpinAction: typeof unpinPostAction };
  };
  comments: Omit<CommentsListProps, 'targetId' | 'variant'>;
  /** 2026-10-09: the Reels overlay (`reelsOverlayProps`); `null` or absent without Reels. */
  reels?: ReelsOverlayBinding | null;
};

export function PostDetail({
  post,
  captionTruncateAt,
  locale,
  labels,
  onLike,
  onUnlike,
  genericErrorLabel,
  share,
  menu,
  comments,
  reels,
}: PostDetailProps) {
  const toast = useToast();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  // 11-20 (D-733): the post's menu and the comments below it share ONE report sheet.
  const safety = useReportAndBlock({ tenantName: share.title, safety: menu.safety });

  /** What the member did to this post in Reels, with a revision per report (2026-10-09). */
  const [reported, setReported] = useState<(ReelInteractionReport & { revision: number }) | null>(
    null,
  );
  // A new read of the post from the server (a refresh) is the truth again.
  const [seed, setSeed] = useState(post);
  if (seed !== post) {
    setSeed(post);
    setReported(null);
  }
  const onInteraction = useCallback(
    (postId: string, report: ReelInteractionReport) => {
      if (postId !== post.id) return;
      setReported((previous) => ({ ...report, revision: (previous?.revision ?? 0) + 1 }));
    },
    [post.id],
  );

  // 09-11 (UI-D-499): arriving here from the "Siga para ver" screen's follow (the same URL, re-rendered
  // by `router.refresh()`) moves focus into the post's region. The card is already the focusable
  // `role="article"` (`tabIndex={-1}`, `data-post-id`), so no wrapper is added to the page's flow.
  useEffect(() => {
    if (!consumeFocusAfterFollow(post.id)) return;
    document.querySelector<HTMLElement>(`[data-post-id="${post.id}"]`)?.focus();
  }, [post.id]);

  const { open, overlay } = useReelsOverlay({ reels, communityId: null, onInteraction });
  const shown = useMemo<PostCardView>(
    () =>
      reported
        ? {
            ...post,
            viewerLiked: reported.viewerLiked,
            likeCount: reported.likeCount,
            likeRevision: reported.revision,
            commentCount: reported.commentCount,
          }
        : post,
    [post, reported],
  );
  const onShare = useSharePost(share.title, {
    copied: share.copied,
    error: genericErrorLabel,
  });
  const deletePost = useDeletePost(menu.onDelete, {
    deleted: menu.deletedLabel,
    removed: menu.removedLabel,
    error: genericErrorLabel,
  });

  // 12.7 (D-911, D-916): the pin row's handler. The hook is always called (hooks cannot be conditional); the
  // handler reaches the menu only when the page passed the actions, and the row itself only when the API
  // sent `canPin`. The sentences are catalog keys; the limit one is formatted from the SERVER's number.
  const tp = useTranslations();
  const pinLabels = useMemo(
    () => ({
      pinned: tp('feed.pin.pinned'),
      unpinned: tp('feed.pin.unpinned'),
      limit: (limit: number) => tp('feed.pin.limit', { limit }),
      errorPin: tp('feed.pin.errorPin'),
      errorUnpin: tp('feed.pin.errorUnpin'),
    }),
    [tp],
  );
  const pinActions = useMemo(
    () => ({
      pin: menu.pin?.pinAction ?? (async () => ({ ok: false as const, code: 'generic' as const })),
      unpin:
        menu.pin?.unpinAction ?? (async () => ({ ok: false as const, code: 'generic' as const })),
    }),
    [menu.pin],
  );
  const togglePin = usePinPost(pinActions, pinLabels, post.author.membershipId);

  /**
   * The delete leaves the page only on a CONFIRMED removal: `useDeletePost` rejects on a refusal,
   * so the navigation below is unreachable unless the API really stamped the row. Staying put after
   * a refusal is the same "no optimistic removal" rule the feed column follows.
   */
  const confirmDelete = useCallback(
    async (postId: string, variant?: PostDeleteVariant) => {
      await deletePost(postId, variant);
      router.push('/inicio');
    },
    [deletePost, router],
  );

  const failToast = useCallback(() => {
    toast.show({ tone: 'error', message: genericErrorLabel });
  }, [toast, genericErrorLabel]);

  // UI-D-376 (08.2-09): a like or a comment action refused with `community_locked` (access lost
  // mid-session) toasts and refreshes; the refreshed page then lands on the locked community page.
  // UI-D-500 (09-11): one refused with `follow_required` (the viewer stopped following the author)
  // toasts its own sentence and refreshes; the same URL then re-renders as the "Siga para ver" screen.
  const t = useTranslations();
  const locked = useCommunityLockedRefusal(t('feed.errors.communityLocked'));
  const followRequired = useFollowRequiredRefusal(t('feed.errors.followRequired'));
  // 11.1-15 (UI-D-893): a REFUSED write (a bare 403) re-reads the page facts, so the control is gone.
  const refused = useRefusedRefresh();
  const likeFailed = useCallback(
    (code?: string) => {
      if (isCommunityLockedCode(code)) locked();
      else if (isFollowRequiredCode(code)) followRequired();
      else {
        failToast();
        if (isRefusedCode(code)) refused();
      }
    },
    [locked, followRequired, refused, failToast],
  );
  const commentsLocked = useCallback(
    (code: CommentAccessRefusal) => (isFollowRequiredCode(code) ? followRequired() : locked()),
    [locked, followRequired],
  );

  return (
    <>
      <PostCard
        post={shown}
        captionTruncateAt={captionTruncateAt}
        locale={locale}
        labels={labels}
        onLike={onLike}
        onUnlike={onUnlike}
        onLikeError={likeFailed}
        onShare={onShare}
        // The control renders only when the menu behind it would carry a row (04-06's rule): a
        // member on a shell with no share url has nothing to copy and nothing to manage.
        onMore={
          post.canManage || post.shareUrl || post.canReport === true
            ? () => setMenuOpen(true)
            : undefined
        }
        onOpenVideo={open}
      />
      <PostMenu
        open={menuOpen}
        target={{
          postId: post.id,
          shareUrl: post.shareUrl,
          canManage: post.canManage,
          editHref: post.editHref,
          ...(post.removal ? { removal: post.removal } : {}),
          // 12.7 (D-912): the API's pin datum, copied through ONLY when it sent it; never from `canManage`.
          ...(post.canPin === true ? { canPin: true as const } : {}),
          ...(post.pinned === true ? { pinned: true as const } : {}),
          // 10-11 (Pitfall 11): `followers` and `community` are both a member's post.
          memberPost: post.audience === 'followers' || post.audience === 'community',
          // 11-20 (D-733): the API's riders and the author, for the safety rows.
          ...(post.canReport || post.canBlock
            ? {
                ...(post.canReport ? { canReport: true } : {}),
                ...(post.canBlock ? { canBlock: true } : {}),
                authorName: post.author.displayName,
                ...(post.author.membershipId
                  ? { authorMembershipId: post.author.membershipId }
                  : {}),
              }
            : {}),
        }}
        onClose={() => setMenuOpen(false)}
        onSharePost={onShare}
        onDelete={confirmDelete}
        labels={safety.menuLabels(menu.labels)}
        onReport={safety.onReportPost}
        onBlock={safety.onBlockPost}
        onTogglePin={menu.pin ? togglePin : undefined}
      />
      {/* No `onOpenComments` and no sheet: the comments ARE the screen below. Wiring the card's
          comment control to a second surface here would open a bottom sheet over a list the member
          is already looking at — D-59's one-implementation rule read literally. */}
      <CommentsList
        {...comments}
        labels={safety.commentLabels(comments.labels)}
        onReportComment={safety.onReportComment}
        onBlockComment={safety.onBlockComment}
        targetId={post.id}
        variant="inline"
        onLocked={commentsLocked}
        onRefused={refused}
      />
      {overlay}
      {safety.element}
    </>
  );
}
