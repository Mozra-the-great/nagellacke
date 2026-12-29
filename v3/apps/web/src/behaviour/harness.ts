import { vi } from 'vitest';
import { configure, screen, within } from '@testing-library/dom';
import userEvent from '@testing-library/user-event';
import type { UserEvent } from '@testing-library/user-event';

/**
 * Drives the whole app the way a visitor does: real DOM, a fake server behind fetch(),
 * and only names, roles and texts to find things by. Nothing here may import a
 * component or know a framework, so the tests carry over to the Svelte version (#468).
 */

// Whole pages in jsdom on a busy CI runner: generous limits, they only cost time on a failure.
const PATIENCE = 8_000;
vi.setConfig({ testTimeout: 40_000 });
configure({ asyncUtilTimeout: PATIENCE });

/** Repeats an expectation until it holds. */
export const eventually = <T>(expectation: () => T): Promise<T> => vi.waitFor(expectation, { timeout: PATIENCE });

export interface Call {
  method: string;
  /** Full URL without the origin of the page, e.g. "/api/sync" or "https://other.test/api/sync". */
  url: string;
  headers: Record<string, string>;
  credentials: RequestCredentials | undefined;
  body: Record<string, unknown>;
}

export interface Answer { status?: number; json?: unknown }
export type Handler = (call: Call) => Answer | Promise<Answer>;
/** Keys are "METHOD /path"; anything not listed answers 404, like an older server. */
export type Routes = Record<string, Answer | Handler>;

export interface FakeServer {
  calls: Call[];
  /** Calls to one route, e.g. to('POST /api/sync'). */
  to(route: string): Call[];
  /** Replaces or adds routes while the app runs. */
  set(routes: Routes): void;
}

function fakeServer(routes: Routes): FakeServer {
  const table = { ...routes };
  const calls: Call[] = [];
  const key = (c: Call) => `${c.method} ${c.url.replace(/\?.*$/, '')}`;
  vi.stubGlobal('fetch', async (input: string | URL | Request, init: RequestInit = {}) => {
    const call: Call = {
      method: init.method ?? 'GET',
      url: String(input),
      headers: Object.fromEntries(new Headers(init.headers).entries()),
      credentials: init.credentials,
      body: typeof init.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {},
    };
    calls.push(call);
    const route = table[key(call)];
    const answer = typeof route === 'function' ? await route(call) : route ?? { status: 404, json: { error: 'Not Found' } };
    // As in a browser: an aborted request never delivers its answer.
    if (init.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    return new Response(JSON.stringify(answer.json ?? {}), {
      status: answer.status ?? 200, headers: { 'Content-Type': 'application/json' },
    });
  });
  return { calls, to: (route) => calls.filter((c) => key(c) === route), set: (more) => { Object.assign(table, more); } };
}

export interface StartOptions {
  hash?: string;
  routes?: Routes;
  /** Raw localStorage entries from an earlier visit. */
  storage?: Record<string, unknown>;
}

export interface RunningApp { user: UserEvent; server: FakeServer; currentAccent: () => string }

let unmount: (() => void) | null = null;

/** Opens the page. Module state starts empty, exactly as after a (re)load of the tab. */
export async function openPage({ hash = '', routes = {}, storage = {} }: StartOptions = {}): Promise<RunningApp> {
  for (const [key, value] of Object.entries(storage)) {
    localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
  }
  return boot(hash, fakeServer(routes));
}

/** Reloads the page: storage and server stay, everything in memory is gone. */
export async function reloadPage(routes: Routes): Promise<RunningApp> {
  unmount?.();
  return boot(window.location.hash, fakeServer(routes));
}

async function boot(hash: string, server: FakeServer): Promise<RunningApp> {
  history.replaceState(null, '', `/${hash}`);
  document.body.innerHTML = '<div id="root"></div>';
  vi.resetModules();
  const { mountApp, currentAccent } = await import('./mountApp');
  unmount = mountApp(document.getElementById('root')!);
  return { user: userEvent.setup(), server, currentAccent };
}

/** For afterEach: closes the page and forgets everything it left behind. */
export function closePage(): void {
  unmount?.();
  unmount = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('style');
}

/** Everything the app wrote to the browser's storage, for "this must never be in there". */
export function storedText(): string {
  return JSON.stringify([{ ...localStorage }, { ...sessionStorage }]);
}

export function mainNav(): HTMLElement | null {
  return screen.queryByRole('navigation', { name: 'Hauptnavigation' });
}

function sectionControl(nav: HTMLElement, name: string): HTMLElement | null {
  const isIt = (label: string) => label.includes(name);
  return within(nav).queryByRole('button', { name: isIt })
    ?? within(nav).queryByRole('link', { name: isIt })
    ?? within(nav).queryByRole('tab', { name: isIt });
}

export function hasSection(name: string): boolean {
  const nav = mainNav();
  return nav !== null && sectionControl(nav, name) !== null;
}

/** Opens a section by its visible name; whether that is a button, link or tab is up to the design. */
export async function openSection(user: UserEvent, name: string): Promise<void> {
  const nav = await screen.findByRole('navigation', { name: 'Hauptnavigation' });
  const control = sectionControl(nav, name);
  if (!control) throw new Error(`no section "${name}"`);
  await user.click(control);
}

export const button = (name: string | RegExp) => screen.findByRole('button', { name });

/** Lets every answer that is already on its way arrive and be drawn. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

export async function waitForCall(server: FakeServer, route: string, count = 1): Promise<Call> {
  await eventually(() => {
    if (server.to(route).length < count) throw new Error(`${route}: ${server.to(route).length} of ${count} calls`);
  });
  return server.to(route)[count - 1];
}

// ── What the server typically says ──

export const ACCESS = 'access-token-1';
export const REFRESH = 'refresh-token-1';
export const PHOTO = 'photo-token-1';

export const EMPTY = { polishes: [], customCats: [], manicures: [], stickers: [] };

export function polish(id: string, more: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id, name: `Lack ${id}`, brand: 'Marke', num: '', color: '#aa3355', finish: ['Classic'], status: 'ok',
    createdAt: 1_700_000_000_000, updatedAt: 1_700_000_000_000, ...more,
  };
}

export const collection = (...polishes: Record<string, unknown>[]) => ({ ...EMPTY, polishes });

export const DATA_KEY = 'nagellacke_v3_data';
export const SYNC_KEY = 'nagellacke_v3_sync';
/** A browser that has been signed in before: the server is known, no credential is stored. */
export const SIGNED_IN_BEFORE = { [SYNC_KEY]: { provider: 'server', serverUrl: '' } };

export const branding = (more: Record<string, unknown> = {}) => ({
  name: 'Testlack', title: 'Testlack-Titel', tagline: null, accentColor: null, logoUrl: null, introText: null, ...more,
});

export function instanceConfig(publicInstance: boolean, brand = branding()): Routes {
  return {
    'GET /api/instance-config': { json: { publicInstance, photoUploads: true, ai: true, branding: brand, movingNotice: null } },
  };
}

/** A server with one account; the refresh cookie is valid unless a test says otherwise. */
export function account(role: 'admin' | 'user' = 'user', remote: unknown = EMPTY): Routes {
  return {
    ...instanceConfig(false),
    'POST /api/auth/login': { json: { token: ACCESS, refreshToken: REFRESH } },
    'POST /api/auth/refresh': { json: { token: ACCESS } },
    'POST /api/auth/logout': { json: { ok: true } },
    'GET /api/auth/registration-status': { json: { allowed: false, firstUser: false } },
    'GET /api/auth/me': (c) => (c.headers.authorization ? { json: { username: 'anna', role, email: null } } : { status: 401 }),
    'GET /api/photos/token': () => ({ json: { token: PHOTO, expiresAt: Date.now() + 3_600_000 } }),
    'POST /api/sync': { json: { data: remote } },
    'POST /api/sync/push': { json: { ok: true } },
  };
}

export async function logIn(user: UserEvent): Promise<void> {
  await user.type(await screen.findByLabelText('Benutzername'), 'anna');
  await user.type(screen.getByLabelText('Passwort'), 'geheim-genug');
  await user.click(screen.getByRole('button', { name: 'Anmelden' }));
}

/** Mehr → Sync → "Eigener Server", where the sign-in form of an ordinary install is. */
export async function openServerSync(user: UserEvent): Promise<void> {
  await openSection(user, 'Mehr');
  await user.selectOptions(await screen.findByLabelText('Sync-Anbieter'), 'server');
}
