import JSZip from 'jszip';
import type { AppData, ManicurePhotos } from '@nagellacke/core';
import { authedFetch, uploadPhoto } from './photos';

/**
 * The collection as one ZIP file: `data.json` plus the photos under `photos/`. Written by
 * Settings → Daten and by the moving notice, read by the import in Settings.
 */

function mimeTypeFromFilename(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase();
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  return 'image/jpeg';
}

function collectPhotoFilenames(data: AppData): string[] {
  const names = new Set<string>();
  for (const p of data.polishes) if (p.photo) names.add(p.photo);
  for (const s of data.stickers) if (s.photo) names.add(s.photo);
  for (const m of data.manicures) {
    if (m.photo) names.add(m.photo);
    if (m.photos) {
      const { fingerRight, fingerLeft, thumbRight, thumbLeft } = m.photos;
      if (fingerRight) names.add(fingerRight);
      if (fingerLeft) names.add(fingerLeft);
      if (thumbRight) names.add(thumbRight);
      if (thumbLeft) names.add(thumbLeft);
    }
  }
  return [...names];
}

function remapPhotoRefs(data: AppData, map: Map<string, string>): AppData {
  const remapStr = (name: string | undefined): string | undefined =>
    name ? (map.get(name) ?? name) : name;
  const remapNullable = (name: string | null | undefined): string | null | undefined =>
    name ? (map.get(name) ?? name) : name;

  return {
    ...data,
    polishes: data.polishes.map((p) => ({ ...p, photo: remapStr(p.photo) })),
    stickers: data.stickers.map((s) => ({ ...s, photo: remapStr(s.photo) })),
    manicures: data.manicures.map((m) => ({
      ...m,
      photo: remapStr(m.photo),
      photos: m.photos
        ? ({
            fingerRight: remapNullable(m.photos.fingerRight),
            fingerLeft:  remapNullable(m.photos.fingerLeft),
            thumbRight:  remapNullable(m.photos.thumbRight),
            thumbLeft:   remapNullable(m.photos.thumbLeft),
          } satisfies ManicurePhotos)
        : undefined,
    })),
  };
}

/** A collection from JSON text. A missing or malformed list becomes an empty one; broken JSON throws. */
export function parseCollection(json: string): AppData {
  const raw = JSON.parse(json) as Partial<AppData>;
  return {
    polishes:   Array.isArray(raw.polishes)   ? raw.polishes   : [],
    customCats: Array.isArray(raw.customCats) ? raw.customCats : [],
    manicures:  Array.isArray(raw.manicures)  ? raw.manicures  : [],
    stickers:   Array.isArray(raw.stickers)   ? raw.stickers   : [],
  };
}

/** Builds the ZIP. A photo that cannot be fetched is counted in `skipped`, the rest is still exported. */
export async function buildBackup(data: AppData): Promise<{ blob: Blob; skipped: number }> {
  const zip = new JSZip();
  zip.file('data.json', JSON.stringify(data, null, 2));
  let skipped = 0;
  for (const filename of collectPhotoFilenames(data)) {
    try {
      // authedFetch, not fetch: /photos/* requires a credential since #269,
      // and a header is the right one here (this isn't an <img> tag).
      const res = await authedFetch(`/photos/${encodeURIComponent(filename)}`);
      if (!res.ok) { skipped++; continue; }
      zip.folder('photos')!.file(filename, await res.arrayBuffer());
    } catch {
      skipped++;
    }
  }
  return { blob: await zip.generateAsync({ type: 'blob' }), skipped };
}

/** Builds the ZIP and hands it to the browser as a download. */
export async function downloadBackup(data: AppData): Promise<{ filename: string; skipped: number }> {
  const { blob, skipped } = await buildBackup(data);
  const filename = `nagellacke-export-${new Date().toISOString().slice(0, 10)}.zip`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  // Not at once: a browser that starts the download late would find the URL already gone.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return { filename, skipped };
}

/**
 * Reads a ZIP written by buildBackup() and uploads its photos, which get new names on this server;
 * the returned collection refers to those. Null when `data.json` is missing, throws on a file that
 * is no ZIP. A photo that cannot be uploaded keeps its old name and is counted in `photosFailed`.
 */
export async function readBackup(file: Blob): Promise<{ data: AppData; photos: number; photosFailed: number } | null> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const jsonEntry = zip.file('data.json');
  if (!jsonEntry) return null;
  const data = parseCollection(await jsonEntry.async('string'));

  const renamed = new Map<string, string>();
  let photosFailed = 0;
  for (const [path, entry] of Object.entries(zip.files)) {
    if (entry.dir || !path.startsWith('photos/')) continue;
    const oldFilename = path.slice('photos/'.length);
    if (!oldFilename) continue;
    try {
      const content = await entry.async('arraybuffer');
      renamed.set(oldFilename, await uploadPhoto(new File([content], oldFilename, { type: mimeTypeFromFilename(oldFilename) })));
    } catch {
      photosFailed++;
    }
  }
  return { data: renamed.size > 0 ? remapPhotoRefs(data, renamed) : data, photos: renamed.size, photosFailed };
}
