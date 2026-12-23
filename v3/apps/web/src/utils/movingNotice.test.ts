import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppData } from '@nagellacke/core';
import { hasLiveData, isMovingNoticeCollapsed, movingNoticeApplies, movingPhase, movingTitle, readMovingNotice, setMovingNoticeCollapsed } from './movingNotice';

const notice = { url: 'https://new.example', date: '2027-02-15' };
const before = new Date(2027, 1, 14, 23, 59);
const onTheDay = new Date(2027, 1, 15, 0, 0);

describe('readMovingNotice', () => {
  it('reads what the server sends', () => {
    expect(readMovingNotice(notice)).toEqual(notice);
    expect(readMovingNotice({ url: 'https://new.example' })).toEqual({ url: 'https://new.example', date: null });
    expect(readMovingNotice({ url: 'https://new.example', date: 'soon' })).toEqual({ url: 'https://new.example', date: null });
  });

  it.each([undefined, null, {}, { url: 1 }, { url: 'new.example' }, { url: 'javascript:alert(1)' }])('shows nothing for %j', (raw) => {
    expect(readMovingNotice(raw)).toBeNull();
  });
});

describe('movingNoticeApplies', () => {
  it('is for the old address only', () => {
    expect(movingNoticeApplies(notice, 'https://old.example', '')).toBe(true);
    expect(movingNoticeApplies(notice, 'https://old.example', 'https://old.example')).toBe(true);
    expect(movingNoticeApplies(notice, 'https://new.example', '')).toBe(false);
  });

  it('stays away when the app is connected to a server elsewhere', () => {
    expect(movingNoticeApplies(notice, 'https://app.example', 'https://old.example')).toBe(false);
  });
});

describe('phase and title', () => {
  it('changes on the day of the move', () => {
    expect(movingPhase(notice, before)).toBe('upcoming');
    expect(movingTitle(notice, before)).toBe('Diese Seite zieht am 15. Februar 2027 um');
    expect(movingPhase(notice, onTheDay)).toBe('moved');
    expect(movingTitle(notice, onTheDay)).toBe('Diese Seite ist umgezogen');
  });

  it('works without a day', () => {
    expect(movingTitle({ ...notice, date: null }, before)).toBe('Diese Seite zieht um');
  });
});

describe('hasLiveData', () => {
  const empty: AppData = { polishes: [], customCats: [], manicures: [], stickers: [] };
  it('counts own categories, but no deleted entries', () => {
    expect(hasLiveData(empty)).toBe(false);
    expect(hasLiveData({ ...empty, customCats: [{ id: 'c', label: 'Sommer', updatedAt: 1, deletedAt: 1 }] })).toBe(false);
    expect(hasLiveData({ ...empty, customCats: [{ id: 'c', label: 'Sommer', updatedAt: 1 }] })).toBe(true);
  });
});

describe('collapsed state', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('is remembered until the day, the address or the phase changes', () => {
    expect(isMovingNoticeCollapsed(notice, before)).toBe(false);
    setMovingNoticeCollapsed(notice, true, before);
    expect(isMovingNoticeCollapsed(notice, before)).toBe(true);
    expect(isMovingNoticeCollapsed(notice, onTheDay)).toBe(false);
    expect(isMovingNoticeCollapsed({ ...notice, date: '2027-03-01' }, before)).toBe(false);
    expect(isMovingNoticeCollapsed({ ...notice, url: 'https://other.example' }, before)).toBe(false);
    setMovingNoticeCollapsed(notice, false, before);
    expect(isMovingNoticeCollapsed(notice, before)).toBe(false);
  });

  it('is simply open when the storage is blocked', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } });
    expect(() => setMovingNoticeCollapsed(notice, true, before)).not.toThrow();
    expect(isMovingNoticeCollapsed(notice, before)).toBe(false);
  });
});
