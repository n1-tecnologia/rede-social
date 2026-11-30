// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfilePostGrid } from '../ui';
import type { ProfilePostTileView } from '../ui/ProfilePostTile';

/**
 * The publications grid of Phase 12.6 (D-904, D-908; GRID-26): a named list of plain anchors, three
 * to a row, every tile a square. Every word is a sentinel ASCII prop: the package ships none, which
 * `scripts/check-ui-literals.sh` checks on the sources.
 */

const LABELS = { processing: 'label-processing', failed: 'label-failed' };

function photoTile(n: number): ProfilePostTileView {
  return {
    id: `post-${n}`,
    href: `/post/post-${n}`,
    name: `name-${n}`,
    kind: 'photo',
    photo: {
      assetId: `0000000${n}-0000-4000-8000-00000000000${n}`,
      variantWidths: [320, 640, 1080],
    },
    posterSrc: null,
    excerpt: '',
  };
}

function Harness({ tiles }: { tiles: readonly ProfilePostTileView[] }) {
  return (
    <section>
      <h2 id="grid-heading">heading</h2>
      <ProfilePostGrid labelledBy="grid-heading" tiles={tiles} labels={LABELS} />
    </section>
  );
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

describe('ProfilePostGrid (tracer: a grid of photo tiles)', () => {
  it('is one list named by the heading, with the geometry of D-904', () => {
    render(<Harness tiles={[photoTile(1), photoTile(2), photoTile(3)]} />);
    const list = screen.getByRole('list', { name: 'heading' });
    expect(list).toBe(screen.getByTestId('profile-post-grid'));
    expect(list).toHaveClass('grid', 'grid-cols-3', 'gap-0.5');
    expect(list).toHaveClass('md:overflow-hidden', 'md:rounded-xl');
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
  });

  it('draws one anchor per tile with the given href and name, in the order given', () => {
    render(<Harness tiles={[photoTile(3), photoTile(1), photoTile(2)]} />);
    const links = screen.getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/post/post-3',
      '/post/post-1',
      '/post/post-2',
    ]);
    expect(links.map((a) => a.getAttribute('aria-label'))).toEqual(['name-3', 'name-1', 'name-2']);
    for (const link of links) {
      expect(link).toHaveClass('aspect-square');
      expect(link).toHaveAttribute('data-kind', 'photo');
    }
  });

  it('draws the first photo through the post ladder, decorative, lazy and centre-cropped', () => {
    render(<Harness tiles={[photoTile(1)]} />);
    const image = screen.getByTestId('profile-post-tile').querySelector('img');
    expect(image).not.toBeNull();
    expect(image).toHaveAttribute('alt', '');
    expect(image).toHaveAttribute('loading', 'lazy');
    expect(image).toHaveAttribute('draggable', 'false');
    expect(image).toHaveClass('object-cover');
    expect(image?.getAttribute('sizes')).toBe('(min-width: 768px) 226px, 34vw');
    expect(image?.getAttribute('srcset')).toContain(
      '/v1/media/00000001-0000-4000-8000-000000000001/w640',
    );
    expect(image?.parentElement).toHaveClass('aspect-square');
  });

  it('renders an empty named list for zero tiles and never throws', () => {
    render(<Harness tiles={[]} />);
    const list = screen.getByRole('list', { name: 'heading' });
    expect(list).toBeEmptyDOMElement();
  });
});

function kindTile(kind: ProfilePostTileView['kind'], n: number): ProfilePostTileView {
  return {
    id: `post-${n}`,
    href: `/post/post-${n}`,
    name: `name-${n}`,
    kind,
    photo: kind === 'photo' || kind === 'carousel' ? photoTile(n).photo : null,
    posterSrc:
      kind === 'video' ? `/v1/media/0000000${n % 10}-0000-4000-8000-000000000001/poster` : null,
    excerpt: kind === 'text' ? `caption-${n}` : '',
  };
}

describe('ProfilePostGrid pages (UIC-14, UIC-16, UIC-24; EP-062 to EP-065)', () => {
  it('a typical page of 24 tiles is eight rows of three, in the order given, with no overlay or text', () => {
    const tiles = Array.from({ length: 24 }, (_, i) => photoTile(i + 1));
    render(<Harness tiles={tiles} />);
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(24);
    expect(links.map((a) => a.getAttribute('href'))).toEqual(tiles.map((t) => t.href));
    // three columns: a grid-cols-3 list of 24 cells is eight rows
    expect(24 / 3).toBe(8);
    expect(screen.getByTestId('profile-post-grid')).toHaveClass('grid-cols-3');
    // no counter, overlay or text: the only text in the list is none at all for photo tiles
    expect(screen.getByTestId('profile-post-grid').textContent).toBe('');
    expect(screen.queryAllByTestId('profile-post-tile-chip')).toHaveLength(0);
  });

  it('one or two tiles keep the same square cell and the fixed three-column grid, never auto-fit', () => {
    for (const count of [1, 2]) {
      const tiles = Array.from({ length: count }, (_, i) => photoTile(i + 1));
      render(<Harness tiles={tiles} />);
      const list = screen.getByTestId('profile-post-grid');
      expect(list).toHaveClass('grid-cols-3');
      expect(list.className).not.toMatch(/auto-fit|auto-fill/);
      expect(screen.getAllByRole('link')).toHaveLength(count);
      for (const link of screen.getAllByRole('link')) expect(link).toHaveClass('aspect-square');
      cleanup();
    }
  });

  it('a mixed page has seven distinct kinds, all the same square, text beside photos', () => {
    const kinds = ['photo', 'carousel', 'video', 'text', 'file', 'processing', 'failed'] as const;
    render(<Harness tiles={kinds.map((kind, i) => kindTile(kind, i + 1))} />);
    const links = screen.getAllByRole('link');
    expect(links.map((a) => a.getAttribute('data-kind'))).toEqual([...kinds]);
    expect(new Set(links.map((a) => a.getAttribute('data-kind'))).size).toBe(7);
    for (const link of links) expect(link).toHaveClass('aspect-square');
  });

  it('passes the two labels down to the author-only tiles', () => {
    render(<Harness tiles={[kindTile('processing', 1), kindTile('failed', 2)]} />);
    expect(screen.getByText('label-processing')).toBeInTheDocument();
    expect(screen.getByText('label-failed')).toBeInTheDocument();
  });

  it('keeps the DOM order as the focus order: one tab stop per tile, no tabindex (A-UI-7)', () => {
    const tiles = [photoTile(5), photoTile(2), photoTile(9), photoTile(1)];
    render(<Harness tiles={tiles} />);
    const links = screen.getAllByRole('link');
    expect(links.map((a) => a.getAttribute('aria-label'))).toEqual(tiles.map((t) => t.name));
    for (const link of links) expect(link).not.toHaveAttribute('tabindex');
    // nothing but the anchors is focusable inside the list
    const focusable = screen
      .getByTestId('profile-post-grid')
      .querySelectorAll('a, button, input, select, textarea, [tabindex]');
    expect(focusable).toHaveLength(tiles.length);
  });

  it('never re-sorts or de-duplicates: a duplicated id draws both tiles, in place', () => {
    const tiles = [photoTile(2), photoTile(1), photoTile(2)];
    render(<Harness tiles={tiles} />);
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
      '/post/post-2',
      '/post/post-1',
      '/post/post-2',
    ]);
  });

  it('draws no framework link and no raw-HTML injection into the list', () => {
    render(<Harness tiles={[kindTile('text', 1)]} />);
    const list = screen.getByTestId('profile-post-grid');
    expect(list.querySelectorAll('a')).toHaveLength(1);
    expect(list.querySelector('[data-nextjs-link], [data-prefetch]')).toBeNull();
  });
});

describe('ProfilePostGrid pinned order (12.7: D-919, PIN-22)', () => {
  it('renders tiles given pinned-first in that DOM order, with the pin chip on exactly the pinned ones', () => {
    const tiles: ProfilePostTileView[] = [
      { ...photoTile(7), pinned: true },
      { ...kindTile('video', 3), pinned: true },
      { ...kindTile('text', 9), pinned: true },
      photoTile(8),
      photoTile(5),
    ];
    render(<Harness tiles={tiles} />);
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(5);
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('aria-label'))).toEqual(
      tiles.map((t) => t.name),
    );
    const pinnedFlags = items.map(
      (item) => within(item).queryAllByTestId('profile-post-tile-pin-chip').length,
    );
    expect(pinnedFlags).toEqual([1, 1, 1, 0, 0]);
    expect(screen.getAllByTestId('profile-post-tile-pin-chip')).toHaveLength(3);
    // The pinned video also carries its own right chip: one glyph per corner.
    expect(within(items[1] as HTMLElement).getAllByTestId('profile-post-tile-chip')).toHaveLength(
      1,
    );
  });

  it('never moves a pinned tile: a pinned tile after unpinned ones stays where it was given', () => {
    const tiles = [photoTile(1), { ...photoTile(2), pinned: true }, photoTile(3)];
    render(<Harness tiles={tiles} />);
    const items = screen.getAllByRole('listitem');
    expect(
      within(items[1] as HTMLElement).queryAllByTestId('profile-post-tile-pin-chip'),
    ).toHaveLength(1);
    expect(
      within(items[0] as HTMLElement).queryAllByTestId('profile-post-tile-pin-chip'),
    ).toHaveLength(0);
  });
});
