// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/dom';
import type { UserEvent } from '@testing-library/user-event';
import {
  ACCESS, account, button, closePage, openPage, openSection, openServerSync, settle, SIGNED_IN_BEFORE, waitForCall,
} from './harness';
import type { Answer, Routes } from './harness';

// jsdom has no crypto.subtle; the proof of work is checked for real below.
beforeEach(() => { vi.stubGlobal('crypto', webcrypto); });
afterEach(closePage);

const DIFFICULTY = 6;
const REGISTER = 'POST /api/auth/register';
const CHALLENGE = 'GET /api/auth/pow-challenge';
const status = (json: Record<string, unknown>): Routes => ({ 'GET /api/auth/registration-status': { json: { firstUser: false, ...json } } });

function challenges(): Routes {
  let n = 0;
  return { [CHALLENGE]: () => ({ json: { salt: `salz-${++n}-`, difficulty: DIFFICULTY, expires: 9e15, sig: `sig-${n}` } }) };
}

async function solves(pow: unknown): Promise<boolean> {
  const { salt, n } = pow as { salt: string; n: number };
  const hash = new Uint8Array(await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}${n}`)));
  return hash[0] >> (8 - DIFFICULTY) === 0;
}

async function fillRegistration(user: UserEvent): Promise<void> {
  await user.click(await button(/Registrieren/));
  await user.type(screen.getByLabelText('Benutzername'), 'neu');
  await user.type(screen.getByLabelText(/^Passwort(?! wieder)/), 'geheim-genug');
  await user.type(screen.getByLabelText('Passwort wiederholen'), 'geheim-genug');
  await user.click(await button('Konto erstellen'));
}

describe('registration (#278)', () => {
  it.each<[string, Routes]>([
    ['closed', status({ allowed: false })],
    ['unknown to an older server', { 'GET /api/auth/registration-status': { status: 404 } }],
    ['not answered', { 'GET /api/auth/registration-status': () => { throw new TypeError('offline'); } }],
  ])('is not offered when it is %s', async (_name, routes) => {
    const { user, server } = await openPage({ routes: { ...account(), ...routes } });
    await openServerSync(user);
    await waitForCall(server, 'GET /api/auth/registration-status');
    await settle();
    expect(screen.getByRole('button', { name: 'Anmelden' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Registrieren/ })).toBeNull();
  });

  it('signs the new account in straight away, without a proof of work nobody asked for', async () => {
    const { user, server } = await openPage({
      routes: { ...account(), ...status({ allowed: true }), [REGISTER]: { json: { token: ACCESS } } },
    });
    await openServerSync(user);
    await fillRegistration(user);
    expect(await screen.findByText(/Eingeloggt/)).toBeTruthy();
    expect(server.to(REGISTER).map((c) => c.body)).toEqual([{ username: 'neu', password: 'geheim-genug' }]);
    expect(server.to(CHALLENGE)).toHaveLength(0);
  });
});

describe('proof of work at registration (#324 S13/S14)', () => {
  const start = async (routes: Routes) => {
    const page = await openPage({ routes: { ...account(), ...challenges(), ...routes } });
    await openServerSync(page.user);
    await fillRegistration(page.user);
    return page;
  };
  const accepts: Routes = { [REGISTER]: { json: { token: ACCESS } } };
  const refuses: Answer = { status: 400, json: { error: 'Sicherheitsprüfung nötig', powRequired: true } };

  it('is solved in a worker where there is one', async () => {
    const terminate = vi.fn();
    vi.stubGlobal('Worker', class {
      onmessage: ((e: { data: number }) => void) | null = null;
      terminate = terminate;
      postMessage() { queueMicrotask(() => this.onmessage?.({ data: 4242 })); }
    });
    const { server } = await start({ ...status({ allowed: true, requiresPow: true }), ...accepts });
    expect(await screen.findByText(/Eingeloggt/)).toBeTruthy();
    expect(server.to(REGISTER)[0].body.pow).toEqual({ salt: 'salz-1-', difficulty: DIFFICULTY, expires: 9e15, sig: 'sig-1', n: 4242 });
    expect(terminate).toHaveBeenCalled();
  });

  it.each<[string, unknown]>([
    ['cannot be created', class { constructor() { throw new Error('blocked'); } }],
    ['fails while loading', class {
      onerror: ((e: { message: string }) => void) | null = null;
      terminate() {}
      postMessage() { queueMicrotask(() => this.onerror?.({ message: 'load' })); }
    }],
  ])('is solved on the page itself when the worker %s', async (_name, worker) => {
    vi.stubGlobal('Worker', worker);
    const { server } = await start({ ...status({ allowed: true, requiresPow: true }), ...accepts });
    expect(await screen.findByText(/Eingeloggt/)).toBeTruthy();
    expect(await solves(server.to(REGISTER)[0].body.pow)).toBe(true);
  });

  it('retries once with a fresh challenge when the server asks for one after all', async () => {
    let tries = 0;
    const { server } = await start({
      ...status({ allowed: true, requiresPow: false }), [REGISTER]: () => (++tries === 1 ? refuses : { json: { token: ACCESS } }),
    });
    expect(await screen.findByText(/Eingeloggt/)).toBeTruthy();
    const sent = server.to(REGISTER).map((c) => c.body.pow as { salt: string } | undefined);
    expect(sent.map((p) => p?.salt)).toEqual([undefined, 'salz-1-']);
    expect(await solves(sent[1])).toBe(true);
  });

  it('gives up after that one retry and shows the reason', async () => {
    const { server } = await start({ ...status({ allowed: true, requiresPow: true }), [REGISTER]: refuses });
    expect(await screen.findByText('Sicherheitsprüfung nötig')).toBeTruthy();
    await settle();
    expect(server.to(REGISTER).map((c) => (c.body.pow as { salt: string }).salt)).toEqual(['salz-1-', 'salz-2-']);
  });
});

describe('passkeys (#228)', () => {
  const browserCanDoPasskeys = () => {
    vi.stubGlobal('isSecureContext', true);
    vi.stubGlobal('PublicKeyCredential', class {});
    Object.defineProperty(navigator, 'credentials', { value: {}, configurable: true });
  };
  afterEach(() => { Reflect.deleteProperty(navigator, 'credentials'); });

  it.each([
    [true, true, true],
    [true, false, false],
    [false, true, false],
  ])('signing in with one: server %s, browser %s -> offered %s', async (serverOk, browserOk, offered) => {
    if (browserOk) browserCanDoPasskeys();
    const { user, server } = await openPage({ routes: { ...account(), ...status({ allowed: false, passkeys: serverOk }) } });
    await openServerSync(user);
    await waitForCall(server, 'GET /api/auth/registration-status');
    await settle();
    expect(screen.queryByRole('button', { name: 'Mit Passkey anmelden' }) !== null).toBe(offered);
  });

  it('names the reason of the server instead of a button that would fail', async () => {
    browserCanDoPasskeys();
    const reason = 'Passkeys brauchen eine https-Adresse als App-URL.';
    const { user } = await openPage({
      routes: { ...account(), 'GET /api/auth/passkeys': { json: { available: false, reason, passkeys: [] } } }, storage: SIGNED_IN_BEFORE,
    });
    await openSection(user, 'Mehr');
    expect(await screen.findByText((text) => text.includes(reason))).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Passkey hinzufügen' })).toBeNull();
  });

  it('names the reason when the browser is what is missing', async () => {
    const { user, server } = await openPage({ routes: account(), storage: SIGNED_IN_BEFORE });
    await openSection(user, 'Mehr');
    expect(await screen.findByText(/Passkeys brauchen eine HTTPS-Verbindung/)).toBeTruthy();
    expect(server.to('GET /api/auth/passkeys')).toHaveLength(0);
  });
});
