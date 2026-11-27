// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ProfileGridEmpty } from './ProfileGridEmpty';

/**
 * 12.6 (UI-D-908, UIC-01, UIC-45): the grid's empty state is the shipped plain `EmptyState` with the
 * Camera icon, a title, a body that wraps inside 260px and, for the owner only, one outline link.
 */

afterEach(cleanup);

describe('ProfileGridEmpty', () => {
  it('draws the Camera glyph at 28, the title as a heading and the body, with no action', () => {
    const { container } = render(
      <ProfileGridEmpty title="Nenhuma publicação ainda" body="Quando Ana publicar." />,
    );
    expect(screen.getByRole('heading', { name: 'Nenhuma publicação ainda' })).toBeTruthy();
    expect(screen.getByText('Quando Ana publicar.')).toBeTruthy();
    const icon = container.querySelector('svg');
    expect(icon?.getAttribute('width')).toBe('28');
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('draws the owner action as an outline link to its href', () => {
    render(
      <ProfileGridEmpty
        title="Você ainda não publicou"
        body="As publicações que você fizer em Explorar aparecem aqui."
        action={{ href: '/inicio?aba=explorar', label: 'Ir para Explorar' }}
      />,
    );
    const link = screen.getByRole('link', { name: 'Ir para Explorar' });
    expect(link.getAttribute('href')).toBe('/inicio?aba=explorar');
    expect(link.className).toContain('border');
  });

  it('UIC-45: a long body wraps inside the 260px column', () => {
    const body = `Quando ${'Maria '.repeat(40).trim()} publicar, as publicações aparecem aqui.`;
    render(<ProfileGridEmpty title="Nenhuma publicação ainda" body={body} />);
    const paragraph = screen.getByText(body);
    expect(paragraph.className).toContain('max-w-[260px]');
  });
});
