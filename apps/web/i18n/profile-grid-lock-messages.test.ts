import { join } from 'node:path';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { loadMessages } from './messages';

/**
 * 12.6 (GRID-26, UI-D-906, UI-D-907): the catalog keys of the count cell, the lock block and the grid's
 * heading. The pt-BR catalog is the only source of copy, so this pins the new strings, the explicit zero
 * of the "Publicações" plural (the CLDR `one` category also covers 0 in pt-BR), that no shipped
 * neighbour changed and that no new value is empty or has unbalanced ICU braces.
 */

const messages = loadMessages(join(process.cwd(), 'messages', 'pt-BR'));
type Translate = (key: string, values?: Record<string, unknown>) => string;

const social = createTranslator({
  locale: 'pt-BR',
  messages,
  namespace: 'social',
}) as unknown as Translate;
const profile = createTranslator({
  locale: 'pt-BR',
  messages,
  namespace: 'profile',
}) as unknown as Translate;

const NEW_KEYS: Array<[namespace: 'social' | 'profile', key: string]> = [
  ['social', 'counts.posts'],
  ['social', 'counts.postsLocked'],
  ['social', 'gridLock.title'],
  ['social', 'gridLock.body'],
  ['social', 'gridLock.bodyBlocker'],
  ['profile', 'grid.title'],
  ['profile', 'grid.loading'],
];

function raw(namespace: string, key: string): unknown {
  let node: unknown = (messages as Record<string, unknown>)[namespace];
  for (const part of key.split('.')) node = (node as Record<string, unknown> | undefined)?.[part];
  return node;
}

describe('the 12.6 count cell, lock block and grid heading catalog', () => {
  it('C1: the seven new keys exist, are non-empty and balance their ICU braces', () => {
    for (const [namespace, key] of NEW_KEYS) {
      const value = raw(namespace, key);
      expect(typeof value, `${namespace}.${key}`).toBe('string');
      const text = value as string;
      expect(text.trim().length, `${namespace}.${key}`).toBeGreaterThan(0);
      expect(text.split('{').length, `${namespace}.${key}`).toBe(text.split('}').length);
    }
  });

  it('C2: the exact copy of the UI-SPEC', () => {
    expect(social('counts.postsLocked')).toBe('Publicações, bloqueado. Siga para ver.');
    expect(social('gridLock.title')).toBe('Siga para ver as publicações');
    expect(social('gridLock.body', { name: 'Helena' })).toBe(
      'As publicações de Helena aparecem aqui quando você seguir.',
    );
    expect(social('gridLock.bodyBlocker', { name: 'Helena' })).toBe(
      'Desbloqueie Helena e siga para ver as publicações.',
    );
    expect(profile('grid.title')).toBe('Publicações');
    expect(profile('grid.loading')).toBe('Carregando publicações');
  });

  it('C3 (UIC-25): the posts label is "Publicações" at 0, "Publicação" at 1 and "Publicações" above', () => {
    expect(social('counts.posts', { count: 0 })).toBe('Publicações');
    expect(social('counts.posts', { count: 1 })).toBe('Publicação');
    expect(social('counts.posts', { count: 2 })).toBe('Publicações');
    expect(social('counts.posts', { count: 12_345 })).toBe('Publicações');
  });

  it('C4: the shipped neighbours kept their values', () => {
    expect(social('counts.followers', { count: 0 })).toBe('Seguidores');
    expect(social('counts.followers', { count: 1 })).toBe('Seguidor');
    expect(social('counts.following')).toBe('Seguindo');
    expect(social('counts.error')).toBe('Não foi possível carregar os seguidores.');
    expect(social('counts.retry')).toBe('Tentar novamente');
    expect(social('locked.title', { name: 'Helena' })).toBe('Siga Helena para ver');
    expect(profile('title')).toBe('Perfil');
  });

  it('C5 (T-12.6-46): no copy of the block or the cell names a reason for a block or a "blocked me" flag', () => {
    const copy = [
      social('gridLock.title'),
      social('gridLock.body', { name: 'Helena' }),
      social('gridLock.bodyBlocker', { name: 'Helena' }),
      social('counts.postsLocked'),
    ].join(' ');
    expect(copy).not.toMatch(/privad|conta privada|bloqueou|bloqueado você|te bloque/i);
    // The only "bloqueado" is the cell's own accessible name, which says the content is locked.
    expect(copy.match(/bloquead/gi)).toHaveLength(1);
    expect(social('gridLock.title')).not.toContain('Helena');
  });
});
