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
