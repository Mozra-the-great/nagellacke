import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import MainNav from './MainNav';
import type { NavItem, Tab } from './MainNav';

const ITEMS: NavItem[] = [
  { id: 'collection', label: '◈ Nagellack' },
  { id: 'stickers', label: '◈ Sticker' },
  { id: 'diary', label: '◈ Tagebuch' },
  { id: 'cart', label: '◈ Einkaufswagen' },
  { id: 'stats', label: '◈ Statistiken' },
  { id: 'settings', label: '◈ Mehr' },
  { id: 'admin', label: '◈ Admin' },
];

const noop = () => {};

function render(current: Tab | null, syncError: string | null = null): string {
  return renderToStaticMarkup(createElement(MainNav, { items: ITEMS, current, onSelect: noop, syncError }));
}

/** The buttons in source order, each with its label and its aria-current value. */
function buttons(html: string): { label: string; current: string | null }[] {
  return [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(([, attrs, inner]) => ({
    label: /data-label="([^"]*)"/.exec(inner)?.[1] ?? '',
    current: /aria-current="([^"]*)"/.exec(attrs)?.[1] ?? null,
  }));
}

describe('MainNav (#527)', () => {
  it('marks exactly the current section with aria-current="page"', () => {
    for (const { id, label } of ITEMS) {
      const marked = buttons(render(id)).filter((b) => b.current !== null);
      expect(marked).toEqual([{ label, current: 'page' }]);
    }
  });

  it('marks no button while a standalone page replaces the sections', () => {
    const all = buttons(render(null));
    expect(all).toHaveLength(ITEMS.length);
    expect(all.every((b) => b.current === null)).toBe(true);
  });

  it('is a labelled navigation landmark of plain buttons, not a tab widget', () => {
    const html = render('stats');
    expect(html).toMatch(/^<nav [^>]*aria-label="Hauptnavigation"/);
    expect(html).not.toMatch(/role="tab|aria-selected|aria-pressed/);
    expect(buttons(html).map((b) => b.label)).toEqual(ITEMS.map((i) => i.label));
    expect([...html.matchAll(/<button type="button"/g)]).toHaveLength(ITEMS.length);
  });

  it('names the sync-error dot on the settings button only when there is an error', () => {
    expect(render('collection')).not.toContain('Sync-Fehler');
    const html = render('collection', 'offline');
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Sync-Fehler"');
    expect(html).toContain('title="Sync-Fehler: offline"');
  });
});
