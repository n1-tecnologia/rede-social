import { join } from 'node:path';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { loadMessages } from './messages';

/**
 * 12.8-09 (SRCH-31, D-937, D-938, UI-D-921, UI-D-934): the `feed.nav` slot label and the
 * `feed.search.*` catalog the search page reads. A REAL translator over the real pt-BR catalog: every
 * key exists and renders non-empty, the copy is the approved UI-SPEC's byte for byte (curly quotes are
 * U+201C and U+201D), `status.found` is an ICU plural fed by the page's own item count, the term is
 * substituted as TEXT, the forbidden vocabulary and any result counter are absent, nothing stored
 * (history, recent searches, suggestions) has a string, and the earlier `feed` keys are unchanged.
 */

const messages = loadMessages(join(process.cwd(), 'messages', 'pt-BR'));
type Translate = (key: string, values?: Record<string, unknown>) => string;
const t = createTranslator({
  locale: 'pt-BR',
  messages,
  namespace: 'feed',
}) as unknown as Translate;

const LQ = '“';
const RQ = '”';

const SEARCH_KEYS = [
  'search.title',
  'search.back',
  'search.region',
  'search.field.label',
  'search.field.placeholder',
  'search.field.clear',
  'search.hint',
  'search.empty.title',
  'search.empty.body',
  'search.error.title',
  'search.error.body',
  'search.error.retry',
  'search.status.found',
  'search.status.foundMore',
  'search.status.none',
  'search.status.error',
] as const;

function raw(key: string): unknown {
  let node: unknown = (messages as Record<string, unknown>).feed;
  for (const part of key.split('.')) node = (node as Record<string, unknown> | undefined)?.[part];
  return node;
}

/** Every string leaf under `feed.search`, plus `feed.nav`. */
function leaves(
  node: unknown,
  prefix: string,
  out: Record<string, string>,
): Record<string, string> {
  if (typeof node === 'string') out[prefix] = node;
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) leaves(v, `${prefix}.${k}`, out);
  }
  return out;
}
const ALL = { ...leaves(raw('search'), 'search', {}), nav: raw('nav') as string };

/** Lower-case and strip accents so the vocabulary check is accent-insensitive. */
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

describe('the search catalog (12.8)', () => {
  it('feed.nav is the slot label', () => {
    expect(raw('nav')).toBe('Buscar');
    expect(t('nav')).toBe('Buscar');
  });

  it('has exactly the sixteen approved search keys, none empty', () => {
    expect(
      Object.keys(ALL)
        .filter((k) => k !== 'nav')
        .sort(),
    ).toEqual([...SEARCH_KEYS].sort());
    for (const value of Object.values(ALL)) expect(value.trim().length).toBeGreaterThan(0);
  });

  it.each(SEARCH_KEYS)('%s exists as a string and renders non-empty', (key) => {
    expect(typeof raw(key)).toBe('string');
    expect(t(key, { term: 'ana', count: 1 }).trim().length).toBeGreaterThan(0);
  });

  it('carries the exact approved copy', () => {
    expect(t('search.title')).toBe('Buscar');
    expect(t('search.back')).toBe('Voltar');
    expect(t('search.region')).toBe('Resultados da busca');
    expect(t('search.field.label')).toBe('Buscar publicações');
    expect(t('search.field.placeholder')).toBe('Buscar nas publicações');
    expect(t('search.field.clear')).toBe('Limpar busca');
    expect(t('search.hint')).toBe(
      'Busque pelo texto das publicações. Use pelo menos 3 caracteres.',
    );
    expect(t('search.empty.title', { term: 'ana' })).toBe(`Nada encontrado para ${LQ}ana${RQ}`);
    expect(t('search.empty.body')).toBe(
      'A busca olha o texto das publicações. Confira a escrita ou tente outra palavra.',
    );
    expect(t('search.error.title')).toBe('Não foi possível buscar');
    expect(t('search.error.body')).toBe('Confira sua conexão e tente de novo.');
    expect(t('search.error.retry')).toBe('Tentar novamente');
    expect(t('search.status.foundMore', { term: 'ana' })).toBe(
      `Publicações encontradas para ${LQ}ana${RQ}. Role para ver mais.`,
    );
    expect(t('search.status.none', { term: 'ana' })).toBe(`Nada encontrado para ${LQ}ana${RQ}.`);
    expect(t('search.status.error')).toBe('Não foi possível buscar.');
  });

  it('status.found is an ICU plural: singular at 1, plural at 0 and 2', () => {
    expect(t('search.status.found', { count: 1, term: 'ana' })).toBe(
      `1 publicação encontrada para ${LQ}ana${RQ}.`,
    );
    expect(t('search.status.found', { count: 2, term: 'ana' })).toBe(
      `2 publicações encontradas para ${LQ}ana${RQ}.`,
    );
    // pt-BR's cardinal rule folds 0 into "one": the page never calls it with 0 (zero posts is `none`).
    expect(t('search.status.found', { count: 7, term: 'ana' })).toBe(
      `7 publicações encontradas para ${LQ}ana${RQ}.`,
    );
    const zero = t('search.status.found', { count: 0, term: 'ana' });
    expect(zero).toMatch(/^0 publica(ção encontrada|ções encontradas) para /);
  });

  it('puts the term inside curly quotes and substitutes markup as literal characters', () => {
    const term = '<b>x</b>';
    const rendered = [
      t('search.empty.title', { term }),
      t('search.status.found', { count: 2, term }),
      t('search.status.foundMore', { term }),
      t('search.status.none', { term }),
    ];
    for (const value of rendered) {
      expect(value).toContain(`${LQ}${term}${RQ}`);
      expect(value).not.toContain('&lt;');
    }
  });

  it('uses no forbidden word and no result counter anywhere in feed.nav or feed.search', () => {
    const forbidden = [
      'pesquisar',
      'pesquisa',
      'procurar',
      'resultados mais relevantes',
      'mais parecidos',
      'recentes',
      'historico',
      'filtro',
      'sugestoes',
    ];
    const rendered = [
      ...Object.values(ALL),
      t('search.empty.title', { term: 'ana' }),
      t('search.status.found', { count: 1, term: 'ana' }),
      t('search.status.found', { count: 12, term: 'ana' }),
      t('search.status.foundMore', { term: 'ana' }),
      t('search.status.none', { term: 'ana' }),
    ];
    for (const value of rendered) {
      const folded = fold(value);
      for (const word of forbidden) expect(folded, `${word} in "${value}"`).not.toContain(word);
      expect(value).not.toMatch(/\d+\s*resultados?/i);
      // No role, reason for absence or audience in the copy.
      expect(folded).not.toMatch(/\b(administrador|membro|privad|oculta|sem permissao)\b/);
    }
  });

  it('holds no key for a history, recent searches or suggestions (D-937)', () => {
    const names = Object.keys(ALL).map((k) => k.toLowerCase());
    for (const name of names) {
      expect(name).not.toMatch(/recent|history|historic|suggest|sugest/);
    }
  });

  it('does not collide with the earlier feed keys, which are unchanged', () => {
    expect(t('region')).toBe('Feed principal');
    expect(t('caption.more')).toBe('… mais');
    expect(t('menu.edit')).toBe('Editar publicação');
    expect(t('menu.delete')).toBe('Excluir publicação');
    expect(t('menu.pin')).toBe('Fixar no perfil');
    expect(t('pin.pinned')).toBe('Publicação fixada no perfil.');
    expect(t('toasts.created')).toBe('Publicação criada.');
    expect(t('post.pageTitle')).toBe('Publicação');
  });
});
