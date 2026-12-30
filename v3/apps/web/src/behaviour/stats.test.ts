// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { screen } from '@testing-library/dom';
import { account, closePage, collection, DATA_KEY, eventually, openPage, openSection, polish, SIGNED_IN_BEFORE } from './harness';

afterEach(closePage);

const text = () => document.body.textContent ?? '';

describe('statistics', () => {
  it('shows the figures of the own collection, without deleted entries', async () => {
    const { user } = await openPage({ storage: { [DATA_KEY]: collection(
      polish('a', { name: 'Mittel', brand: 'Essie', rating: 3 }),
      polish('b', { name: 'Liebling', brand: 'Essie', rating: 5 }),
      polish('c', { name: 'Wunsch', brand: 'Chanel', status: 'wish', rating: 4 }),
      polish('d', { name: 'Gelöscht', brand: 'Dior', rating: 5, deletedAt: 1 }),
    ) } });
    await openSection(user, 'Statistik');
    for (const name of ['Statistik', 'Farbpalette', 'Nach Finish', 'Nach Status', 'Top-Marken', 'Bestbewertet']) {
      expect(await screen.findByRole('heading', { name })).toBeTruthy();
    }
    expect(screen.getByText('Wunschliste')).toBeTruthy();
    expect(screen.queryByText('Chanel')).toBeNull();
    expect(screen.queryByText('Dior')).toBeNull();
    expect(screen.queryByText('Wunsch')).toBeNull();
    expect(screen.queryByText('Gelöscht')).toBeNull();
    // Best first.
    expect(text().lastIndexOf('Liebling')).toBeLessThan(text().lastIndexOf('Mittel'));
  });

  it('has no lists to show for an empty collection', async () => {
    const { user } = await openPage();
    await openSection(user, 'Statistik');
    expect(await screen.findByRole('heading', { name: 'Statistik' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Bestbewertet' })).toBeNull();
    expect(screen.queryByText('Vorhanden')).toBeNull();
  });

  it('follows what the sync brings in while the page is open', async () => {
    let deliver: () => void = () => {};
    const { user } = await openPage({
      storage: SIGNED_IN_BEFORE,
      routes: { ...account(), 'POST /api/sync': async () => {
        await new Promise<void>((resolve) => { deliver = resolve; });
        return { json: { data: collection(polish('a', { brand: 'Vom Server' })) } };
      } },
    });
    await openSection(user, 'Statistik');
    expect(await screen.findByRole('heading', { name: 'Statistik' })).toBeTruthy();
    expect(screen.queryByText('Vom Server')).toBeNull();
    await eventually(() => { deliver(); expect(screen.getByText('Vom Server')).toBeTruthy(); });
  });
});
