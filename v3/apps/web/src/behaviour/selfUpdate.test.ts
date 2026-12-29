// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/dom';
import {
  ACCESS, account, button, closePage, eventually, hasSection, openPage, openSection, settle, SIGNED_IN_BEFORE, waitForCall,
} from './harness';
import type { Answer, Routes, RunningApp } from './harness';

const CHECK = 'GET /api/update/check';
const APPLY = 'POST /api/update/apply';
const STATUS = 'GET /api/update/status';
const KEY = 'api-key-1';

const available = { current: '3.7.0', latestVersion: '3.8.0', updateAvailable: true, selfUpdate: 'supported' };
const progress = (phase: string, more: Record<string, unknown> = {}): Answer => ({ json: {
  version: phase === 'success' ? '3.8.0' : '3.7.0',
  update: { phase, step: 'Web-App bauen', stepIndex: 6, totalSteps: 8, startedAt: 1, updatedAt: 1, ...more },
} });

// Only the polling interval is under the test's control; everything else runs for real.
beforeEach(() => { vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }); });
afterEach(closePage);

async function nextPoll(): Promise<void> {
  await vi.advanceTimersByTimeAsync(5_000);
  await settle();
}

/** Both places that offer the update; they differ in the credential and in how they confirm. */
const places = [
  {
    name: 'Admin',
    open: async (routes: Routes): Promise<RunningApp> => {
      const page = await openPage({
        routes: { ...account('admin'), [STATUS]: { json: { version: '3.7.0', update: null } }, ...routes }, storage: SIGNED_IN_BEFORE,
      });
      await eventually(() => expect(hasSection('Admin')).toBe(true));
      await openSection(page.user, 'Admin');
      await waitForCall(page.server, STATUS);
      return page;
    },
    confirm: async ({ user }: RunningApp) => {
      const yes = await button('Ja, installieren');
      expect((yes as HTMLButtonElement).disabled).toBe(true);
      await user.type(yes.parentElement!.querySelector('input[type=password]')!, 'geheim-genug');
      await user.click(yes);
    },
    credential: { header: 'authorization', value: `Bearer ${ACCESS}`, body: { password: 'geheim-genug' } },
  },
  {
    name: 'Mehr',
    open: async (routes: Routes): Promise<RunningApp> => {
      const page = await openPage({ routes: { ...account(), ...routes }, storage: { nagellacke_v3_apikey: KEY } });
      await openSection(page.user, 'Mehr');
      return page;
    },
    confirm: async ({ user }: RunningApp) => { await user.click(await button('Ja, installieren')); },
    credential: { header: 'x-api-key', value: KEY, body: {} },
  },
];

describe.each(places)('self-update under "$name" (#335, #340)', ({ open, confirm, credential }) => {
  const install = async (routes: Routes) => {
    const page = await open({ [CHECK]: { json: available }, [APPLY]: { json: { ok: true } }, ...routes });
    await page.user.click(await button('Update prüfen'));
    await page.user.click(await button('Update installieren'));
    expect(page.server.to(APPLY)).toHaveLength(0);
    await confirm(page);
    await waitForCall(page.server, APPLY);
    return page;
  };

  it('follows the update across the restart until it is done, then stops asking', async () => {
    const { server } = await install({});
    const apply = server.to(APPLY)[0];
    expect(apply.headers[credential.header]).toBe(credential.value);
    expect(apply.body).toEqual(credential.body);
    expect(await screen.findByText('Update gestartet…')).toBeTruthy();

    server.set({ [STATUS]: progress('running') });
    await nextPoll();
    expect(await screen.findByText('Update läuft — Schritt 7/8: Web-App bauen')).toBeTruthy();

    // The restart: no connection for a while is expected, not an error.
    server.set({ [STATUS]: () => { throw new TypeError('Failed to fetch'); } });
    await nextPoll();
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
    expect(screen.getByText(/Update läuft/)).toBeTruthy();

    server.set({ [STATUS]: progress('success') });
    await nextPoll();
    expect(await screen.findByText(/^Update (auf Version 3\.8\.0 )?abgeschlossen/)).toBeTruthy();
    const asked = server.to(STATUS).length;
    await nextPoll();
    expect(server.to(STATUS)).toHaveLength(asked);
  });

  it('names the step that failed', async () => {
    const { server } = await install({});
    await screen.findByText('Update gestartet…');
    server.set({ [STATUS]: progress('failed', { error: 'tsup: not found' }) });
    await nextPoll();
    expect(await screen.findByText('Web-App bauen: tsup: not found')).toBeTruthy();
    expect(screen.queryByText(/Update läuft|gestartet/)).toBeNull();
  });

  it('shows a refused start as an error, not as a started update', async () => {
    const { server } = await install({ [APPLY]: { status: 429, json: { error: 'Zu viele Versuche' } } });
    expect(await screen.findByText('Zu viele Versuche')).toBeTruthy();
    expect(screen.queryByText(/Update gestartet|Update läuft/)).toBeNull();
    const asked = server.to(STATUS).length;
    await nextPoll();
    expect(server.to(STATUS)).toHaveLength(asked);
  });

  it('offers no button where the installation cannot update itself, and says why', async () => {
    const reason = 'Updates laufen über das Container-Image.';
    const { user } = await open({ [CHECK]: { json: { ...available, selfUpdate: 'unsupported', selfUpdateReason: reason } } });
    await user.click(await button('Update prüfen'));
    expect(await screen.findByText(reason)).toBeTruthy();
    expect(screen.getByText(/3\.8\.0 verfügbar/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Update installieren' })).toBeNull();
  });
});

describe('an update that ended while nobody was looking (#335)', () => {
  it('is still reported when the admin page opens', async () => {
    await places[0].open({ [STATUS]: progress('failed', { error: 'kein Speicherplatz' }) });
    expect(await screen.findByText(/Letzter Update-Versuch fehlgeschlagen — Web-App bauen: kein Speicherplatz/)).toBeTruthy();
  });

  it('is picked up while it still runs', async () => {
    const { server } = await places[0].open({ [STATUS]: progress('running') });
    expect(await screen.findByText(/Schritt 7\/8/)).toBeTruthy();
    server.set({ [STATUS]: progress('success') });
    await nextPoll();
    expect(await screen.findByText(/abgeschlossen/)).toBeTruthy();
  });
});
