import { join } from 'node:path';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { loadMessages } from './messages';

/**
 * 12.7 (PIN-19, PIN-20, UI-D-911, D-916): the `feed.menu.pin`, `feed.menu.unpin` and `feed.pin.*` catalog
 * the pin row and its three notices read. A REAL translator over the real pt-BR catalog: every key
 * exists and renders non-empty, the copy is the approved UI-SPEC's, the limit is an ICU plural fed by
 * the server's number, none of the new words uses the forbidden vocabulary, and the earlier `feed.menu`
 * and `feed.toasts` keys are unchanged.
 */

const messages = loadMessages(join(process.cwd(), 'messages', 'pt-BR'));
type Translate = (key: string, values?: Record<string, unknown>) => string;
const t = createTranslator({
  locale: 'pt-BR',
  messages,
  namespace: 'feed',
}) as unknown as Translate;

const KEYS = [
  'menu.pin',
  'menu.unpin',
  'pin.pinned',
  'pin.unpinned',
  'pin.errorPin',
  'pin.errorUnpin',
] as const;

function raw(key: string): unknown {
  let node: unknown = (messages as Record<string, unknown>).feed;
  for (const part of key.split('.')) node = (node as Record<string, unknown> | undefined)?.[part];
  return node;
}

describe('the pin row and notices catalog (12.7)', () => {
  it.each(KEYS)('%s exists and renders non-empty', (key) => {
    expect(typeof raw(key)).toBe('string');
    expect(t(key).trim().length).toBeGreaterThan(0);
  });

  it('carries the exact approved copy', () => {
    expect(t('menu.pin')).toBe('Fixar no perfil');
    expect(t('menu.unpin')).toBe('Desafixar do perfil');
    expect(t('pin.pinned')).toBe('Publicação fixada no perfil.');
    expect(t('pin.unpinned')).toBe('Publicação desafixada do perfil.');
    expect(t('pin.errorPin')).toBe('Não foi possível fixar a publicação. Tente novamente.');
    expect(t('pin.errorUnpin')).toBe('Não foi possível desafixar a publicação. Tente novamente.');
  });

  it('the limit is an ICU plural fed by the server number: singular at 1, plural at 3 and 5', () => {
    expect(t('pin.limit', { limit: 1 })).toBe('Você já fixou 1 publicação. Desafixe uma antes.');
    expect(t('pin.limit', { limit: 3 })).toBe('Você já fixou 3 publicações. Desafixe uma antes.');
    expect(t('pin.limit', { limit: 5 })).toBe('Você já fixou 5 publicações. Desafixe uma antes.');
  });

  it('never uses the words pin, pinar, destacar, favoritar, topo, prender or a counter', () => {
    const values = [
      ...KEYS.map((key) => t(key)),
      t('pin.limit', { limit: 1 }),
      t('pin.limit', { limit: 3 }),
      t('pin.limit', { limit: 5 }),
    ];
    for (const value of values) {
      expect(value).not.toMatch(/\b(pin|pinar|pinado|destacar|favoritar|topo|prender)\b/i);
      expect(value).not.toMatch(/\b\d+\s*(de|\/)\s*\d+\b/);
    }
  });

  it('left the earlier menu and toasts keys unchanged', () => {
    expect(t('menu.edit')).toBe('Editar publicação');
    expect(t('menu.delete')).toBe('Excluir publicação');
    expect(t('menu.remove')).toBe('Remover publicação');
    expect(t('toasts.created')).toBe('Publicação criada.');
    expect(t('toasts.saved')).toBe('Alterações salvas.');
    expect(t('toasts.deleted')).toBe('Publicação excluída.');
    expect(t('toasts.removed')).toBe('Publicação removida.');
  });
});
