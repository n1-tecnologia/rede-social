// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { ToastProvider } from '@rede-social/ui';
import { cleanup, render } from '@testing-library/react';
import { MotionGlobalConfig } from 'motion/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PostCard,
  type PostCardLabels,
  type PostCardProps,
  type PostCardView,
} from '../ui/PostCard';

/**
 * 12.8-08 (SRCH-29, SRCH-30; D-933, D-934, D-942, D-944): the legend's highlight, drawn through the
 * real card. A mark is built from text slices over the one auto-linker's hook, never from markup,
 * so these cases read the DOM a member would get. Sentinel ASCII labels throughout.
 */

MotionGlobalConfig.skipAnimations = true;

afterEach(cleanup);

const LABELS: PostCardLabels = {
  more: 'more-label',
  like: 'like-label',
  unlike: 'unlike-label',
  comment: 'comment-label',
  share: 'share-label',
  moreOptions: 'more-options-label',
  likes: { one: '{count}-like', other: '{count}-likes' },
  comments: { one: '{count}-comment', other: '{count}-comments' },
  edited: 'edited-label',
  media: { carousel: 'carousel-label', attachmentError: 'attachment-error' },
};

function post(caption: string): PostCardView {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    caption,
    author: { displayName: 'author-name', profileHref: '/membros/m1', avatarUrl: null },
    createdAtIso: '2026-10-08T10:00:00.000Z',
    createdAtRelative: 'relative-time',
    createdAtAbsolute: 'absolute-time',
    community: null,
    shareUrl: null,
    edited: false,
    canManage: false,
    editHref: null,
    likeCount: 12,
    commentCount: 3,
    viewerLiked: false,
    ariaLabel: 'post-aria',
    media: { mediaKind: 'none' as const, images: [], attachments: [] },
  };
}

function renderCard(caption: string, props: Partial<PostCardProps> = {}) {
  const view = render(
    <ToastProvider>
      <PostCard
        post={post(caption)}
        captionTruncateAt={100}
        locale="pt-BR"
        labels={LABELS}
        onLike={vi.fn(async () => ({ ok: true as const, liked: true, likeCount: 13 }))}
        onUnlike={vi.fn(async () => ({ ok: true as const, liked: false, likeCount: 12 }))}
        {...props}
      />
    </ToastProvider>,
  );
  const legend = view.container.querySelector('p.whitespace-pre-wrap') as HTMLElement;
  return { ...view, legend };
}

describe('the highlight through the card (tracer)', () => {
  it('marks the ORIGINAL letters of the found word, accent kept', () => {
    const { legend } = renderCard('Maria Gonçalves chegou', { highlight: 'goncal' });
    const marks = legend.querySelectorAll('mark');
    expect(marks).toHaveLength(1);
    expect(marks[0]?.textContent).toBe('Gonçal');
    expect(legend.textContent).toBe('Maria Gonçalves chegou');
  });

  it('draws nothing and keeps the markup byte for byte without the prop', () => {
    const plain = renderCard('Maria Gonçalves chegou');
    const html = plain.legend.outerHTML;
    expect(plain.legend.querySelector('mark')).toBeNull();
    cleanup();
    const absent = renderCard('Maria Gonçalves chegou', { highlight: undefined });
    expect(absent.legend.outerHTML).toBe(html);
  });

  it('marks nothing for a term that is not in the legend, and the markup equals the unmarked one', () => {
    const plain = renderCard('Maria Gonçalves chegou');
    const html = plain.legend.outerHTML;
    cleanup();
    const miss = renderCard('Maria Gonçalves chegou', { highlight: 'zebra' });
    expect(miss.legend.querySelector('mark')).toBeNull();
    expect(miss.legend.outerHTML).toBe(html);
  });

  it('draws a mark outside a link with the inherited ink and inside a link with the neutral ink', () => {
    const { legend } = renderCard('veja guia e https://exemplo.com/guia agora', {
      highlight: 'guia',
    });
    const marks = Array.from(legend.querySelectorAll('mark'));
    expect(marks).toHaveLength(2);
    const outside = marks.find((m) => m.closest('a') === null) as HTMLElement;
    const inside = marks.find((m) => m.closest('a') !== null) as HTMLElement;
    for (const mark of [outside, inside]) {
      expect(mark.className).toContain('rounded-sm');
      expect(mark.className).toContain('bg-warning/30');
      expect(mark.className).toContain('font-bold');
    }
    expect(outside.className).toContain('text-inherit');
    expect(outside.className).not.toContain('text-text');
    expect(inside.className).toContain('text-text');
    expect(inside.className).not.toContain('text-inherit');
  });
});
