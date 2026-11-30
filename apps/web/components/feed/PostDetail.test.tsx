// @vitest-environment happy-dom

import type { PostCardProps, PostCardView } from '@rede-social/module-feed/ui';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { consumeGridScrollAfterPin } from '@/components/profile/pin-return';
import { markFocusAfterFollow } from '@/components/social/post-focus';
import type { ReelView } from '@/lib/reels';
import type { ReelsOverlayBinding, ReelsOverlayProps } from '../reels/ReelsOverlay';
import type { PostDetailProps } from './PostDetail';

/**
 * 2026-10-09 — on the post page one tap on the video opens Reels over the page. There is no feed
 * page to continue from, so the start is `loadReelStartAction` in "Todos" (no page read first), and
 * what the member did in Reels re-seeds the card (a revision per report) until the server reads the
 * post again.
 *
 * `PostCard`, `CommentsList`, `PostMenu` and `ReelsOverlay` are stand-ins that record their props.
 */

const { cards, menus, overlays, loadPage, loadStart, toast, refresh, comments } = vi.hoisted(
  () => ({
    cards: [] as PostCardProps[],
    menus: [] as Array<{
      target: { memberPost?: boolean; canPin?: true; pinned?: true } | null;
      onTogglePin?: (postId: string, pin: boolean) => Promise<void>;
    }>,
    overlays: [] as ReelsOverlayProps[],
    loadPage: vi.fn(),
    loadStart: vi.fn(),
    toast: { show: vi.fn(), dismiss: vi.fn() },
    refresh: vi.fn(),
    comments: [] as Array<{ onLocked?: (code?: string) => void }>,
  }),
);

vi.mock('@rede-social/module-feed/ui', () => ({
  PostCard: (props: PostCardProps) => {
    cards.push(props);
    return <div data-post-id={props.post.id} tabIndex={-1} />;
  },
  CommentsList: (props: { onLocked?: (code?: string) => void }) => {
    comments.push(props);
    return null;
  },
  PostMenu: (props: {
    target: { memberPost?: boolean; canPin?: true; pinned?: true } | null;
    onTogglePin?: (postId: string, pin: boolean) => Promise<void>;
  }) => {
    menus.push(props);
    return null;
  },
}));

vi.mock('@/components/reels/ReelsOverlay', () => ({
  ReelsOverlay: (props: ReelsOverlayProps) => {
    overlays.push(props);
    return <div role="dialog" aria-label="overlay" />;
  },
}));

vi.mock('@/components/reels/ReelsHost', () => ({ REELS_ALL_LANE: 'all' }));

vi.mock('@/app/(app)/reels/reels-actions', () => ({
  loadReelsPageAction: loadPage,
  loadReelStartAction: loadStart,
}));

vi.mock('@/components/media/FeedVideo', () => ({ suspendFeedVideos: () => () => {} }));

vi.mock('./useSharePost', () => ({ useSharePost: () => vi.fn() }));
vi.mock('./useDeletePost', () => ({ useDeletePost: () => vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${JSON.stringify(values)}` : key,
}));

vi.mock('@rede-social/ui', async (orig) => ({
  ...(await orig<typeof import('@rede-social/ui')>()),
  useToast: () => toast,
}));

const { PostDetail } = await import('./PostDetail');

const POST_ID = '00000000-0000-4000-8000-000000000001';
const AUTHOR_ID = '00000000-0000-4000-8000-0000000000a1';

function post(): PostCardView {
  return {
    id: POST_ID,
    viewerLiked: false,
    likeCount: 4,
    commentCount: 2,
    canManage: false,
    // 12.7: the page reads the author's membership id for the pin hook's scroll mark.
    author: { membershipId: AUTHOR_ID, displayName: 'Helena' },
    shareUrl: null,
    editHref: null,
  } as PostCardView;
}

function detail(view: PostCardView): PostDetailProps {
  return {
    post: view,
    captionTruncateAt: 200,
    locale: 'pt-BR',
    labels: {} as PostDetailProps['labels'],
    onLike: vi.fn(),
    onUnlike: vi.fn(),
    genericErrorLabel: 'error',
    share: { title: 'tenant', copied: 'copied' },
    menu: {
      labels: {} as PostDetailProps['menu']['labels'],
      deletedLabel: 'deleted',
      removedLabel: 'removed',
      onDelete: vi.fn(),
    },
    comments: {} as PostDetailProps['comments'],
    reels: { labels: { region: 'region' }, backLabel: 'back' } as ReelsOverlayBinding,
  };
}

const card = () => {
  const last = cards.at(-1);
  if (!last) throw new Error('the card never rendered');
  return last;
};

async function flush(times = 4) {
  for (let tick = 0; tick < times; tick += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

beforeEach(() => {
  menus.length = 0;
  comments.length = 0;
  cards.length = 0;
  overlays.length = 0;
  vi.clearAllMocks();
  window.history.replaceState(null, '', `/post/${POST_ID}`);
  loadStart.mockResolvedValue({ ok: true, items: [{ id: POST_ID } as ReelView], nextCursor: null });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PostDetail — the post page opens Reels at its video (2026-10-09)', () => {
  it('without Reels the card gets no open', () => {
    render(<PostDetail {...detail(post())} reels={null} />);
    expect(card().onOpenVideo).toBeUndefined();
  });

  it('opens with the fallback start in Todos, never a page read', async () => {
    render(<PostDetail {...detail(post())} />);
    await act(async () => {
      card().onOpenVideo?.(POST_ID);
    });
    await flush();

    expect(loadPage).not.toHaveBeenCalled();
    expect(loadStart).toHaveBeenCalledWith(POST_ID, null);
    expect(overlays.at(-1)?.lane).toBe('all');
    expect(overlays.at(-1)?.start).toMatchObject({ status: 'ready', index: 0 });
  });

  it('a report re-seeds the card with a fresh revision; a new read of the post drops it', async () => {
    const props = detail(post());
    const { rerender } = render(<PostDetail {...props} />);
    await act(async () => {
      card().onOpenVideo?.(POST_ID);
    });
    await flush();

    await act(async () => {
      overlays.at(-1)?.onInteraction?.(POST_ID, {
        viewerLiked: true,
        likeCount: 5,
        commentCount: 3,
      });
    });
    expect(card().post).toMatchObject({
      viewerLiked: true,
      likeCount: 5,
      commentCount: 3,
      likeRevision: 1,
    });

    rerender(<PostDetail {...props} post={{ ...post(), likeCount: 6 }} />);
    expect(card().post.likeCount).toBe(6);
    expect(card().post.likeRevision).toBeUndefined();
  });
});

describe('PostDetail - focus after the "Siga para ver" follow (09-11, UI-D-499)', () => {
  it('moves focus into the post region when the locked screen marked this post', () => {
    markFocusAfterFollow(POST_ID);
    const { container } = render(<PostDetail {...detail(post())} />);
    expect(document.activeElement).toBe(container.querySelector(`[data-post-id="${POST_ID}"]`));
  });

  it('leaves focus alone when nothing was marked, or another post was', () => {
    markFocusAfterFollow('another-post');
    const { container } = render(<PostDetail {...detail(post())} />);
    expect(document.activeElement).not.toBe(container.querySelector(`[data-post-id="${POST_ID}"]`));
  });
});

/**
 * 09-11 (UI-D-500, UI-D-376): on the post page a like or a comment refused with `follow_required`
 * toasts the follow sentence (info) and refreshes the route, so the page lands on the locked screen;
 * `community_locked` keeps its own sentence; any other code is the generic error toast.
 */
describe('PostDetail - the mid-session refusals', () => {
  it('a like refused with follow_required toasts the follow sentence and refreshes once', () => {
    render(<PostDetail {...detail(post())} />);
    card().onLikeError?.('follow_required');
    expect(toast.show).toHaveBeenCalledWith({
      tone: 'info',
      message: 'feed.errors.followRequired',
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('the inline comment list refused with follow_required does the same', () => {
    render(<PostDetail {...detail(post())} />);
    comments.at(-1)?.onLocked?.('follow_required');
    expect(toast.show).toHaveBeenCalledWith({
      tone: 'info',
      message: 'feed.errors.followRequired',
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('community_locked keeps its own sentence and refresh, from both entries', () => {
    render(<PostDetail {...detail(post())} />);
    card().onLikeError?.('community_locked');
    comments.at(-1)?.onLocked?.('community_locked');
    expect(toast.show).toHaveBeenNthCalledWith(1, {
      tone: 'info',
      message: 'feed.errors.communityLocked',
    });
    expect(toast.show).toHaveBeenNthCalledWith(2, {
      tone: 'info',
      message: 'feed.errors.communityLocked',
    });
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('any other code is the generic error toast and no refresh', () => {
    render(<PostDetail {...detail(post())} />);
    card().onLikeError?.('generic');
    expect(toast.show).toHaveBeenCalledWith({ tone: 'error', message: 'error' });
    expect(refresh).not.toHaveBeenCalled();
  });
});

/**
 * 10-11 (UI-D-509, Pitfall 11): the menu's wording follows the author kind. A post stamped
 * `'followers'` or `'community'` is a member's; an organization post (no key, or `'tenant'`) is not.
 */
describe('PostDetail - the menu target says whether it is a member post (10-11)', () => {
  const memberPostOf = (audience?: 'tenant' | 'followers' | 'community') => {
    render(<PostDetail {...detail({ ...post(), ...(audience ? { audience } : {}) })} />);
    const last = menus.at(-1);
    if (!last?.target) throw new Error('the menu never got a target');
    return last.target.memberPost;
  };

  it('an organization post is not a member post', () => {
    expect(memberPostOf()).toBe(false);
    cleanup();
    expect(memberPostOf('tenant')).toBe(false);
  });

  it('followers and community are member posts', () => {
    expect(memberPostOf('followers')).toBe(true);
    cleanup();
    expect(memberPostOf('community')).toBe(true);
  });
});

describe('PostDetail - the pin row (12.7, D-911, D-912, D-925)', () => {
  const menu = () => {
    const last = menus.at(-1);
    if (!last) throw new Error('the menu never rendered');
    return last;
  };
  const withPin = (view: PostCardView, pinAction = vi.fn(), unpinAction = vi.fn()) => ({
    ...detail(view),
    menu: { ...detail(view).menu, pin: { pinAction, unpinAction } },
  });

  it('PD1: a post with canPin gives the menu the datum and a handler that reaches the action and toasts', async () => {
    const pinAction = vi.fn().mockResolvedValue({ ok: true, pinned: true });
    render(<PostDetail {...withPin({ ...post(), canPin: true }, pinAction)} />);
    expect(menu().target).toMatchObject({ canPin: true });
    expect('pinned' in (menu().target ?? {})).toBe(false);
    expect(menu().onTogglePin).toBeTypeOf('function');

    await act(async () => {
      await menu().onTogglePin?.(POST_ID, true);
    });
    expect(pinAction).toHaveBeenCalledWith(POST_ID);
    expect(toast.show).toHaveBeenCalledWith({ tone: 'success', message: 'feed.pin.pinned' });
  });

  it('PD2: a pinned post carries pinned, and the handler unpins through the other action', async () => {
    const unpinAction = vi.fn().mockResolvedValue({ ok: true, pinned: false });
    render(
      <PostDetail {...withPin({ ...post(), canPin: true, pinned: true }, vi.fn(), unpinAction)} />,
    );
    expect(menu().target).toMatchObject({ canPin: true, pinned: true });
    await act(async () => {
      await menu().onTogglePin?.(POST_ID, false);
    });
    expect(unpinAction).toHaveBeenCalledWith(POST_ID);
    expect(toast.show).toHaveBeenCalledWith({ tone: 'success', message: 'feed.pin.unpinned' });
  });

  it('PD3: the limit notice is the catalog sentence fed by the SERVER number', async () => {
    const pinAction = vi.fn().mockResolvedValue({ ok: false, code: 'limit', limit: 5 });
    render(<PostDetail {...withPin({ ...post(), canPin: true }, pinAction)} />);
    await act(async () => {
      await menu().onTogglePin?.(POST_ID, true);
    });
    expect(toast.show).toHaveBeenCalledWith({
      tone: 'info',
      message: 'feed.pin.limit:{"limit":5}',
      durationMs: 5000,
    });
  });

  it('PD4: a payload WITHOUT canPin (an API older than the web) gives no canPin or pinned key', () => {
    render(<PostDetail {...withPin(post())} />);
    expect('canPin' in (menu().target ?? {})).toBe(false);
    expect('pinned' in (menu().target ?? {})).toBe(false);
  });

  it('PD5: a bare not_found from an API with no pin route yet is the failure notice and a rejection, never a crash', async () => {
    const pinAction = vi.fn().mockResolvedValue({ ok: false, code: 'not_found' });
    render(<PostDetail {...withPin({ ...post(), canPin: true }, pinAction)} />);
    await act(async () => {
      await expect(menu().onTogglePin?.(POST_ID, true)).rejects.toThrow('post_pin_refused');
    });
    expect(toast.show).toHaveBeenCalledTimes(1);
    expect(toast.show).toHaveBeenCalledWith({ tone: 'error', message: 'feed.pin.errorPin' });
  });

  it('PD6: without menu.pin there is no handler, even for a post with canPin', () => {
    render(<PostDetail {...detail({ ...post(), canPin: true })} />);
    expect(menu().onTogglePin).toBeUndefined();
  });

  it('PD7: canManage alone never produces canPin', () => {
    render(<PostDetail {...withPin({ ...post(), canManage: true })} />);
    expect('canPin' in (menu().target ?? {})).toBe(false);
  });

  it("PD8: a successful write leaves the scroll mark of the post author's membership", async () => {
    consumeGridScrollAfterPin(AUTHOR_ID);
    const pinAction = vi.fn().mockResolvedValue({ ok: true, pinned: true });
    render(<PostDetail {...withPin({ ...post(), canPin: true }, pinAction)} />);
    await act(async () => {
      await menu().onTogglePin?.(POST_ID, true);
    });
    expect(consumeGridScrollAfterPin(AUTHOR_ID)).toBe(true);
  });
});
