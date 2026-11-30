import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { loadMessages } from './messages';

/**
 * 12.6 (GRID-26, UI-D-901, UI-D-908): the `profile.grid.*` catalog the publications grid reads. The pt-BR
 * catalog is the only source of copy, so this pins that every key the section, the client and the tile
 * name read exists and renders non-empty with a REAL translator, the exact UI-SPEC copy, the plural and
 * select forms, and that nothing the profile catalog held before this phase was removed or changed.
 */

const root = process.cwd();
const messages = loadMessages(join(root, 'messages', 'pt-BR'));
type Translate = (key: string, values?: Record<string, unknown>) => string;
const t = createTranslator({
  locale: 'pt-BR',
  messages,
  namespace: 'profile',
}) as unknown as Translate;

function raw(key: string): unknown {
  let node: unknown = (messages as Record<string, unknown>).profile;
  for (const part of key.split('.')) node = (node as Record<string, unknown> | undefined)?.[part];
  return node;
}

function leaves(node: unknown, prefix = ''): string[] {
  if (typeof node !== 'object' || node === null) return [prefix];
  return Object.entries(node).flatMap(([key, value]) =>
    leaves(value, prefix === '' ? key : `${prefix}.${key}`),
  );
}

/** Every `grid.*` key literal a source file reads through the `profile` translator. */
function keysRead(file: string): string[] {
  const source = readFileSync(join(root, file), 'utf8');
  return [
    ...new Set([...source.matchAll(/'(grid\.[A-Za-z0-9.]+)'/g)].map((match) => match[1] as string)),
  ];
}

const SOURCES = [
  'components/profile/ProfileGridSection.tsx',
  'components/profile/ProfileGridClient.tsx',
  'lib/profile-grid-view.ts',
];

/** The leaf keys of the `profile` namespace at the start of Phase 12.6 plan 09 (a subset check: additions are free). */
const BEFORE = `
title
actions.edit
actions.settings
sections.events
sections.communities
sections.seeAllEvents
sections.seeAllEventsLabel
sections.seeAllCommunities
sections.seeAllCommunitiesLabel
completeness.title
completeness.progress
completeness.percent
completeness.items.photo
completeness.items.bio
completeness.items.instagram
completeness.state.done
completeness.state.missing
completeness.cta
activity.title
activity.period
activity.presencePeriod
activity.vsLastWeek
activity.usage.title
activity.usage.average
activity.engagement.title
activity.engagement.likes
activity.engagement.comments
activity.engagement.saves
activity.engagement.shares
activity.seen.title
activity.seen.posts
activity.seen.stories
activity.seen.videos
activity.seen.videoTime
activity.communities.title
activity.communities.empty
activity.presence.title
activity.presence.attendance
activity.presence.attendanceOf
activity.presence.streak
activity.presence.streakUnit
activity.presence.noEvents
communities.emptyTitle
communities.emptyBody
communities.explore
sectionErrors.title
sectionErrors.events
sectionErrors.communities
sectionErrors.activity
sectionErrors.retry
edit.title
edit.back
edit.photo.change
edit.photo.remove
edit.photo.helper
edit.photo.dropzone
edit.name.label
edit.name.placeholder
edit.instagram.label
edit.instagram.placeholder
edit.instagram.hint
edit.bio.label
edit.bio.placeholder
edit.adminIcon.label
edit.adminIcon.hint
edit.adminIcon.names.crown
edit.adminIcon.names.star
edit.adminIcon.names.gem
edit.adminIcon.names.seal
edit.adminIcon.names.shield
edit.adminIcon.names.trophy
edit.adminIcon.names.medal
edit.adminIcon.names.bolt
edit.adminIcon.names.flame
edit.adminIcon.names.heart
edit.save
edit.saving
confirm.removePhoto.title
confirm.removePhoto.body
confirm.removePhoto.confirm
confirm.removePhoto.cancel
toasts.saved
toasts.photoUpdated
toasts.photoRemoved
nudge.title
nudge.body
nudge.action
nudge.dismiss
grid.title
grid.loading
errors.title
errors.generic
errors.retry
errors.nameRequired
errors.nameTooLong
errors.bioTooLong
errors.bioTooLongWithInstagram
errors.bioInstagramLine
errors.instagramInvalid
`
  .trim()
  .split(/\s+/);

describe('the profile.grid catalog', () => {
  it('every grid key the section, the client and the tile name read exists and is non-empty', () => {
    for (const file of SOURCES) {
      const keys = keysRead(file);
      expect(keys.length, file).toBeGreaterThan(0);
      for (const key of keys) {
        const value = raw(key);
        expect(typeof value, `${file}: profile.${key}`).toBe('string');
        expect((value as string).trim().length, `profile.${key}`).toBeGreaterThan(0);
      }
    }
  });

  it('every leaf under profile.grid is a non-empty string with balanced ICU braces', () => {
    const grid = raw('grid');
    const keys = leaves(grid);
    // 19 at Phase 12.6, plus the two pinned tile names of Phase 12.7 (namePinned, nameWithCaptionPinned).
    expect(keys.length).toBe(21);
    for (const key of keys) {
      const value = raw(`grid.${key}`) as string;
      expect(typeof value, key).toBe('string');
      expect(value.trim().length, key).toBeGreaterThan(0);
      expect(value.split('{').length, key).toBe(value.split('}').length);
    }
  });

  it('the exact copy of the UI-SPEC', () => {
    expect(t('grid.title')).toBe('Publicações');
    expect(t('grid.loading')).toBe('Carregando publicações');
    expect(t('grid.tile.processing')).toBe('Processando');
    expect(t('grid.tile.failed')).toBe('Falha no vídeo');
    expect(t('grid.errors.first')).toBe('Não foi possível carregar as publicações.');
    expect(t('grid.errors.more')).toBe('Não foi possível carregar mais publicações.');
    expect(t('grid.errors.retry')).toBe('Tentar novamente');
    expect(t('grid.empty.own.title')).toBe('Você ainda não publicou');
    expect(t('grid.empty.own.bodyMember')).toBe(
      'As publicações que você fizer em Explorar aparecem aqui.',
    );
    expect(t('grid.empty.own.ctaMember')).toBe('Ir para Explorar');
    expect(t('grid.empty.own.bodyAdmin')).toBe(
      'As publicações que você fizer no Início aparecem aqui.',
    );
    expect(t('grid.empty.own.ctaAdmin')).toBe('Ir para o Início');
    expect(t('grid.empty.own.bodyNoCreate')).toBe('As suas publicações aparecem aqui.');
    expect(t('grid.empty.visitor.title')).toBe('Nenhuma publicação ainda');
    expect(t('grid.empty.visitor.body', { name: 'Helena' })).toBe(
      'Quando Helena publicar, as publicações aparecem aqui.',
    );
  });

  it('grid.loadedMore flips at one', () => {
    expect(t('grid.loadedMore', { count: 1 })).toBe('Mais 1 publicação carregada.');
    expect(t('grid.loadedMore', { count: 2 })).toBe('Mais 2 publicações carregadas.');
    expect(t('grid.loadedMore', { count: 24 })).toBe('Mais 24 publicações carregadas.');
  });

  it('grid.tile.kind resolves each of the eight kinds and falls to the generic word', () => {
    const words: Record<string, string> = {
      photo: 'foto',
      carousel: 'carrossel de fotos',
      video: 'vídeo',
      text: 'texto',
      link: 'link',
      file: 'arquivo',
      processing: 'vídeo em processamento',
      failed: 'vídeo com falha',
    };
    for (const [kind, word] of Object.entries(words)) {
      expect(t('grid.tile.kind', { kind }), kind).toBe(word);
    }
    expect(t('grid.tile.kind', { kind: 'reel' })).toBe('publicação');
    expect(t('grid.tile.name', { name: 'Helena', kind: 'foto' })).toBe(
      'Publicação de Helena, foto',
    );
    expect(t('grid.tile.nameWithCaption', { name: 'Helena', kind: 'texto', excerpt: 'Oi' })).toBe(
      'Publicação de Helena, texto: Oi',
    );
    // 12.7 (D-919): the pinned wordings; "fixada" is the UI-SPEC's only word for it.
    expect(t('grid.tile.namePinned', { name: 'Helena', kind: 'foto' })).toBe(
      'Publicação de Helena, foto, fixada',
    );
    expect(
      t('grid.tile.nameWithCaptionPinned', { name: 'Helena', kind: 'texto', excerpt: 'Oi' }),
    ).toBe('Publicação de Helena, texto, fixada: Oi');
  });

  it('no key the profile catalog held before this plan was removed, and the two grid keys are unchanged', () => {
    const now = new Set(leaves((messages as Record<string, unknown>).profile));
    for (const key of BEFORE) expect(now.has(key), key).toBe(true);
    expect(t('grid.title')).toBe('Publicações');
    expect(t('grid.loading')).toBe('Carregando publicações');
  });
});
