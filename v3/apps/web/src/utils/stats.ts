import { FINISH_OPTIONS, hexToHue, STATUS_OPTIONS } from '@nagellacke/core';
import type { AppData, Polish } from '@nagellacke/core';

export interface StatsBar {
  label: string;
  icon?: string;
  value: number;
}

export interface Stats {
  owned: number;
  stickers: number;
  manicures: number;
  /** Owned polishes ordered by hue, for the palette. */
  palette: Polish[];
  byFinish: StatsBar[];
  /** Counts every polish, owned or not. */
  byStatus: StatsBar[];
  /** The ten most frequent brands. */
  byBrand: StatsBar[];
  /** Sum the status bars are measured against; the other charts use `owned`. */
  total: number;
  topRated: Polish[];
}

function count(values: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return counts;
}

const notDeleted = <T extends { deletedAt?: number }>(items: T[]): T[] => items.filter((i) => !i.deletedAt);

/** The figures of the statistics page, without any framework. */
export function collectStats({ polishes, stickers, manicures }: AppData): Stats {
  const active = notDeleted(polishes);
  const owned = active.filter((p) => p.status === 'ok');
  const finishes = count(owned.flatMap((p) => p.finish));
  const statuses = count(active.map((p) => p.status));
  const brands = count(owned.map((p) => p.brand || 'Unbekannt'));

  return {
    owned: owned.length,
    stickers: notDeleted(stickers).length,
    manicures: notDeleted(manicures).length,
    palette: [...owned].sort((a, b) => hexToHue(a.color) - hexToHue(b.color)),
    byFinish: FINISH_OPTIONS.map((o) => ({ label: o.label, icon: o.icon, value: finishes.get(o.value) ?? 0 }))
      .filter((b) => b.value > 0),
    byStatus: STATUS_OPTIONS.map((o) => ({ label: o.label, value: statuses.get(o.value) ?? 0 }))
      .filter((b) => b.value > 0),
    byBrand: [...brands].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value).slice(0, 10),
    total: active.length,
    topRated: owned.filter((p) => (p.rating ?? 0) > 0).sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0)).slice(0, 5),
  };
}
