// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { screen } from '@testing-library/dom';
import {
  account, button, closePage, collection, DATA_KEY, eventually, logIn, openPage, openSection, openServerSync, PHOTO, polish,
  settle, SIGNED_IN_BEFORE, storedText, SYNC_KEY, waitForCall,
} from './harness';
import type { Routes } from './harness';

afterEach(closePage);

const photoSources = () => [...document.querySelectorAll('img')]
  .map((img) => img.getAttribute('src') ?? '').filter((src) => src.includes('/photos/'));
const local = { [DATA_KEY]: collection(polish('a', { photo: 'a.jpg' }), polish('b', { photo: 'b c.jpg' })) };
const remote = local[DATA_KEY];

describe('signed photo links (#269, #352)', () => {
  /** The collection as it looks once the session is back; see the test marked "fails" for the very first view. */
  const openCollection = async (routes: Routes, sync: Record<string, unknown> = SIGNED_IN_BEFORE) => {
    const page = await openPage({ routes, storage: { ...sync, ...local } });
    await openSection(page.user, 'Mehr');
    await screen.findByText(/Eingeloggt/);
    await openSection(page.user, 'Nagellack');
    return page;
  };

  // Known gap in the React version: the page asks for the photo token before the refresh
  // cookie has been traded for a session, gives up, and never asks again. Until another
  // section was opened, every photo stays broken after a reload. When this starts to
  // pass, turn it into a normal test.
  it.fails('signs the photos on the first page after a reload', async () => {
    const { server } = await openPage({ routes: account('user', remote), storage: { ...SIGNED_IN_BEFORE, ...local } });
    await waitForCall(server, 'POST /api/sync/push');
    await settle();
    expect(photoSources()).toContain(`/photos/a.jpg?t=${PHOTO}`);
  });

  it('fetches one token for all photos and signs every link with it', async () => {
    const { server } = await openCollection(account('user', remote));
    // Photos on screen before the token arrives get a second, signed link.
    await eventually(() => expect(photoSources().sort()).toEqual([
      `/photos/a.jpg?t=${PHOTO}`, `/photos/b%20c.jpg?t=${PHOTO}`,
    ]));
    await settle();
    expect(server.to('GET /api/photos/token')).toHaveLength(1);
    expect(storedText()).not.toContain(PHOTO);
  });

  it('points at the configured server when the app is served from somewhere else', async () => {
    const other = 'https://lacke.test';
    const routes = Object.fromEntries(Object.entries(account('user', remote)).map(([k, v]) => [k.replace(' /', ` ${other}/`), v]));
    await openCollection(routes, { [SYNC_KEY]: { provider: 'server', serverUrl: `${other}/` } });
    await eventually(() => expect(photoSources()).toContain(`${other}/photos/a.jpg?t=${PHOTO}`));
  });

  it('asks for no token without an account', async () => {
    const { server } = await openPage({ routes: account(), storage: local });
    await eventually(() => expect(photoSources()).toHaveLength(2));
    await settle();
    expect(server.to('GET /api/photos/token')).toHaveLength(0);
  });

  it('forgets the token on sign-out and gets a new one for the next account', async () => {
    const { user, server } = await openCollection(account('user', remote));
    await eventually(() => expect(photoSources()).toContain(`/photos/a.jpg?t=${PHOTO}`));

    await openSection(user, 'Mehr');
    await user.click(await button('Abmelden'));
    await openSection(user, 'Nagellack');
    await eventually(() => expect(photoSources()).toContain('/photos/a.jpg'));

    server.set({ 'GET /api/photos/token': { json: { token: 'photo-token-2', expiresAt: Date.now() + 3_600_000 } } });
    await openServerSync(user);
    await logIn(user);
    await screen.findByText(/Eingeloggt/);
    await openSection(user, 'Nagellack');
    await waitForCall(server, 'GET /api/photos/token', 2);
    await eventually(() => expect(photoSources()).toContain('/photos/a.jpg?t=photo-token-2'));
  });
});
