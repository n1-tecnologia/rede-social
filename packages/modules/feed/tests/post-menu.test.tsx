// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PostMenu, type PostMenuLabels, type PostMenuTarget } from '../ui/PostMenu';

/**
 * 09-09 (D-475, SOCIAL-07, UI-D-495, UI-D-497): the post's "..." menu gains the moderator's removal
 * row and the member wording of the author's delete. Both are chosen by DATA on the target
 * (`removal`, `memberPost`), never by a role, and every string is a fixed catalog label the host
 * passes in (the module ships no language; none of them interpolates member content, T-04-58).
 *
 * Sentinel ASCII strings throughout. `motion/react` is replaced by plain elements, the
 * `comments-removal` rationale (happy-dom's `Animation.cancel()` rejects when a dialog unmounts).
 */

vi.mock('motion/react', async () => {
  const { createElement, forwardRef } = await import('react');
  const MOTION_ONLY = new Set([
    'initial',
    'animate',
    'exit',
    'transition',
    'variants',
    'drag',
    'dragConstraints',
    'dragElastic',
    'onDragEnd',
    'whileTap',
    'whileHover',
    'whileFocus',
    'layout',
    'layoutId',
  ]);
  const proxy = new Proxy(
    {},
    {
      get: (_target, tag: string) =>
        forwardRef((props: Record<string, unknown>, ref: unknown) => {
          const plain: Record<string, unknown> = {};
          for (const [key, value] of Object.entries(props)) {
            if (!MOTION_ONLY.has(key)) plain[key] = value;
          }
          return createElement(tag, { ...plain, ref });
        }),
    },
  );
  return {
    motion: proxy,
    AnimatePresence: ({ children }: { children?: unknown }) => children,
    useReducedMotion: () => true,
  };
});

afterEach(cleanup);

const LABELS: PostMenuLabels = {
  edit: 'edit-label',
  copyLink: 'copy-link-label',
  delete: 'delete-label',
  deleteTitle: 'delete-title',
  deleteBody: 'delete-body',
  deleteBodyMember: 'delete-body-member',
  deleteConfirm: 'delete-confirm',
  deleteCancel: 'delete-cancel',
  remove: 'remove-label',
  removeTitle: 'remove-title',
  removeBody: 'remove-body',
  removeConfirm: 'remove-confirm',
  removeCancel: 'remove-cancel',
};

const POST = '0b9a3c2e-5d1f-4e7a-9c3b-2f6d8e1a4b70';

function target(overrides: Partial<PostMenuTarget> = {}): PostMenuTarget {
  return {
    postId: POST,
    shareUrl: 'https://lab.example/post/x',
    canManage: false,
    editHref: null,
    ...overrides,
  };
}

function renderMenu(menuTarget: PostMenuTarget, onDelete = vi.fn().mockResolvedValue(undefined)) {
  render(
    <PostMenu
      open
      target={menuTarget}
      onClose={vi.fn()}
      onSharePost={vi.fn()}
      onDelete={onDelete}
      labels={LABELS}
    />,
  );
  return onDelete;
}

describe('PostMenu - the moderator removal row (UI-D-497)', () => {
  const moderation = { removal: 'moderation' as const, memberPost: true };

  it('P1: a moderation target holds Copiar link and the danger Remover row, and no edit row', () => {
    renderMenu(target(moderation));

    expect(screen.getByText(LABELS.copyLink)).toBeInTheDocument();
    const remove = screen.getByRole('button', { name: LABELS.remove });
    expect(remove).toHaveClass('text-danger');
    expect(screen.queryByText(LABELS.edit)).toBeNull();
    // The author's own delete row is not the moderator's row.
    expect(screen.queryByRole('button', { name: LABELS.delete })).toBeNull();
  });

  it('P2: confirming the removal calls onDelete with the post id and the removal variant', async () => {
    const onDelete = renderMenu(target(moderation));

    fireEvent.click(screen.getByRole('button', { name: LABELS.remove }));
    expect(screen.getByText(LABELS.removeTitle)).toBeInTheDocument();
    expect(screen.getByText(LABELS.removeBody)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: LABELS.removeCancel })).toBeInTheDocument();
    expect(screen.queryByText(LABELS.deleteTitle)).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: LABELS.removeConfirm }));
    });
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith(POST, 'removal');
  });

  it('P3: a viewer with neither canManage nor removal gets Copiar link alone', () => {
    renderMenu(target());
    expect(screen.getByText(LABELS.copyLink)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: LABELS.remove })).toBeNull();
    expect(screen.queryByRole('button', { name: LABELS.delete })).toBeNull();
  });
});

describe('PostMenu - the author delete wording (UI-D-495)', () => {
  const own = { canManage: true, editHref: '/post/x/editar' };

  it('P4: the author of a MEMBER post sees the member body, with the author title and buttons', async () => {
    const onDelete = renderMenu(target({ ...own, memberPost: true }));

    fireEvent.click(screen.getByRole('button', { name: LABELS.delete }));
    expect(screen.getByText(LABELS.deleteTitle)).toBeInTheDocument();
    expect(screen.getByText(LABELS.deleteBodyMember)).toBeInTheDocument();
    expect(screen.queryByText(LABELS.deleteBody)).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: LABELS.deleteConfirm }));
    });
    // The author's delete carries no variant: the host toasts "excluída", not "removida".
    expect(onDelete).toHaveBeenCalledWith(POST, undefined);
  });

  it('P5: an administrator post keeps 04 wording and row set', () => {
    renderMenu(target(own));

    expect(screen.getByText(LABELS.edit)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: LABELS.delete }));
    expect(screen.getByText(LABELS.deleteBody)).toBeInTheDocument();
    expect(screen.queryByText(LABELS.deleteBodyMember)).toBeNull();
  });

  it('P6: the member author keeps the edit row', () => {
    renderMenu(target({ ...own, memberPost: true }));
    expect(screen.getByText(LABELS.edit)).toBeInTheDocument();
  });
});

describe('PostMenu - the report and block rows (11-20, D-733, UI-D-632)', () => {
  const safetyLabels: PostMenuLabels = {
    ...LABELS,
    report: 'report-post-label',
    block: 'block-{nome}-label',
  };
  const member = {
    canReport: true,
    canBlock: true,
    authorName: 'Carla Nunes',
    authorMembershipId: 'a1b2c3d4-0000-4000-8000-000000000001',
  };

  function renderSafety(
    menuTarget: PostMenuTarget,
    { withBlock = true, labels = safetyLabels } = {},
  ) {
    const onClose = vi.fn();
    const onReport = vi.fn();
    const onBlock = vi.fn();
    render(
      <PostMenu
        open
        target={menuTarget}
        onClose={onClose}
        onSharePost={vi.fn()}
        onDelete={vi.fn().mockResolvedValue(undefined)}
        labels={labels}
        onReport={onReport}
        onBlock={withBlock ? onBlock : undefined}
      />,
    );
    return { onClose, onReport, onBlock };
  }

  it('S1: another member post holds Denunciar and "Bloquear {nome}" with the name filled in', () => {
    renderSafety(target(member));
    expect(screen.getByRole('button', { name: 'report-post-label' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'block-Carla Nunes-label' })).toBeInTheDocument();
  });

  it('S2: the delete row stays last, under both safety rows', () => {
    renderSafety(target({ ...member, canManage: true, editHref: '/post/x/editar' }));
    const names = screen.getAllByRole('button').map((node) => node.textContent);
    expect(names.indexOf('report-post-label')).toBeLessThan(names.indexOf(LABELS.delete));
    expect(names.indexOf('block-Carla Nunes-label')).toBeLessThan(names.indexOf(LABELS.delete));
  });

  it('S3: a tap closes the menu FIRST and hands the target to the host', () => {
    const { onClose, onReport, onBlock } = renderSafety(target(member));
    fireEvent.click(screen.getByRole('button', { name: 'report-post-label' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onReport).toHaveBeenCalledWith(expect.objectContaining({ postId: POST }));
    fireEvent.click(screen.getByRole('button', { name: 'block-Carla Nunes-label' }));
    expect(onBlock).toHaveBeenCalledWith(
      expect.objectContaining({ authorMembershipId: member.authorMembershipId }),
    );
  });

  it('S4: the riders are data: no rider, no row (own post, staff viewer, staff author)', () => {
    renderSafety(target({ canManage: true, editHref: '/post/x/editar' }));
    expect(screen.queryByText('report-post-label')).toBeNull();
    expect(screen.queryByText(/^block-/)).toBeNull();
  });

  it('S5: a staff viewer is offered Denunciar and never Bloquear (A-11-ROLE)', () => {
    renderSafety(target({ ...member, canBlock: false }));
    expect(screen.getByText('report-post-label')).toBeInTheDocument();
    expect(screen.queryByText(/^block-/)).toBeNull();
  });

  it('S6: a host without the callback or the label draws no dead row, and a nameless author gets no Bloquear', () => {
    renderSafety(target(member), { withBlock: false });
    expect(screen.queryByText(/^block-/)).toBeNull();
    cleanup();
    renderSafety(target(member), { labels: LABELS });
    expect(screen.queryByText('report-post-label')).toBeNull();
    cleanup();
    renderSafety(target({ ...member, authorName: '' }));
    expect(screen.queryByText(/^block-/)).toBeNull();
  });

  it('S7: the full name stays complete as the accessible name, wrapped rather than clipped', () => {
    const long = 'N'.repeat(80);
    renderSafety(target({ ...member, authorName: long }));
    const row = screen.getByRole('button', { name: `block-${long}-label` });
    expect(row.querySelector('span')).toHaveClass('break-words');
  });
});

describe('PostMenu - the pin row (12.7, D-911, D-912, UI-D-912, UI-D-913)', () => {
  const pinLabels: PostMenuLabels = { ...LABELS, pin: 'pin-label', unpin: 'unpin-label' };
  const own = { canManage: true, editHref: '/post/x/editar', canPin: true as const };

  function renderPin(
    menuTarget: PostMenuTarget,
    onTogglePin: (postId: string, pin: boolean) => Promise<void> = vi
      .fn()
      .mockResolvedValue(undefined),
  ) {
    const onClose = vi.fn();
    const view = render(
      <PostMenu
        open
        target={menuTarget}
        onClose={onClose}
        onSharePost={vi.fn()}
        onDelete={vi.fn().mockResolvedValue(undefined)}
        labels={pinLabels}
        onTogglePin={onTogglePin}
      />,
    );
    return { onClose, onTogglePin, view };
  }

  /** A promise the test settles by hand, so the row can be read while the write is in flight. */
  function deferred() {
    let resolve: () => void = () => {};
    let reject: (reason?: unknown) => void = () => {};
    const promise = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  it('R1: an unpinned own post draws the Pin row with the pin label, after Editar and before Copiar link', () => {
    renderPin(target(own));
    const row = screen.getByRole('button', { name: 'pin-label' });
    expect(row).toBeInTheDocument();
    expect(screen.queryByText('unpin-label')).toBeNull();
    // Not a destructive row, and it carries no confirmation of its own.
    expect(row).not.toHaveClass('text-danger');
    const order = Array.from(document.querySelectorAll('a, button')).map(
      (node) => node.textContent,
    );
    expect(order.indexOf(LABELS.edit)).toBeLessThan(order.indexOf('pin-label'));
    expect(order.indexOf('pin-label')).toBeLessThan(order.indexOf(LABELS.copyLink));
    expect(order.indexOf(LABELS.copyLink)).toBeLessThan(order.indexOf(LABELS.delete));
  });

  it('R2: a pinned post draws the PinOff row with the unpin label', () => {
    renderPin(target({ ...own, pinned: true }));
    expect(screen.getByRole('button', { name: 'unpin-label' })).toBeInTheDocument();
    expect(screen.queryByText('pin-label')).toBeNull();
  });

  it('R3: a tap calls the handler with the post id and the opposite of the current state', async () => {
    const first = renderPin(target(own));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'pin-label' }));
    });
    expect(first.onTogglePin).toHaveBeenCalledTimes(1);
    expect(first.onTogglePin).toHaveBeenCalledWith(POST, true);
    cleanup();

    const second = renderPin(target({ ...own, pinned: true }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'unpin-label' }));
    });
    expect(second.onTogglePin).toHaveBeenCalledWith(POST, false);
  });

  it('R4: while the write is pending the row is aria-busy and aria-disabled, spins, keeps its label and ignores a second tap', async () => {
    const pending = deferred();
    const { onTogglePin, onClose } = renderPin(
      target(own),
      vi.fn().mockReturnValue(pending.promise),
    );
    const row = screen.getByRole('button', { name: 'pin-label' });
    expect(row).not.toHaveAttribute('aria-busy');

    fireEvent.click(row);
    const busy = screen.getByRole('button', { name: 'pin-label' });
    expect(busy).toHaveAttribute('aria-busy', 'true');
    expect(busy).toHaveAttribute('aria-disabled', 'true');
    // Never the `disabled` attribute: focus has to stay on the row.
    expect(busy).not.toBeDisabled();
    expect(busy.textContent).toBe('pin-label');
    expect(screen.getByTestId('menu-row-spinner')).toHaveClass('motion-safe:animate-spin');

    fireEvent.click(busy);
    fireEvent.click(busy);
    expect(onTogglePin).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      pending.resolve();
    });
  });

  it('R5: a resolved write returns the row to rest and closes the sheet', async () => {
    const pending = deferred();
    const { onClose } = renderPin(target(own), vi.fn().mockReturnValue(pending.promise));
    fireEvent.click(screen.getByRole('button', { name: 'pin-label' }));
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      pending.resolve();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    const row = screen.getByRole('button', { name: 'pin-label' });
    expect(row).not.toHaveAttribute('aria-busy');
    expect(screen.queryByTestId('menu-row-spinner')).toBeNull();
  });

  it('R6: a rejected write keeps the sheet open, returns the row to rest with its old wording, and a second tap retries', async () => {
    const first = deferred();
    const onTogglePin = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(undefined);
    const { onClose } = renderPin(target(own), onTogglePin);
    fireEvent.click(screen.getByRole('button', { name: 'pin-label' }));

    await act(async () => {
      first.reject(new Error('refused'));
    });
    expect(onClose).not.toHaveBeenCalled();
    const row = screen.getByRole('button', { name: 'pin-label' });
    expect(row).not.toHaveAttribute('aria-busy');
    expect(screen.queryByTestId('menu-row-spinner')).toBeNull();

    await act(async () => {
      fireEvent.click(row);
    });
    expect(onTogglePin).toHaveBeenCalledTimes(2);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('R7: the wording is frozen for one open: a flip while open changes nothing, the next open shows the other', () => {
    const handler = vi.fn().mockResolvedValue(undefined);
    const props = (menuTarget: PostMenuTarget, open: boolean) => (
      <PostMenu
        open={open}
        target={menuTarget}
        onClose={vi.fn()}
        onSharePost={vi.fn()}
        labels={pinLabels}
        onTogglePin={handler}
      />
    );
    const { rerender } = render(props(target(own), true));
    expect(screen.getByRole('button', { name: 'pin-label' })).toBeInTheDocument();

    // The payload flips to pinned while the sheet is still open (the write in flight): the row holds.
    rerender(props(target({ ...own, pinned: true }), true));
    expect(screen.getByRole('button', { name: 'pin-label' })).toBeInTheDocument();
    expect(screen.queryByText('unpin-label')).toBeNull();

    // The sheet closes with the target still flipped. (The test sheet unmounts its content when closed, so the
    // exit frames cannot be read here: the capture is on the rising edge only, which the reopen below proves.)
    rerender(props(target({ ...own, pinned: true }), false));

    // It opens again: the other wording shows.
    rerender(props(target({ ...own, pinned: true }), true));
    expect(screen.getByRole('button', { name: 'unpin-label' })).toBeInTheDocument();
    expect(screen.queryByText('pin-label')).toBeNull();
  });

  it('R8: the mirror: a pinned post keeps the unpin wording while open and reopens as pin', () => {
    const props = (menuTarget: PostMenuTarget, open: boolean) => (
      <PostMenu
        open={open}
        target={menuTarget}
        onClose={vi.fn()}
        onSharePost={vi.fn()}
        labels={pinLabels}
        onTogglePin={vi.fn().mockResolvedValue(undefined)}
      />
    );
    const { rerender } = render(props(target({ ...own, pinned: true }), true));
    rerender(props(target(own), true));
    expect(screen.getByRole('button', { name: 'unpin-label' })).toBeInTheDocument();
    rerender(props(target(own), false));
    rerender(props(target(own), true));
    expect(screen.getByRole('button', { name: 'pin-label' })).toBeInTheDocument();
  });

  it('R9: the row returns to rest at the answer, before the sheet exits, and keeps the old wording until the next open', async () => {
    const pending = deferred();
    const onClose = vi.fn();
    const onTogglePin = vi.fn().mockReturnValue(pending.promise);
    const props = (menuTarget: PostMenuTarget) => (
      <PostMenu
        open
        target={menuTarget}
        onClose={onClose}
        labels={pinLabels}
        onTogglePin={onTogglePin}
      />
    );
    const { rerender } = render(props(target(own)));
    fireEvent.click(screen.getByRole('button', { name: 'pin-label' }));
    // The host re-renders with the new state while the write is still in flight.
    rerender(props(target({ ...own, pinned: true })));
    expect(screen.getByRole('button', { name: 'pin-label' })).toHaveAttribute('aria-busy', 'true');

    await act(async () => {
      pending.resolve();
    });
    // Closed on the answer, the row already at rest with the OLD wording.
    expect(onClose).toHaveBeenCalledTimes(1);
    const row = screen.getByRole('button', { name: 'pin-label' });
    expect(row).not.toHaveAttribute('aria-busy');
  });

  it('R10: a sheet dismissed while the write is in flight is not closed again by the late answer', async () => {
    const pending = deferred();
    const onClose = vi.fn();
    const onTogglePin = vi.fn().mockReturnValue(pending.promise);
    const props = (open: boolean) => (
      <PostMenu
        open={open}
        target={target(own)}
        onClose={onClose}
        labels={pinLabels}
        onTogglePin={onTogglePin}
      />
    );
    const { rerender } = render(props(true));
    fireEvent.click(screen.getByRole('button', { name: 'pin-label' }));
    rerender(props(false));
    await act(async () => {
      pending.resolve();
    });
    expect(onTogglePin).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  describe('no row, and never a disabled one', () => {
    function pinRowsIn(
      menuTarget: PostMenuTarget,
      options: { handler?: boolean; labels?: PostMenuLabels } = {},
    ) {
      const { handler = true, labels = pinLabels } = options;
      render(
        <PostMenu
          open
          target={menuTarget}
          onClose={vi.fn()}
          onSharePost={vi.fn()}
          onDelete={vi.fn().mockResolvedValue(undefined)}
          labels={labels}
          onTogglePin={handler ? vi.fn().mockResolvedValue(undefined) : undefined}
        />,
      );
      return screen.queryAllByText(/^(pin|unpin)-label$/);
    }

    it('A1: no canPin (an older API, or a post that is not pinnable) draws no row', () => {
      expect(pinRowsIn(target({ canManage: true, editHref: '/post/x/editar' }))).toHaveLength(0);
      cleanup();
      expect(
        pinRowsIn(target({ canManage: true, editHref: '/post/x/editar', pinned: true })),
      ).toHaveLength(0);
    });

    it('A2: canPin without the handler draws no row', () => {
      expect(pinRowsIn(target(own), { handler: false })).toHaveLength(0);
    });

    it('A3: canPin without the pin label draws no row', () => {
      expect(pinRowsIn(target(own), { labels: { ...LABELS, unpin: 'unpin-label' } })).toHaveLength(
        0,
      );
    });

    it('A4: canPin without the unpin label draws no row (even for an unpinned post)', () => {
      expect(pinRowsIn(target(own), { labels: { ...LABELS, pin: 'pin-label' } })).toHaveLength(0);
    });

    it('A5: canManage without canPin (the author of an unpinnable post) draws no row', () => {
      expect(
        pinRowsIn(target({ canManage: true, editHref: '/post/x/editar', memberPost: true })),
      ).toHaveLength(0);
    });

    it('A6: a moderation removal without canPin (a moderator on a member post) draws no row', () => {
      expect(pinRowsIn(target({ removal: 'moderation', memberPost: true }))).toHaveLength(0);
    });

    it('A7: canManage false with every other rider present draws no row', () => {
      expect(
        pinRowsIn(
          target({
            canManage: false,
            canReport: true,
            canBlock: true,
            authorName: 'Carla Nunes',
            authorMembershipId: 'a1b2c3d4-0000-4000-8000-000000000001',
          }),
        ),
      ).toHaveLength(0);
    });
  });

  it('R11: an author whose target carries canManage, editHref and memberPost gets the row and the delete row stays last', () => {
    renderPin(target({ ...own, memberPost: true }));
    const names = screen.getAllByRole('button').map((node) => node.textContent);
    expect(names).toContain('pin-label');
    expect(names[names.length - 1]).toBe(LABELS.delete);
    expect(names.indexOf('pin-label')).toBeLessThan(names.indexOf(LABELS.delete));
  });

  it('R12: the label wraps rather than clipping inside the 44px-minimum row, on the relative line height', () => {
    renderPin(target(own));
    const row = screen.getByRole('button', { name: 'pin-label' });
    expect(row).toHaveClass('min-h-[44px]');
    expect(row).toHaveClass('text-sm');
    // A relative line height only: a fixed pixel one would clip a 200% text size.
    expect(row.className).not.toMatch(/leading-\[/);
    const label = screen.getByText('pin-label');
    expect(label).toHaveClass('min-w-0');
    expect(label).toHaveClass('break-words');
  });
});
