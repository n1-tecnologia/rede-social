import { describe, expect, it } from 'vitest';
import {
  contentAnswer,
  contentHeatmap,
  contentPost,
} from '@/components/dashboard/owner-content-test-data';
import { bestHeatCell, CONTENT_MIN_SAMPLE, item48h, kindAverage48h } from './owner-content-rows';

/**
 * Conteúdo's fair comparisons (quick 261203-l82, D4, D8): a kind's average is its items' 48-hour
 * figure over the items that have one, with at least `CONTENT_MIN_SAMPLE`; a heatmap cell is the
 * best slot only with that many posts.
 */

describe('item48h and kindAverage48h (D4)', () => {
  it('item48h reads interactions48h, an absent key as not covered', () => {
    expect(item48h({ interactions48h: 7 })).toBe(7);
    expect(item48h({ interactions48h: null })).toBeNull();
    expect(item48h({})).toBeNull();
  });

  it('is null with fewer than 3 comparable items, whatever the null ones', () => {
    expect(CONTENT_MIN_SAMPLE).toBe(3);
    const answer = contentAnswer([
      contentPost(1, { kind: 'video', interactions48h: 10 }),
      contentPost(2, { kind: 'video', interactions48h: 4 }),
      contentPost(3, { kind: 'video', interactions48h: null }),
      contentPost(4, { kind: 'video', interactions48h: null }),
    ]);
    expect(kindAverage48h(answer, 'video')).toBeNull();
  });

  it('is the rounded mean of the comparable items of the kind, ignoring null and absent ones', () => {
    const { interactions48h: _absent, ...older } = contentPost(5, { kind: 'video', likes: 90 });
    const answer = contentAnswer([
      contentPost(1, { kind: 'video', interactions48h: 10 }),
      contentPost(2, { kind: 'video', interactions48h: 4 }),
      contentPost(3, { kind: 'video', interactions48h: 2 }),
      contentPost(4, { kind: 'video', interactions48h: null }),
      older,
      contentPost(6, { kind: 'photo', interactions48h: 100 }),
    ]);
    expect(kindAverage48h(answer, 'video')).toBe(5);
  });
});

describe('bestHeatCell (D8: at least 3 posts)', () => {
  it('ignores the cells with fewer than 3 posts', () => {
    const heatmap = contentHeatmap([
      { weekday: 'mon', fromHour: 6, posts: 2, interactions: 40 },
      { weekday: 'tue', fromHour: 12, posts: 3, interactions: 30 },
    ]);
    expect(bestHeatCell(heatmap)).toMatchObject({ weekday: 'tue', fromHour: 12 });
  });

  it('names no cell when every filled cell has fewer than 3 posts', () => {
    const heatmap = contentHeatmap([
      { weekday: 'mon', fromHour: 6, posts: 2, interactions: 40 },
      { weekday: 'sun', fromHour: 18, posts: 1, interactions: 9 },
    ]);
    expect(bestHeatCell(heatmap)).toBeUndefined();
  });
});
