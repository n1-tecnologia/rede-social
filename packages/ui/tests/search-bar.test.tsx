import { fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { SearchBar } from '../src/index';

/**
 * 12.8-09 (SRCH-27, D-936, UI-D-925): `SearchBar` gains OPTIONAL search attributes, an input ref and a
 * focus return after the clear. An absent prop must leave the attribute off, so the `/membros`
 * directory (which passes none of them) renders exactly as before.
 */

const BASE = { clearLabel: 'Limpar busca', ariaLabel: 'Buscar publicações' };

function field(): HTMLInputElement {
  return screen.getByRole('searchbox', { name: 'Buscar publicações' }) as HTMLInputElement;
}

describe('SearchBar', () => {
  it('renders only the previous attribute set when none of the new props is given', () => {
    render(<SearchBar {...BASE} value="abc" onChange={() => {}} placeholder="Buscar" />);
    const input = field();
    expect(input.getAttributeNames().sort()).toEqual(
      ['aria-label', 'autocomplete', 'class', 'placeholder', 'type', 'value'].sort(),
    );
    expect(input).toHaveAttribute('type', 'search');
    expect(input).toHaveAttribute('autocomplete', 'off');
    expect(input).toHaveAttribute('placeholder', 'Buscar');
    expect(input.value).toBe('abc');
    for (const name of [
      'enterkeyhint',
      'maxlength',
      'aria-describedby',
      'autocapitalize',
      'autocorrect',
      'spellcheck',
    ]) {
      expect(input).not.toHaveAttribute(name);
    }
  });

  it('forwards every new attribute to the input', () => {
    render(
      <SearchBar
        {...BASE}
        value=""
        onChange={() => {}}
        enterKeyHint="search"
        maxLength={80}
        ariaDescribedBy="hint-id"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
      />,
    );
    const input = field();
    expect(input).toHaveAttribute('enterkeyhint', 'search');
    expect(input).toHaveAttribute('maxlength', '80');
    expect(input).toHaveAttribute('aria-describedby', 'hint-id');
    expect(input).toHaveAttribute('autocapitalize', 'off');
    expect(input).toHaveAttribute('autocorrect', 'off');
    expect(input).toHaveAttribute('spellcheck', 'false');
    expect(input).toHaveAttribute('type', 'search');
    expect(input).toHaveAttribute('autocomplete', 'off');
  });

  it('focuses the field on mount with autoFocus and not without it', () => {
    const { unmount } = render(<SearchBar {...BASE} value="" onChange={() => {}} autoFocus />);
    expect(document.activeElement).toBe(field());
    unmount();
    render(<SearchBar {...BASE} value="" onChange={() => {}} />);
    expect(document.activeElement).not.toBe(field());
  });

  it('renders the clear control only with a value', () => {
    const { rerender } = render(<SearchBar {...BASE} value="" onChange={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Limpar busca' })).toBeNull();
    rerender(<SearchBar {...BASE} value="x" onChange={() => {}} />);
    expect(screen.getByRole('button', { name: 'Limpar busca' })).toBeInTheDocument();
  });

  it('clears through onChange("") and hands focus back to the field', () => {
    const onChange = vi.fn();
    const { rerender } = render(<SearchBar {...BASE} value="olá" onChange={onChange} />);
    const clear = screen.getByRole('button', { name: 'Limpar busca' });
    clear.focus();
    expect(document.activeElement).toBe(clear);

    fireEvent.click(clear);
    expect(onChange).toHaveBeenCalledWith('');
    expect(document.activeElement).toBe(field());

    // The caller empties the value: the button unmounts and the field keeps the focus.
    rerender(<SearchBar {...BASE} value="" onChange={onChange} />);
    expect(screen.queryByRole('button', { name: 'Limpar busca' })).toBeNull();
    expect(document.activeElement).toBe(field());
  });

  it('hands the input element to an object ref and to a callback ref', () => {
    const objectRef = createRef<HTMLInputElement>();
    const { unmount } = render(
      <SearchBar {...BASE} value="" onChange={() => {}} inputRef={objectRef} />,
    );
    expect(objectRef.current).toBe(field());
    unmount();

    const callbackRef = vi.fn();
    render(<SearchBar {...BASE} value="" onChange={() => {}} inputRef={callbackRef} />);
    expect(callbackRef).toHaveBeenCalledWith(field());
  });

  it('keeps the pill geometry classes untouched', () => {
    render(<SearchBar {...BASE} value="" onChange={() => {}} />);
    const cls = field().className;
    expect(cls).toContain('h-11 w-full rounded-full');
    expect(cls).toContain('text-base');
  });
});
