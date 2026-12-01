// @vitest-environment node

import { join } from 'node:path';
import type { NavItem } from '@rede-social/core/ui';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadMessages } from '@/i18n/messages';

/**
 * 12.8-12 (SRCH-35, SRCH-22; D-945, D-929; UI-D-936 rule 4a) — the menu page hands the editor the keys
 * a saved menu names (`initial.top`) and the ones it does not (`unnamed`): with no saved menu the lupa
 * is at the top and nothing is unnamed; a menu saved before the lupa (two top items, no `feed`) leaves
 * the lupa unnamed so the editor opens at "2 de 2"; a menu that names the lupa anywhere leaves nothing
 * unnamed. The editor is mocked, so the page's wiring is proven apart from the editor's own cases.
 */

const messages = loadMessages(join(process.cwd(), 'messages', 'pt-BR'));

const mocks = vi.hoisted(() => ({
  mode: 'tenant' as 'tenant' | 'platform',
  permissions: ['tenant.manage'] as string[],
  phoneMenu: undefined as { bar: string[]; top: string[]; hidden: string[] } | undefined,
}));

class NotFound extends Error {}
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new NotFound('notFound');
  },
}));
vi.mock('@/lib/tenant-host', () => ({
  getHostTenant: async () => ({ mode: mocks.mode, host: 'comunidade.exemplo.com.br' }),
}));
vi.mock('@/lib/bootstrap', () => ({
  requireBootstrap: async () => ({
    permissions: mocks.permissions,
    tenant: {
      displayName: 'Rede Demo',
      branding: mocks.phoneMenu ? { phoneMenu: mocks.phoneMenu } : {},
    },
  }),
}));
vi.mock('./actions', () => ({ savePhoneMenuAction: vi.fn(), clearPhoneMenuAction: vi.fn() }));
vi.mock('@/components/admin/PhoneMenuEditor', () => ({ PhoneMenuEditor: () => null }));
vi.mock('@/lib/shell-tabs', () => {
  const tab = (key: string, label: string, icon: string): NavItem => ({
    key,
    href: `/${key}`,
    icon,
    label,
  });
  return {
    MAIN_SLOTS: ['store'] as const,
    shellTabs: () => ({
      tabs: [
        tab('home', 'Início', 'home'),
        tab('communities', 'Comunidades', 'users'),
        tab('events', 'Eventos', 'calendar'),
        tab('profile', 'Perfil', 'user'),
      ],
      topbar: [
        tab('feed', 'Buscar', 'search'),
        { ...tab('notifications', 'Notificações', 'bell'), badge: 'unreadNotifications' },
        { ...tab('chat', 'Suporte', 'message-circle'), badge: 'unreadConversations' },
      ],
      areas: [],
    }),
  };
});
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  return {
    getTranslations: async (namespace?: string) =>
      createTranslator({ locale: 'pt-BR', messages, namespace: namespace as never }),
  };
});

const { default: AdminMenuPage } = await import('./page');
const { PhoneMenuEditor } = await import('@/components/admin/PhoneMenuEditor');

type EditorProps = {
  items: { key: string; label: string; icon: string }[];
  fixed: { key: string }[];
  initial: { bar: string[]; top: string[] };
  defaults: { bar: string[]; top: string[] };
  unnamed?: string[];
};

/** The editor element's props inside the page's tree (a server component, rendered by hand). */
function editorProps(node: unknown): EditorProps {
  const found = (function walk(value: unknown): ReactElement | null {
    if (!value || typeof value !== 'object') return null;
    if (Array.isArray(value)) {
      for (const child of value) {
        const hit = walk(child);
        if (hit) return hit;
      }
      return null;
    }
    const element = value as ReactElement<{ children?: unknown }>;
    if (element.type === PhoneMenuEditor) return element;
    return walk(element.props?.children);
  })(node);
  if (!found) throw new Error('the editor is not in the page');
  return found.props as unknown as EditorProps;
}

beforeEach(() => {
  mocks.mode = 'tenant';
  mocks.permissions = ['tenant.manage'];
  mocks.phoneMenu = undefined;
});

describe('/configuracoes/menu, the editor props (UIC-38, UIC-39)', () => {
  it('with no saved menu the lupa is at the top, in the shell defaults too, and nothing is unnamed', async () => {
    const props = editorProps(await AdminMenuPage());
    expect(props.initial.top).toEqual(['feed']);
    expect(props.defaults.top).toEqual(['feed']);
    expect(props.unnamed ?? []).toEqual([]);
  });

  it('a menu saved before the phase names two top items and leaves the lupa unnamed', async () => {
    mocks.phoneMenu = { bar: ['home', 'profile'], top: ['communities', 'events'], hidden: [] };
    const props = editorProps(await AdminMenuPage());
    expect(props.initial.top).toEqual(['communities', 'events']);
    expect(props.initial.bar).toEqual(['home', 'profile']);
    expect(props.unnamed).toEqual(['feed']);
    expect(props.defaults.top).toEqual(['feed']);
  });

  it.each([
    ['top', { bar: ['home', 'profile'], top: ['feed', 'events'], hidden: [] }, ['feed', 'events']],
    ['bar', { bar: ['home', 'feed'], top: ['events'], hidden: [] }, ['events']],
    ['hidden', { bar: ['home', 'profile'], top: ['events'], hidden: ['feed'] }, ['events']],
  ])('a menu that names the lupa in %s leaves nothing unnamed', async (_where, menu, top) => {
    mocks.phoneMenu = menu;
    const props = editorProps(await AdminMenuPage());
    expect(props.unnamed ?? []).toEqual([]);
    expect(props.initial.top).toEqual(top);
    expect(props.initial.top.includes('feed')).toBe(top.includes('feed'));
  });

  it('lists the lupa row once, by the nav label, and keeps only the two counters as fixed', async () => {
    const props = editorProps(await AdminMenuPage());
    expect(props.items.filter((item) => item.key === 'feed')).toEqual([
      { key: 'feed', label: 'Buscar', icon: 'search' },
    ]);
    expect(props.fixed.map((item) => item.key)).toEqual(['notifications', 'chat']);
  });
});

describe('/configuracoes/menu, the gates stay (T-12.8-28)', () => {
  it('answers notFound() on the platform host', async () => {
    mocks.mode = 'platform';
    await expect(AdminMenuPage()).rejects.toBeInstanceOf(NotFound);
  });

  it('answers notFound() for a caller without tenant.manage', async () => {
    mocks.permissions = [];
    await expect(AdminMenuPage()).rejects.toBeInstanceOf(NotFound);
  });
});
