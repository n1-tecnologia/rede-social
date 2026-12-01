// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { ToastProvider } from '@rede-social/ui';
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedList, type FeedListProps } from '../ui/FeedList';
import type { PostCardView } from '../ui/PostCard';

/**
 * 12.8-08 (D-933): `FeedList` only passes the optional `highlight` term to each card. Absent, the list
 * is byte for byte what it was; present, every card marks the term in its legend. Sentinel ASCII
 * strings throughout.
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

function show(ui: ReactElement) {
  return render(<ToastProvider>{ui}</ToastProvider>);
}

const ok = async () => ({ ok: true as const, liked: true, likeCount: 1 });

function item(n: number, caption: string): PostCardView {
  return {
    id: `0000000${n}-0000-4000-8000-000000000001`,
    caption,
    author: { displayName: `author-${n}`, profileHref: `/membros/m${n}`, avatarUrl: null },
    createdAtIso: '2026-10-08T10:00:00.000Z',
    createdAtRelative: 'relative-time',
    createdAtAbsolute: 'absolute-time',
    community: null,
    shareUrl: null,
    edited: false,
    canManage: false,
    editHref: null,
    likeCount: 0,
    commentCount: 0,
    viewerLiked: false,
    ariaLabel: `post-${n}`,
    media: { mediaKind: 'none' as const, images: [], attachments: [] },
  };
}

function listProps(overrides: Partial<FeedListProps> = {}): FeedListProps {
  return {
    initialItems: [item(1, 'Maria Gonçalves chegou'), item(2, 'o Gonçalo também veio')],
    initialCursor: null,
    canPost: false,
    captionTruncateAt: 100,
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

describe('FeedList - the highlight term (12.8-08, D-933)', () => {
  it('marks the term in every card it renders', () => {
    const { container } = show(<FeedList {...listProps({ highlight: 'goncal' })} />);
    const marks = Array.from(container.querySelectorAll('mark'));
    expect(marks.map((m) => m.textContent)).toEqual(['Gonçal', 'Gonçal']);
  });

  it('without the term renders the markup of an unmodified list', () => {
    const plain = show(<FeedList {...listProps()} />).container.innerHTML;
    cleanup();
    const absent = show(<FeedList {...listProps({ highlight: undefined })} />).container.innerHTML;
    expect(absent).toBe(plain);
    expect(plain).not.toContain('<mark');
  });

  it('a term the legends do not hold changes nothing and never hides a card', () => {
    const plain = show(<FeedList {...listProps()} />).container.innerHTML;
    cleanup();
    const view = show(<FeedList {...listProps({ highlight: 'zebra' })} />);
    expect(view.container.innerHTML).toBe(plain);
    expect(screen.getAllByRole('article')).toHaveLength(2);
  });
});
