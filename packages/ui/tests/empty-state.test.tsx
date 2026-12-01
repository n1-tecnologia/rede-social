import { render, screen } from '@testing-library/react';
import { Sparkles } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { EmptyState } from '../src/index';

/**
 * 12.8-09 (SRCH-26, UI-D-932): the `h3` of `EmptyState` gains `break-words max-w-full` so a title that
 * names an 80-character unbroken term wraps at 320 px. `break-words` alone does not (the `h3` is an
 * item of a flex column with `items-center`, whose min-content width ignores `overflow-wrap`), so BOTH
 * classes are pinned. A unit environment lays nothing out; the rendered width is the phone e2e's.
 */

describe('EmptyState title wrapping', () => {
  it('carries both break-words and max-w-full on the title', () => {
    render(<EmptyState icon={Sparkles} title="Nada encontrado" />);
    const title = screen.getByRole('heading', { level: 3, name: 'Nada encontrado' });
    expect(title.className).toContain('break-words');
    expect(title.className).toContain('max-w-full');
    expect(title.className).toContain('break-words max-w-full');
    // The shipped classes stay.
    expect(title.className).toContain('text-base font-bold leading-tight text-text');
  });

  it('renders an 80-character unbroken title as text inside the title element', () => {
    const term = 'a'.repeat(80);
    render(<EmptyState icon={Sparkles} title={`Nada encontrado para “${term}”`} />);
    const title = screen.getByRole('heading', { level: 3 });
    expect(title.textContent).toBe(`Nada encontrado para “${term}”`);
  });

  it('renders an HTML-looking title as characters and creates no element from it', () => {
    const { container } = render(
      <EmptyState icon={Sparkles} title="<img src=x onerror=alert(1)>" />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe(
      '<img src=x onerror=alert(1)>',
    );
  });

  it('keeps the plain and card wrappers', () => {
    const { rerender } = render(
      <EmptyState icon={Sparkles} title="T" className="extra" data-testid="root" />,
    );
    let root = screen.getByTestId('root');
    expect(root.className).toContain('flex flex-1 flex-col');
    expect(root.className).toContain('extra');
    expect(root.className).not.toContain('bg-card');

    rerender(<EmptyState icon={Sparkles} title="T" variant="card" data-testid="root" />);
    root = screen.getByTestId('root');
    expect(root.className).toContain('bg-card');
    expect(root.className).toContain('rounded-xl');
  });

  it('still renders the body and the action slot', () => {
    render(
      <EmptyState
        icon={Sparkles}
        title="T"
        body="Corpo do aviso."
        action={<button type="button">Tentar novamente</button>}
      />,
    );
    expect(screen.getByText('Corpo do aviso.').className).toContain('max-w-[260px]');
    expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeInTheDocument();
  });
});
