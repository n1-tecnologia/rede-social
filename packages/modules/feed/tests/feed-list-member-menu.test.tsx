// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { ToastProvider } from '@rede-social/ui';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedList, type FeedListProps } from '../ui/FeedList';
import type { PostCardView } from '../ui/PostCard';
import type { PostMenuLabels } from '../ui/PostMenu';

/**
 * 10-11 (UI-D-509, Pitfall 11, MCOMM-08): the post menu's wording follows the AUTHOR KIND, not the
 * `'followers'` literal alone. A post stamped `'community'` is a member's too (the creator's), so its
 * author's delete confirmation uses the member body; an organization post (`'tenant'`, or no key on the
 * wire) keeps the organization body. Sentinel ASCII strings throughout.
 */

vi.mock('motion/react', async () => {
  const { createElement, forwardRef } = await import('react');
  const MOTION_ONLY = new Set(['initial', 'animate', 'exit', 'transition', 'variants', 'layout']);
  const cache = new Map<string, unknown>();
  const proxy = new Proxy(
    {},
    {
      get: (_target, tag: string) => {
        const cached = cache.get(tag);
        if (cached) return cached;
        const component = forwardRef((props: Record<string, unknown>, ref: unknown) => {
          const plain: Record<string, unknown> = {};
          for (const [key, value] of Object.entries(props)) {
            if (!MOTION_ONLY.has(key)) plain[key] = value;
          }
          return createElement(tag, { ...plain, ref });
        });
        cache.set(tag, component);
        return component;
      },
    },
  );
  return {
    motion: proxy,
    AnimatePresence: ({ children }: { children?: unknown }) => children,
    useReducedMotion: () => true,
  };
});

afterEach(cleanup);

const MENU_LABELS: PostMenuLabels = {
  edit: 'edit-label',
  copyLink: 'copy-link-label',
  delete: 'delete-label',
  deleteTitle: 'delete-title',
  deleteBody: 'delete-body-org',
  deleteBodyMember: 'delete-body-member',
  deleteConfirm: 'delete-confirm',
  deleteCancel: 'delete-cancel',
  remove: 'remove-label',
  removeTitle: 'remove-title',
  removeBody: 'remove-body',
  removeConfirm: 'remove-confirm',
  removeCancel: 'remove-cancel',
};

const ok = async () => ({ ok: true as const, liked: true, likeCount: 1 });

function listProps(overrides: Partial<FeedListProps> = {}): FeedListProps {
  return {
    initialItems: [],
    initialCursor: null,
    canPost: false,
    captionTruncateAt: 200,
    locale: 'pt-BR',
    labels: {
      region: 'region-label',
      more: 'more-label',
      carousel: 'carousel-label',
      attachmentError: 'attachment-error',
      like: 'like-label',
      unlike: 'unlike-label',
      comment: 'comment-label',
      share: 'share-label',
      moreOptions: 'more-options-label',
      likes: { one: '{count}-like', other: '{count}-likes' },
      comments: { one: '{count}-comment', other: '{count}-comments' },
      edited: 'edited-label',
      emptyTitle: 'empty-title',
      emptyBody: 'empty-body',
      emptyBodyAuthor: 'empty-body-author',
      emptyCta: 'empty-cta',
      errorTitle: 'error-title',
      errorBody: 'error-body',
      errorRetry: 'error-retry',
      loadMoreError: 'load-more-error',
      loadMoreRetry: 'load-more-retry',
      createCta: 'create-cta',
      createFab: 'create-fab',
      genericError: 'generic-error',
    },
    onLoadMore: vi.fn(async () => ({ ok: false as const })),
    onRefresh: vi.fn(async () => ({ ok: false as const })),
    onLike: ok,
    onUnlike: ok,
    ...overrides,
  };
}

function item(audience?: 'tenant' | 'followers' | 'community') {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    caption: 'caption-1',
    author: { displayName: 'author-1', profileHref: '/membros/m1', avatarUrl: null },
    createdAtIso: '2026-10-08T10:00:00.000Z',
    createdAtRelative: 'relative-time',
    createdAtAbsolute: 'absolute-time',
    community: null,
    shareUrl: null,
    edited: false,
    canManage: true,
    editHref: '/post/1/editar',
    likeCount: 0,
    commentCount: 0,
    viewerLiked: false,
    ariaLabel: 'post-1',
    media: { mediaKind: 'none' as const, images: [], attachments: [] },
    ...(audience ? { audience } : {}),
  };
}

function openDelete(audience?: 'tenant' | 'followers' | 'community') {
  render(
    <ToastProvider>
      <FeedList
        {...listProps({
          initialItems: [item(audience)],
          menu: { labels: MENU_LABELS, onDelete: vi.fn(async () => {}) },
        })}
      />
    </ToastProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'more-options-label' }));
  fireEvent.click(screen.getByRole('button', { name: 'delete-label' }));
}

describe('FeedList - the delete wording follows the author kind (10-11)', () => {
  it('an organization post (no audience key, or tenant) keeps the organization body', () => {
    openDelete();
    expect(screen.getByText('delete-body-org')).toBeInTheDocument();
    cleanup();
    openDelete('tenant');
    expect(screen.getByText('delete-body-org')).toBeInTheDocument();
  });

  it('a member post (followers) uses the member body', () => {
    openDelete('followers');
    expect(screen.getByText('delete-body-member')).toBeInTheDocument();
  });

  it('a member-community post (community) is a member post too: the member body', () => {
    openDelete('community');
    expect(screen.getByText('delete-body-member')).toBeInTheDocument();
    expect(screen.queryByText('delete-body-org')).toBeNull();
  });
});

describe('FeedList - the report and block rows follow the post riders (11-20, D-733)', () => {
  const SAFETY_LABELS = { ...MENU_LABELS, report: 'report-post', block: 'block-{nome}' };

  function openSafety(post: PostCardView) {
    const onReport = vi.fn();
    const onBlock = vi.fn();
    render(
      <ToastProvider>
        <FeedList
          {...listProps({
            initialItems: [post],
            menu: {
              labels: SAFETY_LABELS,
              onDelete: vi.fn(async () => {}),
              onReport,
              onBlock,
            },
          })}
        />
      </ToastProvider>,
    );
    return { onReport, onBlock };
  }

  it("another member's post: the control opens Denunciar and Bloquear, handing the target to the host", () => {
    const { onReport, onBlock } = openSafety({
      ...item('followers'),
      canManage: false,
      editHref: null,
      canReport: true,
      canBlock: true,
      author: {
        displayName: 'Carla Nunes',
        profileHref: '/membros/m1',
        membershipId: 'm1',
        avatarUrl: null,
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'more-options-label' }));
    fireEvent.click(screen.getByRole('button', { name: 'report-post' }));
    expect(onReport).toHaveBeenCalledWith(
      expect.objectContaining({ postId: '00000000-0000-4000-8000-000000000001' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'more-options-label' }));
    fireEvent.click(screen.getByRole('button', { name: 'block-Carla Nunes' }));
    expect(onBlock).toHaveBeenCalledWith(
      expect.objectContaining({ authorMembershipId: 'm1', authorName: 'Carla Nunes' }),
    );
  });

  it('a post with no riders and nothing to copy draws no overflow control at all', () => {
    openSafety({ ...item(), canManage: false, editHref: null });
    expect(screen.queryByRole('button', { name: 'more-options-label' })).toBeNull();
  });

  it('a canReport-only post (staff viewer) holds Denunciar and no Bloquear', () => {
    openSafety({ ...item('followers'), canManage: false, editHref: null, canReport: true });
    fireEvent.click(screen.getByRole('button', { name: 'more-options-label' }));
    expect(screen.getByRole('button', { name: 'report-post' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^block-/ })).toBeNull();
  });
});

describe('FeedList - the feed menu never offers the pin row (12.7, D-911)', () => {
  it('a post whose view carries canPin and pinned opens a menu with no pin row', () => {
    render(
      <ToastProvider>
        <FeedList
          {...listProps({
            initialItems: [{ ...item(), canPin: true as const, pinned: true as const }],
            menu: {
              labels: { ...MENU_LABELS, pin: 'pin-label', unpin: 'unpin-label' },
              onDelete: vi.fn(async () => {}),
            },
          })}
        />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'more-options-label' }));
    // The author's own rows are there, the pin row is not: the list menu has no handler for it.
    expect(screen.getByRole('button', { name: 'delete-label' })).toBeInTheDocument();
    expect(screen.queryByText('pin-label')).toBeNull();
    expect(screen.queryByText('unpin-label')).toBeNull();
  });
});
