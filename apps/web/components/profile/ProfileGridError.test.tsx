// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProfileGridError } from './ProfileGridError';

/**
 * 12.6 (UI-D-901, UIC-09, UIC-10): the two inline failure lines of the grid. The strings are props (the
 * catalog is the caller's), so these tests pin the chrome, the control and what the retry may do.
 */

afterEach(cleanup);

describe('ProfileGridError', () => {
  it('first: the bordered line with the sentence and the reload LINK', () => {
    render(
      <ProfileGridError
        kind="first"
        message="Não foi possível carregar as publicações."
        retryLabel="Tentar novamente"
        retryHref="/perfil"
      />,
    );
    const block = screen.getByTestId('profile-grid-error');
    expect(block.className).toContain('border-y');
    expect(block.className).toContain('border-border');
    expect(block.className).toContain('items-center');
    expect(screen.getByText('Não foi possível carregar as publicações.').className).toContain(
      'text-danger',
    );
    const link = screen.getByRole('link', { name: 'Tentar novamente' });
    expect(link.getAttribute('href')).toBe('/perfil');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('more: no border, an outline sm button that calls onRetry once per tap', () => {
    const onRetry = vi.fn();
    render(
      <ProfileGridError
        kind="more"
        message="Não foi possível carregar mais publicações."
        retryLabel="Tentar novamente"
        onRetry={onRetry}
      />,
    );
    const block = screen.getByTestId('profile-grid-error');
    expect(block.className).not.toContain('border-y');
    expect(block.className).toContain('px-4');
    expect(block.className).toContain('py-4');
    expect(screen.queryByRole('link')).toBeNull();
    const button = screen.getByRole('button', { name: 'Tentar novamente' });
    expect(button.getAttribute('type')).toBe('button');
    expect(onRetry).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
