// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { screen } from '@testing-library/dom';
import {
  account, button, closePage, collection, DATA_KEY, EMPTY, eventually, instanceConfig, logIn, mainNav, openPage,
  openServerSync, polish, reloadPage, settle, SIGNED_IN_BEFORE, waitForCall,
} from './harness';
import type { Answer, Routes } from './harness';

afterEach(closePage);

const publicServer = (): Routes => ({ ...account(), ...instanceConfig(true) });
const gate = () => screen.queryByRole('heading', { name: 'Anmelden oder Konto erstellen' });
const local = { [DATA_KEY]: collection(polish('a'), polish('b'), polish('weg', { deletedAt: Date.now() })) };
const ids = (body: Record<string, unknown>) => (body.data as { polishes: { id: string }[] }).polishes.map((p) => p.id);
const stored = () => (JSON.parse(localStorage.getItem(DATA_KEY)!) as { polishes: { id: string }[] }).polishes.map((p) => p.id);

describe('intro gate of a public instance (#324 S16)', () => {
  it('shows neither the app nor the gate until the server has answered', async () => {
    let answer: (a: Answer) => void = () => {};
    await openPage({ routes: {
      ...publicServer(), 'GET /api/instance-config': () => new Promise<Answer>((resolve) => { answer = resolve; }),
    } });
    await settle();
    expect(mainNav()).toBeNull();
    expect(gate()).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Nagellacke' })).toBeNull();

    answer(instanceConfig(true)['GET /api/instance-config'] as Answer);
    await eventually(() => expect(gate()).not.toBeNull());
    expect(mainNav()).toBeNull();
  });

  it('does not make anyone wait who has been here before', async () => {
    const never = { 'GET /api/instance-config': () => new Promise<Answer>(() => {}) };
    await openPage({ routes: { ...publicServer(), ...never }, storage: SIGNED_IN_BEFORE });
    await eventually(() => expect(mainNav()).not.toBeNull());
  });

  it.each<[string, Routes]>([
    ['a private instance', instanceConfig(false)],
    ['an older server without the route', {}],
    ['no server at all', { 'GET /api/instance-config': () => { throw new TypeError('offline'); } }],
  ])('stays away on %s', async (_name, routes) => {
    await openPage({ routes });
    await eventually(() => expect(mainNav()).not.toBeNull());
    expect(gate()).toBeNull();
  });

  it('leaves the legal pages readable', async () => {
    await openPage({ hash: '#/impressum', routes: {
      ...publicServer(), 'GET /api/legal': { json: { impressum: { title: 'Impressum', body: 'Text', updatedAt: 1 }, datenschutz: null } },
    } });
    expect(await screen.findByRole('heading', { name: 'Impressum' })).toBeTruthy();
    await settle();
    expect(gate()).toBeNull();
    expect(mainNav()).not.toBeNull();
  });

  it('remembers "Ohne Konto weiter" and offers the way back', async () => {
    const { user } = await openPage({ routes: publicServer() });
    await user.click(await button('Ohne Konto weiter'));
    await eventually(() => expect(mainNav()).not.toBeNull());

    const again = await reloadPage(publicServer());
    expect(await screen.findByText(/Du arbeitest ohne Konto/)).toBeTruthy();
    expect(gate()).toBeNull();
    await again.user.click(await button('Konto erstellen oder anmelden'));
    await eventually(() => expect(gate()).not.toBeNull());
  });
});

describe('taking a local collection into the account (#324 S16)', () => {
  const signInAtTheGate = async () => {
    const page = await openPage({ routes: publicServer(), storage: local });
    await logIn(page.user);
    return { ...page, dialog: await screen.findByRole('dialog', { name: /Lokale Sammlung/ }) };
  };

  it('asks first and syncs nothing until it is answered, also after a reload', async () => {
    const { user, server, dialog } = await signInAtTheGate();
    // Deleted records do not count.
    expect(dialog.textContent).toContain('2 Einträge');
    await user.keyboard('{Escape}');
    await settle();
    expect(screen.queryByRole('dialog', { name: /Lokale Sammlung/ })).not.toBeNull();
    expect(server.to('POST /api/sync')).toHaveLength(0);

    const again = await reloadPage(publicServer());
    expect(await screen.findByRole('dialog', { name: /Lokale Sammlung/ })).toBeTruthy();
    await waitForCall(again.server, 'POST /api/auth/refresh');
    await settle();
    expect(again.server.to('POST /api/sync')).toHaveLength(0);

    await again.user.click(await button('Übernehmen'));
    expect(ids((await waitForCall(again.server, 'POST /api/sync')).body)).toEqual(expect.arrayContaining(['a', 'b']));
    expect(screen.queryByRole('dialog', { name: /Lokale Sammlung/ })).toBeNull();

    // Answered for good: the next visit syncs at once.
    const later = await reloadPage(publicServer());
    await waitForCall(later.server, 'POST /api/sync');
    expect(screen.queryByRole('dialog', { name: /Lokale Sammlung/ })).toBeNull();
  });

  it('discards only after a second confirmation, and sends nothing of it', async () => {
    const { user, server } = await signInAtTheGate();
    await user.click(await button('Verwerfen'));
    expect(screen.getByRole('alert').textContent).toContain('nicht rückgängig');
    await settle();
    expect(stored()).toEqual(['a', 'b', 'weg']);
    expect(server.to('POST /api/sync')).toHaveLength(0);

    await user.click(await button('Ja, verwerfen'));
    const sync = await waitForCall(server, 'POST /api/sync');
    // Empty, not marked as deleted: marks would delete the same records in the account.
    expect(sync.body.data).toEqual(EMPTY);
    expect(stored()).toEqual([]);
  });

  it('does not ask on a private instance', async () => {
    const { user, server } = await openPage({ routes: account(), storage: local });
    await openServerSync(user);
    await logIn(user);
    expect(ids((await waitForCall(server, 'POST /api/sync')).body)).toEqual(expect.arrayContaining(['a', 'b']));
    expect(screen.queryByRole('dialog', { name: /Lokale Sammlung/ })).toBeNull();
  });
});
