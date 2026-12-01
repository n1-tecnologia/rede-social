import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LINK_CLASS, LINK_URL_PATTERN, linkify, trimMatchedUrl } from '../src/index';

/**
 * The ONE auto-linker (T-04-43, T-07-60), re-homed from the feed in 07-09. These cases pin the rules
 * every caller relies on: only http/https becomes a link, links open in a new tab with the full
 * relationship set, markup stays text, and the ink is a parameter.
 */

function renderText(text: string, linkClassName?: string) {
  return render(<p>{linkify(text, linkClassName ? { linkClassName } : {})}</p>).container;
}

describe('linkify (@rede-social/ui)', () => {
  it('turns an http(s) URL into an anchor with the new-tab target and the rel set', () => {
    const container = renderText('veja https://exemplo.com/a?b=1 agora');
    const anchors = container.querySelectorAll('a');
    expect(anchors).toHaveLength(1);
    const anchor = anchors[0] as HTMLAnchorElement;
    expect(anchor.getAttribute('href')).toBe('https://exemplo.com/a?b=1');
    expect(anchor.getAttribute('target')).toBe('_blank');
    expect(anchor.getAttribute('rel')).toBe('noopener noreferrer nofollow');
    expect(anchor.className).toBe(DEFAULT_LINK_CLASS);
    expect(container.textContent).toBe('veja https://exemplo.com/a?b=1 agora');
  });

  it('leaves a javascript: or data: URL as plain text', () => {
    const container = renderText('clique javascript:alert(1) ou data:text/html,oi');
    expect(container.querySelector('a')).toBeNull();
    expect(container.textContent).toBe('clique javascript:alert(1) ou data:text/html,oi');
  });

  it('renders markup as the literal characters typed, never as HTML', () => {
    const container = renderText('<b>x</b> <script>alert(1)</script>');
    expect(container.querySelector('b')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toBe('<b>x</b> <script>alert(1)</script>');
  });

  it('applies the linkClassName option (side-aware ink in chat)', () => {
    const container = renderText('https://exemplo.com', 'underline text-on-brand');
    expect(container.querySelector('a')?.className).toBe('underline text-on-brand');
  });

  it('pushes trailing sentence punctuation back into the text', () => {
    const container = renderText('veja https://exemplo.com.');
    expect(container.querySelector('a')?.getAttribute('href')).toBe('https://exemplo.com');
    expect(container.textContent).toBe('veja https://exemplo.com.');
    expect(trimMatchedUrl('https://exemplo.com).')).toBe('https://exemplo.com');
  });

  it('exposes one global matcher (the feed re-exports this same object)', () => {
    expect(LINK_URL_PATTERN.flags).toContain('g');
    expect('https://a.b http://c.d ftp://e.f'.match(LINK_URL_PATTERN)).toEqual([
      'https://a.b',
      'http://c.d',
    ]);
  });
});

/**
 * 12.8-08 (SRCH-30, T-12.8-20): the optional `renderText` hook. With it absent the output is the
 * shipped one for every caller (the chat bubble, the comments, the reels, the caption); with it
 * present the link stays ONE anchor and only what sits inside changes.
 */
describe('linkify renderText hook', () => {
  const CASES = [
    '',
    'só texto simples',
    'https://exemplo.com',
    'veja https://exemplo.com/a?b=1 agora',
    'https://a.test e https://b.test.',
    '<b>x</b> javascript:alert(1)',
  ];

  it.each(CASES)('with no hook the nodes are the shipped ones: %j', (text) => {
    const bare = render(<p>{linkify(text)}</p>).container.innerHTML;
    const explicit = render(<p>{linkify(text, {})}</p>).container.innerHTML;
    const undef = render(<p>{linkify(text, { renderText: undefined })}</p>).container.innerHTML;
    expect(explicit).toBe(bare);
    expect(undef).toBe(bare);
    // the shipped array shape: plain strings and keyed anchors, nothing else
    for (const node of linkify(text)) {
      expect(typeof node === 'string' || (typeof node === 'object' && node !== null)).toBe(true);
    }
  });

  it('an identity hook leaves the markup unchanged', () => {
    for (const text of CASES) {
      const bare = render(<p>{linkify(text)}</p>).container.innerHTML;
      const hooked = render(<p>{linkify(text, { renderText: (t) => t })}</p>).container.innerHTML;
      expect(hooked).toBe(bare);
    }
  });

  it('keeps the link one anchor with its class and attributes, and hands out the offsets', () => {
    const calls: Array<[string, number, boolean]> = [];
    const text = 'veja https://exemplo.com/x agora';
    const container = render(
      <p>
        {linkify(text, {
          renderText: (piece, offset, inLink) => {
            calls.push([piece, offset, inLink]);
            return <em>{piece}</em>;
          },
        })}
      </p>,
    ).container;
    expect(calls).toEqual([
      ['veja ', 0, false],
      ['https://exemplo.com/x', 5, true],
      [' agora', 26, false],
    ]);
    const anchors = container.querySelectorAll('a');
    expect(anchors).toHaveLength(1);
    const anchor = anchors[0] as HTMLAnchorElement;
    expect(anchor.getAttribute('href')).toBe('https://exemplo.com/x');
    expect(anchor.getAttribute('target')).toBe('_blank');
    expect(anchor.getAttribute('rel')).toBe('noopener noreferrer nofollow');
    expect(anchor.className).toBe(DEFAULT_LINK_CLASS);
    expect(anchor.className).toContain('text-brand');
    expect(anchor.className).not.toMatch(/(^|\s)underline(\s|$)/);
    expect(anchor.querySelector('em')?.textContent).toBe('https://exemplo.com/x');
    expect(container.textContent).toBe(text);
  });

  it('applies the hook to a side-aware link class without touching the class', () => {
    const container = render(
      <p>
        {linkify('https://exemplo.com', {
          linkClassName: 'underline text-on-brand',
          renderText: (piece) => piece.toUpperCase(),
        })}
      </p>,
    ).container;
    expect(container.querySelector('a')?.className).toBe('underline text-on-brand');
    expect(container.querySelector('a')?.getAttribute('href')).toBe('https://exemplo.com');
  });
});
