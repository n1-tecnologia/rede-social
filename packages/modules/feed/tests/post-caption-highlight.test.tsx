// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { ToastProvider } from '@rede-social/ui';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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

/** The text the member reads: the legend's own text, the mark pieces included. */
function textOf(legend: HTMLElement): string {
  return legend.textContent ?? '';
}

describe('the standard cut with marks (UIC-22)', () => {
  const caption = `${'alvo '.repeat(8)}${'preenchimento '.repeat(20)}e outro alvo no fim`;

  it('a first match inside the cut renders the cut with the match marked, and "… mais" expands to every match marked', () => {
    const { legend } = renderCard(caption, { highlight: 'alvo' });
    // the cut is the feed's own: the first 100 characters, no leading ellipsis
    expect(textOf(legend).startsWith('alvo alvo')).toBe(true);
    expect(textOf(legend).replace('more-label', '')).toBe(caption.slice(0, 100));
    expect(legend.querySelectorAll('mark').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'more-label' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'more-label' }));
    expect(screen.queryByRole('button', { name: 'more-label' })).toBeNull();
    expect(textOf(legend)).toBe(caption);
    expect(legend.querySelectorAll('mark')).toHaveLength(caption.split('alvo').length - 1);
  });
});

describe('the window beyond the cut (UIC-23)', () => {
  const lead = 'palavra '.repeat(30);
  const caption = `${lead}ALVO e depois ${'segue '.repeat(40)}outro ALVO distante`;

  it('opens with a leading "… " as text, marks the match and offers "… mais"', () => {
    const { legend } = renderCard(caption, { highlight: 'alvo' });
    expect(textOf(legend).startsWith('\u2026 ')).toBe(true);
    // the "… " is a text node, never a control
    expect(legend.querySelectorAll('button')).toHaveLength(1);
    const marks = legend.querySelectorAll('mark');
    expect(marks).toHaveLength(1);
    expect(marks[0]?.textContent).toBe('ALVO');
    expect(screen.getByRole('button', { name: 'more-label' })).toBeInTheDocument();
    // the match decides the window and the second match, beyond it, is not drawn yet
    expect(textOf(legend)).not.toContain('distante');
  });

  it('"… mais" shows the legend from its first character with every match marked, and there is no "menos"', () => {
    const { legend } = renderCard(caption, { highlight: 'alvo' });
    fireEvent.click(screen.getByRole('button', { name: 'more-label' }));
    expect(textOf(legend)).toBe(caption);
    expect(legend.querySelectorAll('mark')).toHaveLength(2);
    expect(legend.querySelectorAll('button')).toHaveLength(0);
  });

  it('a card is never expanded on its own: the window shows the match without the whole legend', () => {
    const { legend } = renderCard(caption, { highlight: 'alvo' });
    expect(textOf(legend).length).toBeLessThan(caption.length);
  });

  it('a window near the end of the legend has no "… mais"', () => {
    const tail = `${'palavra '.repeat(40)}ALVO`;
    renderCard(tail, { highlight: 'alvo' });
    expect(screen.queryByRole('button', { name: 'more-label' })).toBeNull();
  });
});

describe('a match inside an auto-linked URL (UIC-24)', () => {
  const caption = 'veja https://exemplo.com/guia-de-estudo agora';

  it('keeps ONE anchor with the original href, target and rel, holding text and mark pieces', () => {
    const { legend } = renderCard(caption, { highlight: 'estudo' });
    const anchors = legend.querySelectorAll('a');
    expect(anchors).toHaveLength(1);
    const anchor = anchors[0] as HTMLAnchorElement;
    expect(anchor.getAttribute('href')).toBe('https://exemplo.com/guia-de-estudo');
    expect(anchor.getAttribute('target')).toBe('_blank');
    expect(anchor.getAttribute('rel')).toBe('noopener noreferrer nofollow');
    expect(anchor.className).toBe('text-brand underline-offset-2 hover:underline');
    expect(anchor.textContent).toBe('https://exemplo.com/guia-de-estudo');
    const marks = anchor.querySelectorAll('mark');
    expect(marks).toHaveLength(1);
    expect(marks[0]?.textContent).toBe('estudo');
    expect(marks[0]?.className).toContain('text-text');
    expect(marks[0]?.className).not.toContain('text-inherit');
  });

  it('a mark in plain text beside it keeps the inherited ink', () => {
    const { legend } = renderCard('estudo: https://exemplo.com/estudo', { highlight: 'estudo' });
    const marks = Array.from(legend.querySelectorAll('mark'));
    expect(marks).toHaveLength(2);
    expect(marks.filter((m) => m.closest('a') === null)[0]?.className).toContain('text-inherit');
    expect(marks.filter((m) => m.closest('a') !== null)[0]?.className).toContain('text-text');
  });

  it('a match that spans plain text and a link becomes two adjacent marks', () => {
    const { legend } = renderCard('veja https://exemplo.com agora', { highlight: 'veja https://' });
    const marks = Array.from(legend.querySelectorAll('mark'));
    expect(marks.map((m) => m.textContent)).toEqual(['veja ', 'https://']);
    expect(marks[0]?.closest('a')).toBeNull();
    expect(marks[1]?.closest('a')).not.toBeNull();
    expect(legend.querySelectorAll('a')).toHaveLength(1);
  });
});

describe('a URL that touches the cut (UIC-35, D-944: pinned, not changed)', () => {
  const URL = 'https://exemplo.com/caminho/muito/longo/que/atravessa';
  // The URL starts at 80, so the 100-character cut falls inside it.
  const straddle = `${'a'.repeat(79)} ${URL} e depois o resto do texto ${'b'.repeat(120)}`;

  it('(i) without the term the URL cut at the limit is a link to the CUT address', () => {
    const { legend } = renderCard(straddle);
    const anchors = legend.querySelectorAll('a');
    expect(anchors).toHaveLength(1);
    expect(anchors[0]?.getAttribute('href')).toBe(URL.slice(0, 100 - 80));
    expect(legend.querySelector('mark')).toBeNull();
  });

  it('(i) the markup with an absent term is exactly what the unmodified card renders', () => {
    const plain = renderCard(straddle);
    const html = plain.legend.outerHTML;
    cleanup();
    expect(renderCard(straddle, { highlight: undefined }).legend.outerHTML).toBe(html);
    cleanup();
    expect(renderCard(straddle, { highlight: '' }).legend.outerHTML).toBe(html);
  });

  it('(ii) a match inside the cut URL is marked inside the link to the cut address', () => {
    const { legend } = renderCard(straddle, { highlight: 'exemplo' });
    const anchors = legend.querySelectorAll('a');
    expect(anchors).toHaveLength(1);
    expect(anchors[0]?.getAttribute('href')).toBe(URL.slice(0, 20));
    const marks = anchors[0]?.querySelectorAll('mark');
    expect(marks).toHaveLength(1);
    expect(marks?.[0]?.textContent).toBe('exemplo');
    expect(marks?.[0]?.className).toContain('text-text');
  });

  it('(iii) a window that starts INSIDE a URL has lost its https:// and the match is plain text', () => {
    const url = `https://exemplo.com/${'p'.repeat(60)}/final`;
    const lead = `${'a'.repeat(170)} `;
    const straddling = `${lead}${url} ${'x'.repeat(5)} ALVO ${'y'.repeat(200)}`;
    const match = straddling.indexOf('ALVO');
    // the raw window start (match - 30) falls inside the URL, after its scheme
    expect(match - 30).toBeGreaterThan(lead.length + 'https://'.length);
    expect(match - 30).toBeLessThan(lead.length + url.length);
    const { legend } = renderCard(straddling, { highlight: 'alvo' });
    expect(legend.querySelectorAll('a')).toHaveLength(0);
    expect(textOf(legend).startsWith('\u2026 ')).toBe(true);
    expect(textOf(legend)).not.toContain('https://');
    const marks = legend.querySelectorAll('mark');
    expect(marks).toHaveLength(1);
    expect(marks[0]?.className).toContain('text-inherit');
    expect(marks[0]?.closest('a')).toBeNull();
  });

  it('(iv) after "… mais" the same URL is whole again and links to the full address', () => {
    const url = `https://exemplo.com/${'p'.repeat(60)}/final`;
    const lead = `${'a'.repeat(170)} `;
    const caption = `${lead}${url} ${'x'.repeat(5)} ALVO ${'y'.repeat(200)}`;
    const { legend } = renderCard(caption, { highlight: 'alvo' });
    fireEvent.click(screen.getByRole('button', { name: 'more-label' }));
    const anchors = legend.querySelectorAll('a');
    expect(anchors).toHaveLength(1);
    expect(anchors[0]?.getAttribute('href')).toBe(url);
    expect(textOf(legend)).toBe(caption);
  });

  it('(v) a second match that the cut crosses is marked on its visible part only', () => {
    const caption = `alvo${'b'.repeat(94)}alvo${'c'.repeat(60)}`;
    expect(caption.indexOf('alvo', 4)).toBe(98);
    const { legend } = renderCard(caption, { highlight: 'alvo' });
    const marks = Array.from(legend.querySelectorAll('mark'));
    expect(marks.map((m) => m.textContent)).toEqual(['alvo', 'al']);
    // no leading ellipsis: the first match sits inside the feed's cut
    expect(textOf(legend).startsWith('alvo')).toBe(true);
  });
});

describe('long text and hostile text (UIC-25, T-12.8-09)', () => {
  it('keeps the line breaks and the pre-wrap, and a mark holds no newline of its own', () => {
    const { legend } = renderCard('uma linha\ncom alvo\nde novo alvo\nfim', { highlight: 'alvo' });
    expect(legend.className).toContain('whitespace-pre-wrap');
    expect(textOf(legend)).toBe('uma linha\ncom alvo\nde novo alvo\nfim');
    const marks = Array.from(legend.querySelectorAll('mark'));
    expect(marks).toHaveLength(2);
    for (const mark of marks) expect(mark.textContent).not.toContain('\n');
  });

  it('marks many matches', () => {
    const { legend } = renderCard('ab '.repeat(30), { highlight: 'ab' });
    expect(legend.querySelectorAll('mark')).toHaveLength(30);
  });

  it('renders an HTML-looking caption and term as characters, never as elements', () => {
    const html = '<img src=x onerror=alert(1)> <script>alert(2)</script>';
    const { legend, container } = renderCard(`oi ${html} tchau`, { highlight: 'onerror' });
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(textOf(legend)).toContain(html);
    expect(legend.querySelector('mark')?.textContent).toBe('onerror');
    cleanup();
    const again = renderCard(`oi ${html} tchau`, { highlight: '<img src=x' });
    expect(again.container.querySelector('img')).toBeNull();
    expect(again.legend.querySelector('mark')?.textContent).toBe('<img src=x');
  });

  it('shows a post whose term the database folds and the web does not, normally and unmarked', () => {
    const { legend } = renderCard('A Straße é longa', { highlight: 'strasse' });
    expect(legend.querySelector('mark')).toBeNull();
    expect(textOf(legend)).toBe('A Straße é longa');
  });
});
