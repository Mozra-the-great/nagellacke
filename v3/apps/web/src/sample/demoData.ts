import type { AppData, FinishType, Polish, PolishStatus } from '@nagellacke/core';

/** Invented collection for `sample.html?demo`, so the page can be judged without own data. */
const polishes: [name: string, brand: string, color: string, finish: FinishType[], status: PolishStatus, rating: number][] = [
  ['Rote Stunde', 'Essie', '#a3122a', ['Classic'], 'ok', 5],
  ['Kirschkern', 'OPI', '#6d0f1f', ['Classic'], 'ok', 4],
  ['Korallenriff', 'Essie', '#f26b5b', ['Jelly'], 'ok', 3],
  ['Mandarine', 'Catrice', '#f58a1f', ['Neon'], 'ok', 0],
  ['Goldstaub', 'Dior', '#c9a24a', ['Glitter', 'Shimmer'], 'ok', 5],
  ['Zitronenfalter', 'Barry M', '#f4e04d', ['Classic'], 'ok', 2],
  ['Moosbett', 'Alessandro', '#5f7a3a', ['Matte'], 'ok', 0],
  ['Tannengrün', 'OPI', '#1f4d3a', ['Classic'], 'ok', 4],
  ['Meerglas', 'Essie', '#7fd1c0', ['Satin'], 'ok', 0],
  ['Lagune', 'Catrice', '#1593a6', ['Metallic'], 'ok', 3],
  ['Himmelblau', 'OPI', '#8fc3ea', ['Classic'], 'ok', 0],
  ['Mitternacht', 'Chanel', '#1b2350', ['Shimmer'], 'ok', 5],
  ['Veilchen', 'Essie', '#7a5bb5', ['Holographic'], 'ok', 4],
  ['Lavendelfeld', 'Catrice', '#c3b1e1', ['Classic'], 'ok', 0],
  ['Pflaumenmus', 'Alessandro', '#5a1f4a', ['Satin'], 'ok', 0],
  ['Rosenholz', 'Essie', '#c98a90', ['Classic'], 'ok', 3],
  ['Zuckerwatte', 'OPI', '#f7c6d4', ['Jelly'], 'ok', 0],
  ['Schneeflocke', 'Essie', '#f8f6f0', ['Classic'], 'ok', 0],
  ['Rauch', 'Chanel', '#6f7278', ['Matte'], 'ok', 0],
  ['Lakritz', 'OPI', '#141214', ['Classic'], 'ok', 4],
  ['Spiegel', 'Barry M', '#b9bcc4', ['Chrome'], 'ok', 0],
  ['Polarlicht', 'Dance Legend', '#3fae8a', ['Duochrome', 'Magnetic'], 'ok', 5],
  ['Wüstensand', 'Dior', '#d8b48c', ['Classic'], 'wish', 0],
  ['Granatapfel', 'Chanel', '#8e1230', ['Shimmer'], 'wish', 0],
  ['Eukalyptus', 'Essie', '#9db8a0', ['Matte'], 'wish', 0],
  ['Klarlack', 'Essie', '#f1ece6', ['Top Coat'], 'empty', 0],
  ['Altrosa', 'Catrice', '#c78f95', ['Classic'], 'gone', 0],
];

const base = (id: string) => ({ id, createdAt: 0, updatedAt: 0 });

export const demoData: AppData = {
  polishes: polishes.map(([name, brand, color, finish, status, rating], i): Polish => ({
    ...base(`p${i}`), name, brand, num: '', color, finish, status, rating,
  })),
  customCats: [],
  manicures: Array.from({ length: 14 }, (_, i) => ({ ...base(`m${i}`), date: '2026-01-01' })),
  stickers: Array.from({ length: 8 }, (_, i) => ({ ...base(`s${i}`), name: `Sticker ${i + 1}`, type: 'accent', status: 'ok' })),
};
