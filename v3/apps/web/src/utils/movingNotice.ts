import type { AppData } from '@nagellacke/core';

/** The server's announcement that it will be reached under another address. */
export interface MovingNotice {
  url: string;
  /** YYYY-MM-DD, null while the day is not fixed. */
  date: string | null;
}

/** From /api/instance-config. Checked again here: the address becomes a link, and any server may answer. */
export function readMovingNotice(raw: unknown): MovingNotice | null {
  const { url, date } = (raw ?? {}) as { url?: unknown; date?: unknown };
  if (typeof url !== 'string') return null;
  try {
    if (!['https:', 'http:'].includes(new URL(url).protocol)) return null;
  } catch {
    return null;
  }
  return { url, date: typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null };
}

/**
 * Whether this page is one that moves. Not on the new address, which the same server may already
 * answer, and not when the app is connected to a server elsewhere: then that server moves, not
 * this page.
 */
export function movingNoticeApplies(notice: MovingNotice, pageOrigin: string, serverBase: string): boolean {
  if (new URL(notice.url).origin === pageOrigin) return false;
  return serverBase === '' || new URL(serverBase, pageOrigin).origin === pageOrigin;
}

export type MovingPhase = 'undated' | 'upcoming' | 'moved';

/** `now` in the visitor's own timezone; the day of the move already counts as moved. */
export function movingPhase(notice: MovingNotice, now = new Date()): MovingPhase {
  if (!notice.date) return 'undated';
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  return today >= notice.date ? 'moved' : 'upcoming';
}

export function movingTitle(notice: MovingNotice, now = new Date()): string {
  const phase = movingPhase(notice, now);
  if (phase === 'moved') return 'Diese Seite ist umgezogen';
  if (phase === 'undated') return 'Diese Seite zieht um';
  const [year, month, day] = notice.date!.split('-').map(Number);
  return `Diese Seite zieht am ${new Date(year, month - 1, day).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })} um`;
}

/** Whether there is anything to take along. Unlike countLiveRecords() own categories count too. */
export function hasLiveData(data: AppData): boolean {
  return [data.polishes, data.stickers, data.manicures, data.customCats]
    .some((list) => Array.isArray(list) && list.some((r) => !r.deletedAt));
}

// ── Collapsed state ──────────────────────────────────────────────────────────

const HIDDEN_KEY = 'nagellacke_v3_moving_notice_hidden';

/** A new address, a new day or the move itself opens the notice again. */
function hiddenValue(notice: MovingNotice, now: Date): string {
  return [notice.url, notice.date ?? '', movingPhase(notice, now)].join('|');
}

export function isMovingNoticeCollapsed(notice: MovingNotice, now = new Date()): boolean {
  try { return localStorage.getItem(HIDDEN_KEY) === hiddenValue(notice, now); } catch { return false; }
}

export function setMovingNoticeCollapsed(notice: MovingNotice, collapsed: boolean, now = new Date()): void {
  try {
    if (collapsed) localStorage.setItem(HIDDEN_KEY, hiddenValue(notice, now));
    else localStorage.removeItem(HIDDEN_KEY);
  } catch { /* storage blocked: it is open again after the next load */ }
}
