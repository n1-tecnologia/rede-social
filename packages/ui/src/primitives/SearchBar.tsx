'use client';

import { Search, X } from 'lucide-react';
import { type ChangeEvent, type Ref, useRef } from 'react';
import { cn } from '../cn';
import { IconButton } from './IconButton';

export interface SearchBarProps {
  /** Controlled value — the CALLER owns the debounce (`useDebounce`), so timing is per call site. */
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Accessible name of the 44x44 clear control — required, it is icon-only. */
  clearLabel: string;
  /** Accessible name of the field itself — required, the pill carries no visible label. */
  ariaLabel: string;
  /** Explicit id when a caller needs to address the field (tests, `htmlFor`). */
  id?: string;
  className?: string;
  /** Focus the field on mount (the search page opens on an empty field). Absent: the attribute is left off. */
  autoFocus?: boolean;
  /** The soft keyboard's action key (`search` on the search page). */
  enterKeyHint?: 'enter' | 'done' | 'go' | 'next' | 'previous' | 'search' | 'send';
  /** Hard cap on the typed length. */
  maxLength?: number;
  /** Id of the element that describes the field (a hint line), forwarded as `aria-describedby`. */
  ariaDescribedBy?: string;
  autoCapitalize?: 'off' | 'none' | 'on' | 'sentences' | 'words' | 'characters';
  autoCorrect?: 'on' | 'off';
  spellCheck?: boolean;
  /** Receives the `<input>` element (a callback ref or an object ref). */
  inputRef?: Ref<HTMLInputElement>;
}

/**
 * The search pill, ported from `reference/frontend-design/components/explore/SearchBar.tsx` with
 * UI-D-04's two deliberate departures from the prototype: the field is 16px (the UI-SPEC writes it
 * `text-16`; this repo's realisation of that size is `text-base`, exactly as `Input` and `Textarea`
 * already ship it) and `h-11` (44px) rather than the prototype's 14px / `py-2.5`. A 14px input zooms
 * the viewport on iOS Safari on focus, and 44px is the minimum touch target — on a mobile-first PWA
 * the prototype's geometry is a bug, not a style.
 *
 * Fully controlled and debounce-free: `/membros` debounces 300 ms into `?q=`, and Phase 8's member
 * management reuses the component with its own timing.
 *
 * The clear control renders ONLY when the value is non-empty, as a real 44x44 `IconButton` in the tab
 * order (UI-SPEC §Motion & Accessibility), never a bare glyph.
 */
export function SearchBar({
  value,
  onChange,
  placeholder,
  clearLabel,
  ariaLabel,
  id,
  className,
  autoFocus,
  enterKeyHint,
  maxLength,
  ariaDescribedBy,
  autoCapitalize,
  autoCorrect,
  spellCheck,
  inputRef,
}: SearchBarProps) {
  const localRef = useRef<HTMLInputElement | null>(null);

  // One ref callback feeds both the internal ref (focus return after a clear) and the caller's ref.
  const setRef = (node: HTMLInputElement | null) => {
    localRef.current = node;
    if (typeof inputRef === 'function') inputRef(node);
    else if (inputRef) (inputRef as { current: HTMLInputElement | null }).current = node;
  };

  return (
    <div className={cn('relative', className)}>
      <Search
        aria-hidden
        size={18}
        className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-text-tertiary"
      />

      <input
        ref={setRef}
        id={id}
        type="search"
        aria-label={ariaLabel}
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        // biome-ignore lint/a11y/noAutofocus: opt-in prop; the search page opens on an empty field (UI-D-925).
        autoFocus={autoFocus}
        enterKeyHint={enterKeyHint}
        maxLength={maxLength}
        aria-describedby={ariaDescribedBy}
        autoCapitalize={autoCapitalize}
        autoCorrect={autoCorrect}
        spellCheck={spellCheck}
        onChange={(event: ChangeEvent<HTMLInputElement>) => onChange(event.target.value)}
        className={cn(
          'h-11 w-full rounded-full border border-transparent bg-bg-input pr-12 pl-10 text-base text-text transition-colors placeholder:text-text-tertiary',
          'focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand/20',
          '[&::-webkit-search-cancel-button]:appearance-none',
        )}
      />

      {value.length > 0 ? (
        <IconButton
          icon={X}
          label={clearLabel}
          size={16}
          onClick={() => {
            onChange('');
            // The button unmounts with the value, so focus would fall to the page: hand it back to the field.
            localRef.current?.focus();
          }}
          className="absolute top-1/2 right-1 -translate-y-1/2 text-text-secondary"
        />
      ) : null}
    </div>
  );
}
