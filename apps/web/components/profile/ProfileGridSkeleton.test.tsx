// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ProfileGridSkeleton } from './ProfileGridSkeleton';

/**
 * 12.6 (UI-D-901, UIC-04): the grid's own skeleton. Nine square tiles in the grid's own
 * `grid-cols-3 gap-0.5`, busy and named for assistive technology; one decorative row for the paging
 * sentinel. It carries no number and no text: it is the same for every viewer.
 */

afterEach(cleanup);

describe('ProfileGridSkeleton', () => {
  it('K1 (UIC-04): nine square tiles, three rows, busy and named by the label', () => {
    const { container } = render(<ProfileGridSkeleton label="Carregando publicações" />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.getAttribute('aria-busy')).toBe('true');
    expect(root.getAttribute('aria-label')).toBe('Carregando publicações');
    expect(root.getAttribute('aria-hidden')).toBeNull();
    expect(root.className).toContain('grid-cols-3');
    expect(root.className).toContain('gap-0.5');
    expect(root.children).toHaveLength(9);
    for (const tile of Array.from(root.children)) {
      expect(tile.className).toContain('aspect-square');
      expect(tile.className).toContain('h-auto');
      expect(tile.className).toContain('w-full');
      expect(tile.className).toContain('rounded-none');
      expect(tile.className).not.toContain('h-24');
      expect(tile.className).not.toContain('rounded-xl');
      expect(tile.className).toContain('animate-shimmer');
    }
  });

  it('K2: rows draws that many rows of three; one row is the sentinel loading row', () => {
    const { container } = render(<ProfileGridSkeleton label="x" rows={1} decorative />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.children).toHaveLength(3);
    expect(root.getAttribute('aria-hidden')).toBe('true');
    expect(root.getAttribute('aria-busy')).toBeNull();
    expect(root.getAttribute('aria-label')).toBeNull();
  });

  it('K3: it prints nothing, so no zero and no fact about a post can show', () => {
    const { container } = render(<ProfileGridSkeleton label="Carregando publicações" />);
    expect(container.textContent).toBe('');
    expect(container.querySelector('img, a, button')).toBeNull();
  });
});
