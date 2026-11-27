// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FollowCounts } from '../ui/FollowCounts';

/**
 * 09-10 (UI-D-501, D-468): the counts row. Counts are public and lists are private, so on another
 * member's profile the cells are plain `div`s (no link, no cursor) and on the member's own profile
 * the same two cells are links. The number comes before the label in the DOM (a screen reader reads
 * "12 seguidores"), and the numeral is `tabular-nums`.
 */

afterEach(cleanup);

const FOLLOWERS = { value: '1.234', label: 'followers-label' };
const FOLLOWING = { value: '7', label: 'following-label' };

describe('FollowCounts', () => {
  it('C1: plain cells hold no link and no interactive element', () => {
    render(<FollowCounts followers={FOLLOWERS} following={FOLLOWING} />);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.getByText('1.234')).toBeInTheDocument();
    expect(screen.getByText('following-label')).toBeInTheDocument();
  });

  it('C2: the block is the two-column hairline grid of UI-D-501', () => {
    const { container } = render(<FollowCounts followers={FOLLOWERS} following={FOLLOWING} />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain('grid-cols-2');
    expect(root.className).toContain('border-y');
    expect(root.className).toContain('py-4');
    expect(root.children).toHaveLength(2);
    for (const cell of Array.from(root.children)) {
      expect(cell.className).toContain('flex-col');
      expect(cell.className).toContain('items-center');
      expect(cell.className).toContain('gap-1');
    }
  });

  it('C3: the number comes before the label and carries tabular-nums', () => {
    const { container } = render(<FollowCounts followers={FOLLOWERS} following={FOLLOWING} />);
    const cell = (container.firstElementChild as HTMLElement).children[0] as HTMLElement;
    const [number, label] = Array.from(cell.children) as HTMLElement[];
    expect(number?.textContent).toBe('1.234');
    expect(number?.className).toContain('tabular-nums');
    expect(number?.className).toContain('font-bold');
    expect(label?.textContent).toBe('followers-label');
    expect(label?.className).toContain('text-text-tertiary');
  });

  it('C4: with hrefs the cells are links named by the host aria strings, 44px tall', () => {
    render(
      <FollowCounts
        followers={{
          ...FOLLOWERS,
          href: '/perfil/seguidores',
          ariaLabel: '1.234 followers, see list',
        }}
        following={{ ...FOLLOWING, href: '/perfil/seguindo', ariaLabel: '7 following, see list' }}
      />,
    );
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(2);
    expect(links[0]?.getAttribute('href')).toBe('/perfil/seguidores');
    expect(links[0]?.getAttribute('aria-label')).toBe('1.234 followers, see list');
    expect(links[1]?.getAttribute('href')).toBe('/perfil/seguindo');
    for (const link of links) {
      expect(link.className).toContain('min-h-11');
      expect(link.className).toContain('active:opacity-70');
    }
  });

  it('C5: a plain cell never carries the link affordances', () => {
    const { container } = render(<FollowCounts followers={FOLLOWERS} following={FOLLOWING} />);
    const html = container.innerHTML;
    expect(html).not.toContain('active:opacity-70');
    expect(html).not.toContain('cursor-pointer');
  });
});

/**
 * 12.6 (D-910, UI-D-907, A-UI-11): the optional "Publicações" cell. It is FIRST, a plain `div` in both
 * modes, and the Seguidores and Seguindo cells are byte-identical with and without it. Absent, the row
 * is today's two cells (an API older than the web); alone it is the admin's one-cell row.
 */
const POSTS = { value: '12', label: 'posts-label' };

describe('FollowCounts - the posts cell (12.6)', () => {
  it('P1 (tracer): three cells in a grid-cols-3 row, posts FIRST in DOM order', () => {
    const { container } = render(
      <FollowCounts posts={POSTS} followers={FOLLOWERS} following={FOLLOWING} />,
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain('grid-cols-3');
    expect(root.className).toContain('border-y');
    expect(root.className).toContain('border-border');
    expect(root.className).toContain('py-4');
    expect(root.children).toHaveLength(3);
    const labels = Array.from(root.children).map((cell) => cell.children[1]?.textContent);
    expect(labels).toEqual(['posts-label', 'followers-label', 'following-label']);
    const first = root.children[0] as HTMLElement;
    expect(first.children[0]?.textContent).toBe('12');
    expect(first.children[0]?.className).toContain('tabular-nums');
  });

  it('P2: the posts cell is never a link, even when the other two are (own mode)', () => {
    render(
      <FollowCounts
        posts={{ ...POSTS, href: '/nope', ariaLabel: 'x' }}
        followers={{ ...FOLLOWERS, href: '/perfil/seguidores', ariaLabel: 'f' }}
        following={{ ...FOLLOWING, href: '/perfil/seguindo', ariaLabel: 'g' }}
      />,
    );
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(2);
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/perfil/seguidores',
      '/perfil/seguindo',
    ]);
    expect(screen.getByText('posts-label').closest('a')).toBeNull();
  });

  it("P3: absent posts is today's two-cell row (an API older than the web)", () => {
    const { container } = render(<FollowCounts followers={FOLLOWERS} following={FOLLOWING} />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain('grid-cols-2');
    expect(root.className).not.toContain('grid-cols-3');
    expect(root.children).toHaveLength(2);
  });

  it('P4: posts alone is the one-cell row of the admin', () => {
    const { container } = render(<FollowCounts posts={POSTS} />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain('grid-cols-1');
    expect(root.className).toContain('border-y');
    expect(root.children).toHaveLength(1);
  });

  it('P5 (EP-057): the Seguidores and Seguindo cells are byte-identical with and without posts', () => {
    const without = render(<FollowCounts followers={FOLLOWERS} following={FOLLOWING} />);
    const root1 = without.container.firstElementChild as HTMLElement;
    const html1 = [root1.children[0]?.outerHTML, root1.children[1]?.outerHTML];
    cleanup();
    const withPosts = render(
      <FollowCounts posts={POSTS} followers={FOLLOWERS} following={FOLLOWING} />,
    );
    const root2 = withPosts.container.firstElementChild as HTMLElement;
    expect([root2.children[1]?.outerHTML, root2.children[2]?.outerHTML]).toEqual(html1);
  });
});

/**
 * 12.6 (D-902, UI-D-907, T-12.6-45): behind the lock the cell draws a lock glyph in the number's line
 * box and the host's accessible name, and NO digit, no dash and no zero, with the three-cell layout kept.
 */
describe('FollowCounts - the locked posts cell (12.6)', () => {
  const LOCKED = {
    value: '99',
    label: 'PostsLabel',
    ariaLabel: 'LockedName',
    locked: true,
  };

  it('X1: the locked cell shows the glyph and the name and no digit, even if the host passed a value', () => {
    const { container } = render(
      <FollowCounts posts={LOCKED} followers={FOLLOWERS} following={FOLLOWING} />,
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain('grid-cols-3');
    expect(root.children).toHaveLength(3);
    const cell = root.children[0] as HTMLElement;
    expect(cell.getAttribute('role')).toBe('group');
    expect(cell.getAttribute('aria-label')).toBe('LockedName');
    expect(cell.textContent).toBe('PostsLabel');
    expect(/\d/.test(cell.textContent ?? '')).toBe(false);
    expect(cell.textContent).not.toContain('99');
    expect(cell.textContent).not.toMatch(/[-–—]/);
    const glyph = cell.querySelector('svg');
    expect(glyph?.getAttribute('aria-hidden')).toBe('true');
    expect(glyph?.getAttribute('class')).toContain('text-text-tertiary');
    expect(glyph?.getAttribute('width')).toBe('16');
    expect(glyph?.parentElement?.className).toContain('h-6');
  });

  it('X2: the locked cell is never interactive', () => {
    render(<FollowCounts posts={{ ...LOCKED, href: '/x' }} followers={FOLLOWERS} />);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('X3: the follower and following cells are byte-identical next to a locked cell', () => {
    const without = render(<FollowCounts followers={FOLLOWERS} following={FOLLOWING} />);
    const root1 = without.container.firstElementChild as HTMLElement;
    const html1 = [root1.children[0]?.outerHTML, root1.children[1]?.outerHTML];
    cleanup();
    const locked = render(
      <FollowCounts posts={LOCKED} followers={FOLLOWERS} following={FOLLOWING} />,
    );
    const root2 = locked.container.firstElementChild as HTMLElement;
    expect([root2.children[1]?.outerHTML, root2.children[2]?.outerHTML]).toEqual(html1);
  });
});
