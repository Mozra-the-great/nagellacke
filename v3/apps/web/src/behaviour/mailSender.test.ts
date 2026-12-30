// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/dom';
import { account, closePage, eventually, hasSection, openPage, openSection, SIGNED_IN_BEFORE, waitForCall } from './harness';
import type { RunningApp } from './harness';

const GET = 'GET /api/admin/settings';
const SAVE = 'POST /api/admin/settings';
const TITLE = 'Der Server kann keine E-Mails versenden.';
const PROBLEM = 'Der Absender „smtp-login“ ist keine gültige E-Mail-Adresse.';

const settings = (smtp: Record<string, unknown>) => ({ json: {
  allowRegistration: false, allowRegistrationSource: 'default', appUrl: '', appUrlSource: 'default', appUrlRequiresRestart: false,
  smtp: { host: 'smtp.example.org', port: 587, user: 'smtp-login', from: '', secure: false, hasPassword: true, source: 'panel', ...smtp },
  ai: {
    provider: 'openrouter', openrouter: { model: '', freeOnly: false, hasApiKey: false },
    gemini: { model: '', hasApiKey: false }, webSearch: { backend: 'duckduckgo', searxngUrl: '', hasBraveApiKey: false },
  },
  env: { port: 3000, allowedOrigin: '', serviceName: '', dataDir: '', jwtAccessTtl: '7d', jwtRefreshTtl: '30d' },
} });
const broken = (fromSource: string, from = '') => settings({ from, effectiveFrom: 'smtp-login', fromSource, fromProblem: PROBLEM });

async function openAdmin(answer: ReturnType<typeof settings>): Promise<RunningApp> {
  const page = await openPage({ routes: { ...account('admin'), [GET]: answer }, storage: SIGNED_IN_BEFORE });
  await eventually(() => expect(hasSection('Admin')).toBe(true));
  await openSection(page.user, 'Admin');
  await eventually(() => expect((screen.getByLabelText('Host') as HTMLInputElement).value).toBe('smtp.example.org'));
  return page;
}

const senderField = () => screen.getByLabelText('Absender (From)') as HTMLInputElement;
/** Several parts of the page have a "Speichern"; the one next to the sender field counts. */
const saveButton = () => within(senderField().closest('section')!).getByRole('button', { name: 'Speichern' });
/** What a screen reader adds to the name of the field. */
const description = () => (senderField().getAttribute('aria-describedby') ?? '')
  .split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ');

describe('warning about an unusable mail sender (#554)', () => {
  it.each([
    { source: 'user', from: '', origin: 'Es ist der SMTP-Benutzer', restart: false },
    { source: 'env', from: 'smtp-login', origin: 'aus der Umgebungsvariable SMTP_FROM', restart: true },
    { source: 'panel', from: 'smtp-login', origin: 'hier in den Server-Einstellungen gespeichert', restart: false },
  ])('names the sender, its origin ($source) and the remedy, also for a screen reader', async ({ source, from, origin, restart }) => {
    await openAdmin(broken(source, from));
    const warning = (await screen.findByText(TITLE)).closest<HTMLElement>('[role="status"]')!;
    expect(warning.textContent).toContain(PROBLEM);
    expect(warning.textContent).toContain(origin);
    expect(warning.textContent).toContain('eintragen und speichern');
    expect(warning.textContent!.includes('den Server neu starten')).toBe(restart);
    expect(description()).toBe(warning.textContent);
    expect(senderField().getAttribute('aria-invalid')).toBe('true');
    // The hint never proposes the unusable value.
    expect(senderField().placeholder).toBe('nagellacke@example.com');
  });

  it.each([
    ['a usable sender', { from: 'mail@example.org', effectiveFrom: 'mail@example.org', fromSource: 'panel', fromProblem: null }],
    ['mail that is not configured', { effectiveFrom: null, fromSource: null, fromProblem: null }],
    ['a server that does not report the sender', {}],
  ])('shows nothing for %s', async (_name, smtp) => {
    await openAdmin(settings(smtp));
    expect(screen.queryByText(TITLE)).toBeNull();
    expect(senderField().hasAttribute('aria-invalid')).toBe(false);
    expect(senderField().hasAttribute('aria-describedby')).toBe(false);
  });

  it('shows the SMTP user as the hint of the empty field when mails go out with it', async () => {
    await openAdmin(settings({ user: 'mail@example.org', effectiveFrom: 'mail@example.org', fromSource: 'user', fromProblem: null }));
    expect(senderField().placeholder).toBe('mail@example.org');
  });

  it('goes away once a valid sender is saved', async () => {
    const { user, server } = await openAdmin(broken('user'));
    await screen.findByText(TITLE);
    server.set({
      [SAVE]: { json: { ok: true } },
      [GET]: settings({ from: 'mail@example.org', effectiveFrom: 'mail@example.org', fromSource: 'panel', fromProblem: null }),
    });
    await user.type(senderField(), 'mail@example.org');
    await user.click(saveButton());
    expect((await waitForCall(server, SAVE)).body.smtp).toMatchObject({ from: 'mail@example.org' });
    await eventually(() => expect(screen.queryByText(TITLE)).toBeNull());
  });

  it('is announced when saving other values makes the sender unusable', async () => {
    const { user, server } = await openAdmin(settings({ effectiveFrom: 'mail@example.org', fromSource: 'user', fromProblem: null }));
    // The live region has to be there before its text, or nothing is read out.
    const regions = screen.getAllByRole('status');
    server.set({ [SAVE]: { json: { ok: true } }, [GET]: broken('user') });
    await user.click(saveButton());
    await screen.findByText(TITLE);
    expect(regions.some((region) => within(region).queryByText(TITLE) !== null)).toBe(true);
  });

  it('shows the reason when the server refuses a new sender, and keeps the input', async () => {
    const { user, server } = await openAdmin(broken('user'));
    const error = 'Der Absender „Nagellacke“ ist keine gültige E-Mail-Adresse. Möglich ist zum Beispiel mail@example.org.';
    server.set({ [SAVE]: { status: 400, json: { error } } });
    await user.type(senderField(), 'Nagellacke');
    await user.click(saveButton());
    expect(await screen.findByText(error)).toBeTruthy();
    expect(senderField().value).toBe('Nagellacke');
  });
});
