'use client';

import { LoaderCircle, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * One 44px-minimum sheet row, shared by the post's menu and the comment's menu (11-20): one geometry,
 * one place. `destructive` tints the label with the danger token, never a hex. The label arrives as a
 * prop (the module ships no language, PWA-03) and is rendered as plain text.
 *
 * `attrs` carries the row's own `data-*` hooks (`data-comment-delete`, ...); it is spread onto the
 * element and never holds a label.
 *
 * `busy` (Phase 12.7, UI-D-913) is the button branch's writing state: `aria-busy` and `aria-disabled`
 * (never the `disabled` attribute, so focus stays on the row), the glyph swapped for a spinner, the
 * label kept word for word, and clicks swallowed. Absent or false the row is exactly what it was. The
 * link branch ignores it. The line height stays the relative one of `text-sm`, never a fixed pixel
 * value, so a 200% text size wraps the label instead of clipping it.
 */
export function MenuRow({
  icon: Icon,
  label,
  destructive,
  onClick,
  href,
  attrs,
  busy,
}: {
  icon: LucideIcon;
  label: string;
  destructive?: boolean;
  onClick?: () => void;
  href?: string;
  attrs?: Record<string, string | undefined>;
  busy?: boolean;
}): ReactNode {
  const shape = [
    'flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-bold',
    'transition-colors hover:bg-bg-hover active:bg-bg-tertiary',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-inset',
    destructive ? 'text-danger' : 'text-text',
  ].join(' ');

  // A plain `<a>` rather than `next/link`: a module package must not depend on the web framework
  // (MOD-02), and the host app is free to intercept the navigation.
  if (href !== undefined) {
    return (
      <a href={href} className={shape} {...attrs}>
        <Icon aria-hidden size={20} className="shrink-0" />
        {label}
      </a>
    );
  }
  return (
    <button
      type="button"
      onClick={busy ? undefined : onClick}
      aria-busy={busy ? 'true' : undefined}
      aria-disabled={busy ? 'true' : undefined}
      className={shape}
      {...attrs}
    >
      {busy ? (
        <LoaderCircle
          aria-hidden
          size={20}
          className="shrink-0 motion-safe:animate-spin"
          data-testid="menu-row-spinner"
        />
      ) : (
        <Icon aria-hidden size={20} className="shrink-0" />
      )}
      <span className="min-w-0 break-words">{label}</span>
    </button>
  );
}
