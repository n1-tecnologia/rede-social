// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ProfilePostTile,
  type ProfilePostTileKind,
  type ProfilePostTileProps,
} from '../ui/ProfilePostTile';

/**
 * The seven renderings of one tile (Phase 12.6: D-905, D-906, D-907; UIC-02, UIC-03, UIC-15, UIC-39 to
 * UIC-42). Everything asserted is observable contract: the distinguishing classes, the glyph chip, the
 * text content. Every word is a sentinel ASCII prop (the package ships none).
 */

const LABELS = { processing: 'label-processing', failed: 'label-failed' };

const PHOTO = {
  assetId: '00000001-0000-4000-8000-000000000001',
  variantWidths: [320, 640, 1080] as number[],
};

function tile(kind: ProfilePostTileKind, over: Partial<ProfilePostTileProps> = {}) {
  const props: ProfilePostTileProps = {
    id: `post-${kind}`,
    href: `/post/post-${kind}`,
    name: `name-${kind}`,
    kind,
    photo: kind === 'photo' || kind === 'carousel' ? PHOTO : null,
    posterSrc: kind === 'video' ? '/v1/media/00000002-0000-4000-8000-000000000002/poster' : null,
    excerpt: kind === 'text' ? 'caption-text' : '',
    labels: LABELS,
    ...over,
  };
  return render(<ProfilePostTile {...props} />);
}

function anchor() {
  return screen.getByTestId('profile-post-tile');
}

// happy-dom loads no image, so every `<img>` reads `complete` with no natural width and `MediaImage`
// takes its degraded branch. The tests that look at the image say it decoded.
beforeEach(() => {
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(640);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ProfilePostTile kinds (UIC-15)', () => {
  it('photo: the first photo through MediaImage, no glyph, no text', () => {
    tile('photo');
    expect(anchor()).toHaveAttribute('data-kind', 'photo');
    expect(anchor()).toHaveClass('aspect-square', 'bg-bg-tertiary');
    expect(anchor().querySelectorAll('img')).toHaveLength(1);
    expect(screen.queryByTestId('profile-post-tile-chip')).toBeNull();
    expect(anchor().textContent).toBe('');
  });

  it('carousel: the first photo plus ONE stacked-squares chip in the top-right corner', () => {
    tile('carousel');
    expect(anchor()).toHaveAttribute('data-kind', 'carousel');
    expect(anchor().querySelectorAll('img')).toHaveLength(1);
    const chips = screen.getAllByTestId('profile-post-tile-chip');
    expect(chips).toHaveLength(1);
    expect(chips[0]).toHaveClass(
      'absolute',
      'top-2',
      'right-2',
      'h-6',
      'w-6',
      'rounded-full',
      'bg-black/55',
      'text-white',
    );
    expect(chips[0]).toHaveAttribute('aria-hidden', 'true');
    expect(chips[0]?.querySelector('svg')).toHaveClass('lucide-copy');
    expect(chips[0]?.querySelector('svg')).toHaveAttribute('width', '16');
  });

  it('video: the poster as a plain lazy img plus ONE Play chip (UIC-40)', () => {
    tile('video');
    expect(anchor()).toHaveAttribute('data-kind', 'video');
    const poster = anchor().querySelector('img');
    expect(poster).not.toBeNull();
    expect(poster).toHaveAttribute('src', '/v1/media/00000002-0000-4000-8000-000000000002/poster');
    expect(poster).toHaveAttribute('alt', '');
    expect(poster).toHaveAttribute('loading', 'lazy');
    expect(poster).toHaveAttribute('draggable', 'false');
    expect(poster).toHaveClass('object-cover');
    const chips = screen.getAllByTestId('profile-post-tile-chip');
    expect(chips).toHaveLength(1);
    const glyph = chips[0]?.querySelector('svg');
    expect(glyph).toHaveClass('lucide-play', 'fill-current');
  });

  it('text: the flat brand square with the caption as the only text (UIC-02)', () => {
    tile('text');
    expect(anchor()).toHaveAttribute('data-kind', 'text');
    expect(anchor()).toHaveClass('aspect-square', 'bg-brand', 'text-on-brand');
    expect(anchor()).not.toHaveClass('bg-bg-tertiary');
    expect(anchor().className).not.toMatch(/gradient/);
    expect(anchor().textContent).toBe('caption-text');
    expect(screen.queryByTestId('profile-post-tile-chip')).toBeNull();
    expect(anchor().querySelector('img')).toBeNull();
  });

  it('file: the same brand square with a centred FileText 20 and no caption', () => {
    tile('file');
    expect(anchor()).toHaveAttribute('data-kind', 'file');
    expect(anchor()).toHaveClass('bg-brand', 'text-on-brand');
    const glyph = anchor().querySelector('svg');
    expect(glyph).toHaveClass('lucide-file-text', 'text-on-brand');
    expect(glyph).toHaveAttribute('width', '20');
    expect(anchor().textContent).toBe('');
    expect(screen.queryByTestId('profile-post-tile-chip')).toBeNull();
  });

  it('processing: the fixed dark square, a spinner under motion-safe only, and the host label (UIC-42)', () => {
    tile('processing');
    expect(anchor()).toHaveAttribute('data-kind', 'processing');
    expect(anchor()).toHaveClass('aspect-square', 'bg-black/85', 'text-white');
    const spinner = anchor().querySelector('svg');
    expect(spinner).toHaveClass('lucide-loader-circle', 'motion-safe:animate-spin');
    expect(spinner?.getAttribute('class')).not.toMatch(/(^|\s)animate-spin/);
    expect(spinner).toHaveAttribute('width', '20');
    expect(anchor().textContent).toBe('label-processing');
    expect(anchor().innerHTML).not.toMatch(/danger|red-/);
  });

  it('failed: the same dark square, VideoOff that never spins, and the failed label', () => {
    tile('failed');
    expect(anchor()).toHaveAttribute('data-kind', 'failed');
    expect(anchor()).toHaveClass('bg-black/85', 'text-white');
    const glyph = anchor().querySelector('svg');
    expect(glyph).toHaveClass('lucide-video-off');
    expect(glyph?.getAttribute('class')).not.toMatch(/animate/);
    expect(anchor().textContent).toBe('label-failed');
    // the label wraps inside the 105px square (UIC-41)
    expect(screen.getByText('label-failed')).toHaveClass('break-words', 'text-xs', 'font-bold');
  });

  it('has exactly one corner glyph on carousel and video and none elsewhere (UIC-40)', () => {
    const counts: Record<ProfilePostTileKind, number> = {
      photo: 0,
      carousel: 1,
      video: 1,
      text: 0,
      file: 0,
      processing: 0,
      failed: 0,
    };
    for (const kind of Object.keys(counts) as ProfilePostTileKind[]) {
      tile(kind);
      expect(screen.queryAllByTestId('profile-post-tile-chip')).toHaveLength(counts[kind]);
      cleanup();
    }
  });

  it('ships no word of its own: only a text tile caption and the supplied labels are text (T-12.6-43)', () => {
    for (const kind of ['photo', 'carousel', 'video', 'file'] as const) {
      tile(kind);
      expect(anchor().textContent).toBe('');
      cleanup();
    }
    tile('processing', { labels: { processing: 'p-sentinel', failed: 'f-sentinel' } });
    expect(anchor().textContent).toBe('p-sentinel');
  });
});

describe('ProfilePostTile degraded states (UIC-03, UIC-11, UIC-39)', () => {
  it('a poster that fails is hidden and the ground with the Play chip stays, never a broken image', () => {
    tile('video');
    const poster = anchor().querySelector('img') as HTMLImageElement;
    fireEvent.error(poster);
    expect(anchor().querySelector('img')).toBeNull();
    expect(screen.getAllByTestId('profile-post-tile-chip')).toHaveLength(1);
    expect(anchor()).toHaveClass('bg-bg-tertiary');
    expect(anchor()).toHaveAttribute('href', '/post/post-video');
  });

  it('a video with no poster path keeps the ground and the Play chip only', () => {
    tile('video', { posterSrc: null });
    expect(anchor().querySelector('img')).toBeNull();
    expect(screen.getAllByTestId('profile-post-tile-chip')).toHaveLength(1);
  });

  it('a photo that fails to load degrades to the neutral square and the tile stays a link', () => {
    tile('photo');
    const image = anchor().querySelector('img') as HTMLImageElement;
    fireEvent.error(image);
    expect(anchor().querySelector('img')).toBeNull();
    expect(anchor()).toHaveClass('bg-bg-tertiary', 'aspect-square');
    expect(anchor()).toHaveAttribute('href', '/post/post-photo');
    expect(anchor()).toHaveAttribute('aria-label', 'name-photo');
  });

  it('a photo or carousel kind with no photo renders the ground and never throws', () => {
    tile('photo', { photo: null });
    expect(anchor().querySelector('img')).toBeNull();
    expect(anchor()).toHaveClass('bg-bg-tertiary', 'aspect-square');
    cleanup();
    tile('carousel', { photo: null });
    expect(anchor().querySelector('img')).toBeNull();
    expect(screen.getAllByTestId('profile-post-tile-chip')).toHaveLength(1);
  });

  it('a text tile with no excerpt still renders the brand ground (EP-063)', () => {
    tile('text', { excerpt: '' });
    expect(anchor()).toHaveClass('bg-brand', 'text-on-brand', 'aspect-square');
    expect(anchor().textContent).toBe('');
  });
});

describe('ProfilePostTile caption (D-906; UIC-20, UIC-27; EP-064)', () => {
  it('clamps a 2,000-character caption to four lines and five from md, in 14/700 at 1.5', () => {
    tile('text', { excerpt: 'palavra '.repeat(250).trim() });
    const caption = screen.getByText(/^palavra/);
    expect(caption).toHaveClass(
      'line-clamp-4',
      'md:line-clamp-5',
      'text-sm',
      'font-bold',
      'leading-normal',
    );
    expect(caption.textContent).toHaveLength(2000 - 1);
  });

  it('breaks an unbroken 300-character URL anywhere inside the clamp', () => {
    const url = `https://example.test/${'a'.repeat(280)}`;
    tile('text', { excerpt: url });
    const caption = screen.getByText(url);
    expect(caption).toHaveClass('break-words', '[overflow-wrap:anywhere]');
  });

  it('centres the caption in a padded flex box that fills the square', () => {
    tile('text');
    const box = screen.getByText('caption-text').parentElement;
    expect(box).toHaveClass(
      'flex',
      'h-full',
      'w-full',
      'items-center',
      'justify-center',
      'p-2',
      'md:p-4',
      'text-center',
    );
  });

  it('renders markup characters, quotes and a bidi override as TEXT with no element child (T-12.6-40)', () => {
    const caption = `<img src=x onerror=alert(1)> & "quotes" 'single' <a href="/evil">link</a> ‮override`;
    tile('text', { excerpt: caption });
    const span = screen.getByText(
      (_, element) =>
        element?.textContent === caption &&
        element.tagName === 'SPAN' &&
        element.children.length === 0,
    );
    expect(span).toBeInTheDocument();
    expect(span.children).toHaveLength(0);
    expect(anchor().querySelectorAll('a')).toHaveLength(0);
    expect(anchor().querySelectorAll('img')).toHaveLength(0);
    expect(span.textContent).toBe(caption);
  });

  it('never auto-links a URL in the caption (the tile is itself a link)', () => {
    tile('text', { excerpt: 'see https://example.test/page now' });
    expect(anchor().querySelectorAll('a')).toHaveLength(0);
    expect(anchor().textContent).toBe('see https://example.test/page now');
  });
});

describe('ProfilePostTile interaction (UI-D-905)', () => {
  it('is one plain anchor with the host href and name, no tabindex and no nested interactive content', () => {
    tile('text');
    expect(anchor().tagName).toBe('A');
    expect(anchor()).toHaveAttribute('href', '/post/post-text');
    expect(anchor()).toHaveAttribute('aria-label', 'name-text');
    expect(anchor()).not.toHaveAttribute('tabindex');
    expect(anchor()).not.toHaveAttribute('data-prefetch');
    expect(
      anchor().querySelectorAll('a, button, input, select, textarea, [tabindex]'),
    ).toHaveLength(0);
  });

  it('has the press state and the hover state, each with the reduced-motion guard', () => {
    tile('photo');
    expect(anchor()).toHaveClass(
      'transition-opacity',
      'active:opacity-80',
      'hover:opacity-90',
      'motion-reduce:transition-none',
    );
  });

  it('draws the two-tone focus indicator as a layer over the content, shown on keyboard focus only', () => {
    tile('photo');
    expect(anchor()).toHaveClass('group', 'focus-visible:outline-none');
    const ring = screen.getByTestId('profile-post-tile-focus-ring');
    expect(ring).toHaveAttribute('aria-hidden', 'true');
    expect(ring).toHaveClass(
      'pointer-events-none',
      'absolute',
      'inset-0',
      'opacity-0',
      'group-focus-visible:opacity-100',
    );
    // a 2px white ring with a 2px black ring just inside it, by palette words and never a hex
    expect(ring.className).toContain('shadow-[inset_0_0_0_2px_white,inset_0_0_0_4px_black]');
    // the layer comes AFTER the image, so it paints over a positioned photo
    expect(anchor().lastElementChild).toBe(ring);
  });

  it('has the focus layer on every kind, and no text inside it', () => {
    for (const kind of [
      'photo',
      'carousel',
      'video',
      'text',
      'file',
      'processing',
      'failed',
    ] as const) {
      tile(kind);
      const ring = screen.getByTestId('profile-post-tile-focus-ring');
      expect(ring.textContent).toBe('');
      cleanup();
    }
  });

  it('keeps every image undraggable and the tile unselectable', () => {
    tile('carousel');
    for (const image of anchor().querySelectorAll('img')) {
      expect(image).toHaveAttribute('draggable', 'false');
    }
    expect(anchor()).toHaveClass('select-none');
  });

  it('crops a very tall or wide photo to the square (object-cover) and never takes its ratio', () => {
    tile('photo');
    expect(anchor()).toHaveClass('aspect-square', 'overflow-hidden');
    expect(anchor().querySelector('img')).toHaveClass('object-cover');
  });
});
