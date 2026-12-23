import { beforeEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { mergeData, type AppData } from '@nagellacke/core';
import { buildBackup, parseCollection, readBackup } from './backup';

/** Two servers: photos are fetched from the old one and uploaded to the new one, which renames them. */
const photos = vi.hoisted(() => ({ old: new Map<string, Uint8Array>(), uploaded: [] as { name: string; type: string; bytes: number[] }[], refuse: false }));
vi.mock('./photos', () => ({
  authedFetch: async (url: string) => {
    const bytes = photos.old.get(decodeURIComponent(url.replace('/photos/', '')));
    return bytes ? new Response(bytes.slice()) : new Response(null, { status: 401 });
  },
  uploadPhoto: async (file: File) => {
    if (photos.refuse) throw new Error('403');
    photos.uploaded.push({ name: file.name, type: file.type, bytes: [...new Uint8Array(await file.arrayBuffer())] });
    return `new-${file.name}`;
  },
}));

const EMPTY: AppData = { polishes: [], customCats: [], manicures: [], stickers: [] };

/** Every field of every type, umlauts and emoji, and one deleted entry. */
const full: AppData = {
  polishes: [
    { id: 'p1', name: 'Mondschein „Größe“ 💅', brand: 'Écrin', num: '007', color: '#aa00ff', finish: ['Glitter', 'Top Coat'], status: 'ok', count: 3, categories: ['c1'], notes: 'Zeile 1\nZeile 2', rating: 4.5, photo: 'a.jpg', createdAt: 1, updatedAt: 2 },
    { id: 'p2', name: 'Weg', brand: '', num: '', color: '#000000', finish: ['Classic'], status: 'gone', createdAt: 1, updatedAt: 5, deletedAt: 5 },
  ],
  customCats: [{ id: 'c1', label: 'Sommer', updatedAt: 1 }],
  manicures: [{
    id: 'm1', date: '2026-12-01', polishes: ['alt'], polishRefs: [{ id: 'p1', name: 'Mondschein', brand: 'Écrin', color: '#aa00ff' }],
    stickers: ['s'], stickerRefs: [{ id: 's1', name: 'Stern', colors: ['#fff000'] }], notes: 'x',
    photos: { fingerRight: 'b.png', fingerLeft: 'c.webp', thumbRight: 'd.jpg', thumbLeft: 'e.jpg' }, photo: 'f.jpg', createdAt: 1, updatedAt: 2,
  }],
  stickers: [{ id: 's1', name: 'Stern', brand: 'B', style: 'S', type: 'foil', colors: ['#fff000'], status: 'wish', rating: 2, notes: 'n', photo: 'g.jpg', createdAt: 1, updatedAt: 2 }],
};
const FILES = ['a.jpg', 'g.jpg', 'f.jpg', 'b.png', 'c.webp', 'd.jpg', 'e.jpg'];

beforeEach(() => {
  photos.old = new Map(FILES.map((name, i) => [name, new Uint8Array([i, 255, 0, 13, 10])]));
  photos.uploaded = [];
  photos.refuse = false;
});

describe('export and import', () => {
  it('carries every field and the exact bytes of every photo over', async () => {
    const { blob, skipped } = await buildBackup(full);
    expect(skipped).toBe(0);
    const backup = (await readBackup(blob))!;
    expect(backup).toMatchObject({ photos: 7, photosFailed: 0 });

    const expected = JSON.parse(JSON.stringify(full).replace(/"([a-g]\.(?:jpg|png|webp))"/g, '"new-$1"')) as AppData;
    expect(mergeData(EMPTY, backup.data)).toEqual(expected);
    expect(photos.uploaded).toHaveLength(7);
    for (const up of photos.uploaded) {
      expect(up.bytes).toEqual([...photos.old.get(up.name)!]);
      expect(up.type).toBe(up.name.endsWith('.png') ? 'image/png' : up.name.endsWith('.webp') ? 'image/webp' : 'image/jpeg');
    }
  });

  it('can be repeated: the newer state wins, nothing is doubled', async () => {
    const first = (await readBackup((await buildBackup(full)).blob))!.data;
    const edited: AppData = { ...full, polishes: [{ ...full.polishes[0], notes: 'neu', updatedAt: 9 }, full.polishes[1]] };
    const second = (await readBackup((await buildBackup(edited)).blob))!.data;
    const merged = mergeData(mergeData(EMPTY, first), second);
    expect(merged.polishes).toHaveLength(2);
    expect(merged.polishes[0].notes).toBe('neu');
    expect(merged.stickers).toHaveLength(1);
  });

  it('exports the rest when a photo is missing, and says how many', async () => {
    photos.old.delete('a.jpg');
    const { blob, skipped } = await buildBackup(full);
    expect(skipped).toBe(1);
    expect((await readBackup(blob))!.photos).toBe(6);
  });

  it('keeps the entries when the new server takes no photos', async () => {
    const { blob } = await buildBackup(full);
    photos.refuse = true;
    const backup = (await readBackup(blob))!;
    expect(backup).toMatchObject({ photos: 0, photosFailed: 7 });
    expect(backup.data).toEqual(full);
  });
});

describe('foreign files', () => {
  it('tells a ZIP without a collection from a file that is no ZIP', async () => {
    const zip = new JSZip();
    zip.file('other.txt', 'x');
    expect(await readBackup(await zip.generateAsync({ type: 'blob' }))).toBeNull();
    await expect(readBackup(new Blob(['no zip']))).rejects.toThrow();
  });

  it('replaces missing or malformed lists by empty ones', () => {
    expect(parseCollection('{"polishes":"x"}')).toEqual(EMPTY);
    expect(() => parseCollection('{')).toThrow();
  });
});
