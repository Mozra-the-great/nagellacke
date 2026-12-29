// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { screen } from '@testing-library/dom';
import {
  ACCESS, account, button, closePage, collection, DATA_KEY, eventually, hasSection, logIn, openPage, openSection,
  openServerSync, PHOTO, polish, REFRESH, reloadPage, settle, SIGNED_IN_BEFORE, storedText, SYNC_KEY, waitForCall,
} from './harness';

afterEach(closePage);

describe('session (#299, #345)', () => {
  it('signing in keeps every token out of the browser storage', async () => {
    const { user, server } = await openPage({
      routes: account(), storage: { [DATA_KEY]: collection(polish('a', { photo: 'a.jpg' })) },
    });
    await openServerSync(user);
    await logIn(user);
    expect((await waitForCall(server, 'POST /api/sync')).headers.authorization).toBe(`Bearer ${ACCESS}`);
    await openSection(user, 'Nagellack');
    await waitForCall(server, 'GET /api/photos/token');
    await settle();

    expect(JSON.parse(localStorage.getItem(SYNC_KEY)!)).toEqual({ provider: 'server', serverUrl: '' });
    for (const secret of [ACCESS, REFRESH, PHOTO, 'geheim-genug']) expect(storedText()).not.toContain(secret);
  });

  it('a reload trades the refresh cookie for a new access token before it syncs', async () => {
    const { user, server } = await openPage({ routes: account('admin'), storage: SIGNED_IN_BEFORE });
    const sync = await waitForCall(server, 'POST /api/sync');
    const refresh = server.to('POST /api/auth/refresh');
    // The cookie is httpOnly: it only travels with credentials, and the header is its CSRF defence.
    expect(refresh[0].credentials).toBe('include');
    expect(refresh[0].headers['x-nagellacke-refresh']).toBe('1');
    expect(refresh[0].body).toEqual({});
    expect(sync.headers.authorization).toBe(`Bearer ${ACCESS}`);
    expect(server.calls.indexOf(refresh[0])).toBeLessThan(server.calls.indexOf(sync));

    // The role was asked before the token existed; it has to be asked again.
    await eventually(() => expect(hasSection('Admin')).toBe(true));
    await openSection(user, 'Mehr');
    expect(await screen.findByText(/Eingeloggt/)).toBeTruthy();
    expect(storedText()).not.toContain(ACCESS);
  });

  it('settings opened before the session is back switch to signed in once it is', async () => {
    let answer = () => {};
    const { user, server } = await openPage({
      routes: {
        ...account(),
        'POST /api/auth/refresh': () => new Promise((resolve) => { answer = () => resolve({ json: { token: ACCESS } }); }),
      },
      storage: SIGNED_IN_BEFORE,
    });
    await waitForCall(server, 'POST /api/auth/refresh');
    await openSection(user, 'Mehr');
    expect(await screen.findByLabelText('Benutzername')).toBeTruthy();

    answer();
    expect(await screen.findByText(/Eingeloggt/)).toBeTruthy();
    expect(screen.queryByLabelText('Benutzername')).toBeNull();
  });

  it('a reload without a valid cookie shows the sign-in form again and says that syncing failed', async () => {
    const { user, server } = await openPage({
      routes: { ...account(), 'POST /api/auth/refresh': { status: 401, json: { error: 'x' } } }, storage: SIGNED_IN_BEFORE,
    });
    await waitForCall(server, 'POST /api/auth/refresh');
    await openSection(user, 'Mehr');
    expect(await screen.findByText(/^Sync-Fehler:/)).toBeTruthy();
    expect(await screen.findByLabelText('Benutzername')).toBeTruthy();
    expect(screen.queryByText(/Eingeloggt/)).toBeNull();
    expect(server.to('POST /api/sync')).toHaveLength(0);
  });

  it('"Abmelden" ends the session on the server, not only in this tab', async () => {
    const { user, server } = await openPage({ routes: account('admin'), storage: SIGNED_IN_BEFORE });
    await eventually(() => expect(hasSection('Admin')).toBe(true));
    await openSection(user, 'Mehr');
    await user.click(await button('Abmelden'));

    const logout = await waitForCall(server, 'POST /api/auth/logout');
    expect(logout.credentials).toBe('include');
    expect(await screen.findByLabelText('Benutzername')).toBeTruthy();
    await eventually(() => expect(hasSection('Admin')).toBe(false));
    expect(localStorage.getItem(SYNC_KEY)).toBeNull();

    // A later visit is signed out, even though the cookie of this fake server would still work.
    const later = await reloadPage(account('admin'));
    await settle();
    expect(later.server.to('POST /api/auth/refresh')).toHaveLength(0);
    expect(hasSection('Admin')).toBe(false);
  });

  it('"Abmelden" signs out here even when the server cannot be reached', async () => {
    const { user } = await openPage({
      routes: { ...account(), 'POST /api/auth/logout': () => { throw new TypeError('offline'); } }, storage: SIGNED_IN_BEFORE,
    });
    await openSection(user, 'Mehr');
    await user.click(await button('Abmelden'));
    expect(await screen.findByLabelText('Benutzername')).toBeTruthy();
    expect(localStorage.getItem(SYNC_KEY)).toBeNull();
  });
});
