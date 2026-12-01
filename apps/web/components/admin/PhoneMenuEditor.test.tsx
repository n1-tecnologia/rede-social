// @vitest-environment happy-dom
import { validatePhoneMenu } from '@rede-social/contracts/branding';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * 12.3-16 (D-697, D-698, UI-D-686, UI-D-694) — Configurações › Menu do app saves through the API.
 * The catalog is the REAL `admin.json`; the router, the toast and the two server actions are stubbed.
 *
 * Claims: a changed draft calls the save action with the three lists (the hidden one holding only the
 * items the shell knows) while the pending label shows and the button stays; success toasts "Menu
 * salvo." and refreshes; a draft equal to the shell's own menu calls the clear action instead and
 * "Restaurar o padrão" only fills the draft; a rule refusal and a generic failure show their sentence in
 * the footer row and keep the draft; a draft that breaks a rule is stopped by the contract's own
 * check, without a call; the scope line names who sees the menu and no switch per role or language is
 * offered.
 */

const { admin, toast, router } = await vi.hoisted(async () => {
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const catalog = JSON.parse(
    readFileSync(join(process.cwd(), 'messages', 'pt-BR', 'admin.json'), 'utf8'),
  );
  return {
    admin: catalog.admin as Record<string, unknown>,
    toast: { show: vi.fn(), dismiss: vi.fn() },
    router: { push: vi.fn(), refresh: vi.fn() },
  };
});

const lookup = (ns: string, key: string, values?: Record<string, unknown>) => {
  const path = [...ns.split('.').slice(1), ...key.split('.')];
  const raw = path.reduce<unknown>(
    (node, part) => (node as Record<string, unknown>)?.[part],
    admin,
  );
  return String(raw ?? key).replace(/\{(\w+)\}/g, (_, name) => String(values?.[name] ?? ''));
};

vi.mock('next-intl', () => ({
  useTranslations: (ns: string) => (key: string, values?: Record<string, unknown>) =>
    lookup(ns, key, values),
}));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@rede-social/ui', async (orig) => ({
  ...(await orig<typeof import('@rede-social/ui')>()),
  useToast: () => toast,
}));

const { PhoneMenuEditor } = await import('./PhoneMenuEditor');

const ITEMS = [
  { key: 'home', label: 'Início', icon: 'home' },
  { key: 'communities', label: 'Comunidades', icon: 'users' },
  { key: 'events', label: 'Eventos', icon: 'calendar' },
  { key: 'profile', label: 'Perfil', icon: 'user' },
  { key: 'store', label: 'Loja', icon: 'shopping-bag' },
];
/** 12.8-12: the lupa is an ordinary item of the editor (key `feed`, label 'Buscar', glyph `search`). */
const LUPA = { key: 'feed', label: 'Buscar', icon: 'search' };
const ITEMS_LUPA = [...ITEMS, LUPA];
const FIXED = [{ key: 'notifications', label: 'Notificações', icon: 'bell' }];
const BRAND = { displayName: 'Rede Demo', logoUrl: null };
const DEFAULTS = { bar: ['home', 'communities', 'events', 'profile'], top: [] as string[] };
/** The shell's own menu with the lupa: no saved menu puts it at the top (UI-D-936 rule 2). */
const DEFAULTS_LUPA = { bar: ['home', 'communities', 'events', 'profile'], top: ['feed'] };
/** A menu saved before the lupa existed: two top items, `feed` not named (UI-D-936 rule 4). */
const LEGACY = { bar: ['home', 'profile', 'store'], top: ['communities', 'events'] };

const SAVE = 'Salvar';
const RULES = 'O menu não segue as regras. Atualize a página e tente de novo.';
const GENERIC = 'Não foi possível salvar o menu. Tente de novo.';

type Result = { ok: true } | { ok: false; code: 'rules' | 'generic' };

function setup(
  options: {
    initial?: { bar: string[]; top: string[] };
    onSave?: (menu: unknown) => Promise<Result>;
    onClear?: () => Promise<Result>;
    items?: typeof ITEMS;
    defaults?: { bar: string[]; top: string[] };
    unnamed?: string[];
  } = {},
) {
  const onSave = vi.fn(options.onSave ?? (async () => ({ ok: true }) as Result));
  const onClear = vi.fn(options.onClear ?? (async () => ({ ok: true }) as Result));
  render(
    <PhoneMenuEditor
      items={options.items ?? ITEMS}
      fixed={FIXED}
      initial={options.initial ?? DEFAULTS}
      defaults={options.defaults ?? DEFAULTS}
      unnamed={options.unnamed}
      brand={BRAND}
      onSave={onSave}
      onClear={onClear}
    />,
  );
  return { onSave, onClear };
}

const place = (key: string, where: 'bar' | 'top' | 'hidden') => {
  const row = document.querySelector(`[data-menu-row="${key}"]`) as HTMLElement;
  fireEvent.click(row.querySelector(`[data-menu-place="${where}"]`) as HTMLButtonElement);
};
const saveButton = () => screen.getByTestId('menu-save') as HTMLButtonElement;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('PhoneMenuEditor saving through the API (UI-D-694)', () => {
  it('a changed draft calls the save action with the three lists; the clear action is not called', async () => {
    const { onSave, onClear } = setup();
    expect(saveButton().disabled).toBe(true);
    place('events', 'top');
    place('store', 'hidden');
    expect(saveButton().disabled).toBe(false);
    await act(async () => fireEvent.click(saveButton()));
    // The hidden list holds the known items the draft leaves out of both bars: Loja only.
    expect(onSave).toHaveBeenCalledWith({
      bar: ['home', 'communities', 'profile'],
      top: ['events'],
      hidden: ['store'],
    });
    expect(onClear).not.toHaveBeenCalled();
  });

  it('pending reads "Salvando…" in the same button, which stays; success toasts "Menu salvo." and refreshes', async () => {
    let resolve: (value: Result) => void = () => {};
    const { onSave } = setup({ onSave: () => new Promise<Result>((r) => (resolve = r)) });
    place('events', 'top');
    fireEvent.click(saveButton());
    expect(onSave).toHaveBeenCalledTimes(1);
    const pending = await screen.findByTestId('menu-save');
    expect(pending).toBe(saveButton());
    expect(pending.textContent).toContain('Salvando…');
    expect((pending as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('menu-restore') as HTMLButtonElement).disabled).toBe(true);

    await act(async () => resolve({ ok: true }));
    expect(toast.show).toHaveBeenCalledWith({ tone: 'success', message: 'Menu salvo.' });
    expect(router.refresh).toHaveBeenCalled();
    expect(saveButton().textContent).toContain(SAVE);
    // What was saved is now the baseline: nothing left to save.
    expect(saveButton().disabled).toBe(true);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('"Restaurar o padrão" only fills the draft; saving the shell\'s own menu clears the saved layout', async () => {
    const { onSave, onClear } = setup({
      initial: { bar: ['communities', 'home', 'events', 'profile'], top: ['store'] },
    });
    expect((screen.getByTestId('menu-restore') as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByTestId('menu-restore'));
    expect(onClear).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
    expect(saveButton().disabled).toBe(false);
    expect((screen.getByTestId('menu-restore') as HTMLButtonElement).disabled).toBe(true);

    await act(async () => fireEvent.click(saveButton()));
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
    expect(toast.show).toHaveBeenCalledWith({ tone: 'success', message: 'Menu salvo.' });
    expect(router.refresh).toHaveBeenCalled();
  });

  it('a rule refusal shows its sentence in the footer row and keeps the draft', async () => {
    setup({ onSave: async () => ({ ok: false, code: 'rules' }) });
    place('events', 'top');
    await act(async () => fireEvent.click(saveButton()));
    expect(screen.getByRole('alert').textContent).toBe(RULES);
    expect(toast.show).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
    const row = document.querySelector('[data-menu-row="events"]') as HTMLElement;
    expect(within(row).getByRole('button', { name: 'Topo' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(saveButton().disabled).toBe(false);
  });

  it('a generic failure, a thrown call included, shows the generic sentence and keeps the draft', async () => {
    setup({
      onSave: async () => {
        throw new Error('network');
      },
    });
    place('events', 'top');
    await act(async () => fireEvent.click(saveButton()));
    expect(screen.getByRole('alert').textContent).toBe(GENERIC);
    const row = document.querySelector('[data-menu-row="events"]') as HTMLElement;
    expect(within(row).getByRole('button', { name: 'Topo' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it("a draft that breaks a rule is stopped by the contract's check, without a call", async () => {
    // A layout without Início in the bar (stale data): the editor's own buttons never allow it, the
    // shared pre-check still refuses it.
    const { onSave, onClear } = setup({
      initial: { bar: ['communities', 'events', 'profile'], top: [] },
    });
    place('events', 'top');
    await act(async () => fireEvent.click(saveButton()));
    expect(onSave).not.toHaveBeenCalled();
    expect(onClear).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe(RULES);
  });

  it('keeps the shipped hints: Início cannot leave the bar, Perfil cannot go to the top', () => {
    setup();
    const homeRow = document.querySelector('[data-menu-row="home"]') as HTMLElement;
    const homeTop = homeRow.querySelector('[data-menu-place="top"]') as HTMLButtonElement;
    expect(homeTop.disabled).toBe(true);
    expect(homeTop.title).toBe('Início fica sempre na barra.');
    const profileRow = document.querySelector('[data-menu-row="profile"]') as HTMLElement;
    const profileTop = profileRow.querySelector('[data-menu-place="top"]') as HTMLButtonElement;
    expect(profileTop.disabled).toBe(true);
    expect(profileTop.title).toBe('O Perfil também abre pela foto no topo.');
  });

  it('says who sees the menu, above the footer row, and offers no per-role or per-language switch (D-698)', () => {
    setup();
    const scope = screen.getByText('Vale só no celular. Todos os membros veem este menu.');
    expect(scope.className).toContain('text-xs');
    expect(scope.className).toContain('text-text-tertiary');
    expect(document.body.textContent).not.toContain('neste aparelho');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByRole('tab')).toBeNull();
    // The scope line comes before the buttons of the footer row.
    const restore = screen.getByTestId('menu-restore');
    expect(scope.compareDocumentPosition(restore) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

/**
 * 12.8-12 (D-945, UI-D-936 rule 4) — a menu saved before the lupa names two top items and not `feed`:
 * the editor opens at "2 de 2" with the lupa unnamed and saves without `top_too_large`.
 */
const legacy = (extra: Parameters<typeof setup>[0] = {}) =>
  setup({
    items: ITEMS_LUPA,
    defaults: DEFAULTS_LUPA,
    initial: LEGACY,
    unnamed: ['feed'],
    ...extra,
  });
const rowOf = (key: string) => document.querySelector(`[data-menu-row="${key}"]`) as HTMLElement;
const placeButton = (key: string, where: 'bar' | 'top' | 'hidden') =>
  rowOf(key).querySelector(`[data-menu-place="${where}"]`) as HTMLButtonElement;
const topCounter = () =>
  screen.getByText((text) => text.startsWith('Topo do app')).textContent as string;

describe('PhoneMenuEditor with a menu saved before the lupa (UIC-39, UIC-45)', () => {
  it('opens at 2 de 2 with the lupa unnamed, and a changed draft saves two top keys and no feed', async () => {
    const { onSave } = legacy();
    expect(topCounter()).toBe('Topo do app · 2 de 2 itens extras');
    for (const where of ['bar', 'top', 'hidden'] as const) {
      expect(placeButton('feed', where).getAttribute('aria-pressed')).toBe('false');
    }
    expect(placeButton('feed', 'top').disabled).toBe(true);
    expect(placeButton('feed', 'top').title).toBe('O topo já tem 2 itens extras.');
    expect(saveButton().disabled).toBe(true);

    place('store', 'hidden');
    expect(saveButton().disabled).toBe(false);
    await act(async () => fireEvent.click(saveButton()));
    expect(onSave).toHaveBeenCalledWith({
      bar: ['home', 'profile'],
      top: ['communities', 'events'],
      hidden: ['store'],
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(toast.show).toHaveBeenCalledWith({ tone: 'success', message: 'Menu salvo.' });
  });

  it('a reorder of the two named top items enables Save and the saved top has no feed', async () => {
    const { onSave } = legacy();
    const first = document.querySelector('[data-menu-item="communities"] button') as HTMLElement;
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(saveButton().disabled).toBe(false);
    await act(async () => fireEvent.click(saveButton()));
    expect(onSave).toHaveBeenCalledWith({
      bar: ['home', 'profile', 'store'],
      top: ['events', 'communities'],
      hidden: [],
    });
  });

  it('rendered with no unnamed prop it is the editor as shipped', () => {
    setup({ items: ITEMS_LUPA, defaults: DEFAULTS_LUPA, initial: LEGACY });
    expect(document.querySelector('[data-menu-unnamed]')).toBeNull();
    expect(placeButton('feed', 'hidden').getAttribute('aria-pressed')).toBe('true');
  });
});

const NOTE = 'Aparece no topo até você escolher um lugar.';
const topList = () => screen.getByTestId('menu-top');

describe('PhoneMenuEditor, the lupa row and its preview chip (UIC-38 to UIC-46)', () => {
  it('the unnamed row shows the note, no place pressed, and the preview draws a non-draggable chip after the named ones and before the counters', () => {
    legacy();
    expect(within(rowOf('feed')).getByText(NOTE).className).toContain('text-[11px]');
    expect(within(rowOf('feed')).queryAllByRole('button', { pressed: true })).toHaveLength(0);
    const chip = document.querySelector('[data-menu-unnamed="feed"]') as HTMLElement;
    expect(chip.tagName).toBe('SPAN');
    expect(chip.hasAttribute('data-menu-item')).toBe(false);
    expect(topList().contains(chip)).toBe(false);
    expect(chip.title).toBe(`Buscar, ${NOTE}`);
    expect(within(chip).getByText(`Buscar, ${NOTE}`).className).toContain('sr-only');
    const named = topList().querySelectorAll('[data-menu-item]');
    expect(named).toHaveLength(2);
    const last = named[named.length - 1] as HTMLElement;
    expect(last.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const counter = screen.getByText(`Notificações, ${lookup('admin.menu', 'fixed')}`);
    expect(chip.compareDocumentPosition(counter) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('pressing Barra names the unnamed lupa: it joins the bar and the top counter does not move', async () => {
    const { onSave } = legacy();
    place('feed', 'bar');
    expect(placeButton('feed', 'bar').getAttribute('aria-pressed')).toBe('true');
    expect(within(rowOf('feed')).queryByText(NOTE)).toBeNull();
    expect(document.querySelector('[data-menu-unnamed]')).toBeNull();
    expect(topCounter()).toBe('Topo do app · 2 de 2 itens extras');
    expect(saveButton().disabled).toBe(false);
    await act(async () => fireEvent.click(saveButton()));
    expect(onSave).toHaveBeenCalledWith({
      bar: ['home', 'profile', 'store', 'feed'],
      top: ['communities', 'events'],
      hidden: [],
    });
  });

  it('pressing Oculto on the lupa alone enables Save and saves it in hidden, nothing else changed', async () => {
    const { onSave } = legacy();
    expect(saveButton().disabled).toBe(true);
    place('feed', 'hidden');
    expect(saveButton().disabled).toBe(false);
    await act(async () => fireEvent.click(saveButton()));
    expect(onSave).toHaveBeenCalledWith({ ...LEGACY, hidden: ['feed'] });
    expect(screen.queryByRole('alert')).toBeNull();
    // What was saved is the baseline: nothing left to save.
    expect(saveButton().disabled).toBe(true);
  });

  it('Topo is refused for the lupa while two named items sit at the top, and taken once one leaves', () => {
    legacy();
    expect(placeButton('feed', 'top').disabled).toBe(true);
    place('events', 'hidden');
    expect(placeButton('feed', 'top').disabled).toBe(false);
    place('feed', 'top');
    expect(topCounter()).toBe('Topo do app · 2 de 2 itens extras');
    expect(within(rowOf('feed')).queryByText(NOTE)).toBeNull();
    expect(document.querySelector('[data-menu-unnamed]')).toBeNull();
    expect(topList().querySelector('[data-menu-item="feed"]')).not.toBeNull();
  });

  it('"Restaurar o padrão" fills the draft with the defaults, empties the unnamed set and then clears the saved menu', async () => {
    const { onSave, onClear } = legacy();
    fireEvent.click(screen.getByTestId('menu-restore'));
    expect(topCounter()).toBe('Topo do app · 1 de 2 itens extras');
    expect(placeButton('feed', 'top').getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('[data-menu-unnamed]')).toBeNull();
    await act(async () => fireEvent.click(saveButton()));
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("a legacy draft equal in effect to the shell's menu has nothing to restore and nothing to save", () => {
    legacy({ initial: { bar: DEFAULTS_LUPA.bar, top: [] } });
    expect((screen.getByTestId('menu-restore') as HTMLButtonElement).disabled).toBe(true);
    expect(saveButton().disabled).toBe(true);
  });

  it('with no saved menu the lupa opens at Topo, first in the draggable top list, and can be hidden', async () => {
    const { onSave } = setup({
      items: ITEMS_LUPA,
      defaults: DEFAULTS_LUPA,
      initial: DEFAULTS_LUPA,
    });
    expect(placeButton('feed', 'top').getAttribute('aria-pressed')).toBe('true');
    expect(topCounter()).toBe('Topo do app · 1 de 2 itens extras');
    const first = topList().querySelector('[data-menu-item]') as HTMLElement;
    expect(first.getAttribute('data-menu-item')).toBe('feed');
    expect(document.body.textContent).not.toContain(NOTE);
    expect(saveButton().disabled).toBe(true);
    place('feed', 'hidden');
    await act(async () => fireEvent.click(saveButton()));
    expect(onSave).toHaveBeenCalledWith({
      bar: DEFAULTS_LUPA.bar,
      top: [],
      hidden: ['store', 'feed'],
    });
  });

  it('a saved menu that names the lupa in hidden opens at Oculto with no note', () => {
    setup({
      items: ITEMS_LUPA,
      defaults: DEFAULTS_LUPA,
      initial: { bar: ['home', 'profile', 'store'], top: ['communities'] },
      unnamed: [],
    });
    expect(placeButton('feed', 'hidden').getAttribute('aria-pressed')).toBe('true');
    expect(document.body.textContent).not.toContain(NOTE);
  });

  it('no sequence of presses from the legacy state shows more than two named top items or lets an enabled Save fail the contract', async () => {
    const { onSave } = legacy();
    const keys = ITEMS_LUPA.map((item) => item.key);
    let saves = 0;
    for (let round = 0; round < 2; round += 1) {
      for (const key of keys) {
        for (const where of ['top', 'bar', 'hidden', 'top'] as const) {
          const button = placeButton(key, where);
          if (button.disabled) continue;
          fireEvent.click(button);
          expect(topList().querySelectorAll('[data-menu-item]').length).toBeLessThanOrEqual(2);
          if (!saveButton().disabled) {
            await act(async () => fireEvent.click(saveButton()));
            expect(screen.queryByRole('alert')).toBeNull();
            if (onSave.mock.calls.length > saves) {
              saves = onSave.mock.calls.length;
              expect(validatePhoneMenu(onSave.mock.calls[saves - 1]?.[0] as never)).toBeNull();
            }
          }
        }
      }
    }
    expect(saves).toBeGreaterThan(0);
  });

  it('the catalog sentence is exact', () => {
    expect(lookup('admin.menu', 'unnamedNote')).toBe(NOTE);
  });
});
