import { describe, expect, it } from 'vitest';
import type { AppData, Polish } from '@nagellacke/core';
import { collectStats } from './stats';

let id = 0;
const polish = (p: Partial<Polish>): Polish => ({
  id: String(id++), name: 'Lack', brand: 'OPI', num: '', color: '#ff0000', finish: ['Classic'], status: 'ok',
  createdAt: 0, updatedAt: 0, ...p,
});
const data = (polishes: Polish[], rest: Partial<AppData> = {}): AppData =>
  ({ polishes, customCats: [], manicures: [], stickers: [], ...rest });

describe('collectStats', () => {
  it('counts what is owned and ignores deleted entries', () => {
    const base = { createdAt: 0, updatedAt: 0 };
    const stats = collectStats(data(
      [polish({}), polish({ status: 'wish' }), polish({ deletedAt: 1 })],
      {
        manicures: [{ ...base, id: 'a', date: '2026-01-01' }, { ...base, id: 'b', date: '2026-01-01', deletedAt: 1 }],
        stickers: [{ ...base, id: 'c', name: 'S', type: 'full', status: 'ok', deletedAt: 1 }],
      },
    ));
    expect(stats).toMatchObject({ owned: 1, total: 2, manicures: 1, stickers: 0 });
    expect(stats.byStatus).toEqual([{ label: 'Vorhanden', value: 1 }, { label: 'Wunschliste', value: 1 }]);
  });

  it('counts a polish under each of its finishes and leaves out unused ones', () => {
    const stats = collectStats(data([polish({ finish: ['Glitter', 'Classic'] }), polish({}), polish({ status: 'gone', finish: ['Neon'] })]));
    expect(stats.byFinish).toEqual([{ label: 'Classic', icon: '●', value: 2 }, { label: 'Glitter', icon: '✦', value: 1 }]);
  });

  it('lists the ten most frequent brands, a missing one as "Unbekannt"', () => {
    const stats = collectStats(data([
      ...Array.from({ length: 12 }, (_, i) => polish({ brand: `Marke ${i}` })), polish({ brand: '' }), polish({ brand: '' }),
    ]));
    expect(stats.byBrand).toHaveLength(10);
    expect(stats.byBrand[0]).toEqual({ label: 'Unbekannt', value: 2 });
  });

  it('orders the palette by hue and the best rated by stars, at most five', () => {
    const stats = collectStats(data([
      polish({ name: 'blau', color: '#0000ff', rating: 1 }), polish({ name: 'rot', rating: 5 }),
      polish({ name: 'gelb', color: '#ffff00' }), ...[2, 3, 4, 2].map((rating) => polish({ name: `r${rating}`, color: '#00ff00', rating })),
    ]));
    expect(stats.palette.map((p) => p.name)).toEqual(['rot', 'gelb', 'r2', 'r3', 'r4', 'r2', 'blau']);
    expect(stats.topRated.map((p) => p.rating)).toEqual([5, 4, 3, 2, 2]);
  });
});
