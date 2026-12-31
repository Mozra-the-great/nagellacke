// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { screen } from '@testing-library/dom';
import { button, closePage, mainNav, openPage, settle, waitForCall } from './harness';
import type { Routes } from './harness';

afterEach(closePage);

const TOKEN = 'ab'.repeat(32);
const HOSTILE = 'Zeile <b>eins</b>\n<img src=x onerror="window.pwned=1"><script>window.pwned=1</script>\n\nMail: a@b.de, Web: https://example.org/x.';
const legal: Routes = {
  'GET /api/legal': { json: {
    impressum: { title: 'Impressum', body: HOSTILE, updatedAt: Date.UTC(2026, 4, 3, 12) },
    datenschutz: { title: 'Datenschutzerklärung', body: 'Wir speichern wenig.', updatedAt: 1 },
  } },
};

async function goTo(hash: string): Promise<void> {
  window.location.hash = hash;
  await settle();
}

describe('pages with an address of their own', () => {
  it('opens the legal pages by link, switches between them and leads back to the app', async () => {
    const { user } = await openPage({ hash: '#/impressum', routes: legal });
    expect(await screen.findByRole('heading', { name: 'Impressum' })).toBeTruthy();
    expect(screen.getByText(/Stand: 03\. Mai 2026/)).toBeTruthy();

    await goTo('#/datenschutz');
    expect(await screen.findByRole('heading', { name: 'Datenschutzerklärung' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Impressum' })).toBeNull();

    await user.click(screen.getByRole('link', { name: /Zurück zur App/ }));
    expect(await screen.findByRole('heading', { name: 'Nagellacke' })).toBeTruthy();
    expect(window.location.hash).toBe('');
  });

  it('links the maintained legal pages from every page, and none where there are none', async () => {
    await openPage({ routes: legal });
    expect((await screen.findByRole('link', { name: 'Impressum' })).getAttribute('href')).toBe('#/impressum');
    expect(screen.getByRole('link', { name: 'Datenschutzerklärung' }).getAttribute('href')).toBe('#/datenschutz');
    closePage();

    await openPage();
    await settle();
    expect(screen.queryByRole('link', { name: 'Impressum' })).toBeNull();
  });

  it('shows markup in a legal text as text', async () => {
    await openPage({ hash: '#/impressum', routes: legal });
    await screen.findByRole('heading', { name: 'Impressum' });
    expect(document.body.textContent).toContain('<b>eins</b>');
    expect(document.body.textContent).toContain('<script>window.pwned=1</script>');
    expect(document.querySelector('#root b, #root script, #root img')).toBeNull();
    expect((window as unknown as { pwned?: number }).pwned).toBeUndefined();

    // The name may go on, e.g. to say that the link opens a new tab.
    const web = screen.getByRole('link', { name: /^https:\/\/example\.org\/x/ });
    expect(web.getAttribute('href')).toBe('https://example.org/x');
    expect(web.getAttribute('rel')).toContain('noopener');
    expect(screen.getByRole('link', { name: 'a@b.de' }).getAttribute('href')).toBe('mailto:a@b.de');
  });

  it('has no raw HTML anywhere in the source', () => {
    const src = path.resolve(__dirname, '..');
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.(tsx?|svelte)$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.startsWith('behaviour'));
    expect(files.length).toBeGreaterThan(30);
    // Prose may name the rule; only uses count: the JSX attribute, the Svelte tag, the DOM property.
    const raw = /dangerouslySetInnerHTML\s*[=:]|\{@html\b|\.(inner|outer)HTML\s*=|insertAdjacentHTML\(/;
    expect(files.filter((f) => raw.test(readFileSync(path.join(src, f), 'utf8')))).toEqual([]);
  });

  it('says so when the server has no such page', async () => {
    const { user } = await openPage({ hash: '#/datenschutz', routes: { 'GET /api/legal': { json: { impressum: null, datenschutz: null } } } });
    expect(await screen.findByText(/auf diesem Server nicht hinterlegt/)).toBeTruthy();
    await user.click(screen.getByRole('link', { name: /Zurück zur App/ }));
    expect(await screen.findByRole('heading', { name: 'Nagellacke' })).toBeTruthy();
  });

  it('ignores an unknown address', async () => {
    await openPage({ hash: '#/gibt-es-nicht' });
    expect(await screen.findByRole('heading', { name: 'Nagellacke' })).toBeTruthy();
    expect(mainNav()).not.toBeNull();
  });
});

describe('links from mails', () => {
  it('sets a new password with the token of the link, once both entries match', async () => {
    const { user, server } = await openPage({
      hash: `#/passwort-neu?token=${TOKEN}`, routes: { 'POST /api/auth/password/reset': { json: { ok: true } } },
    });
    await user.type(await screen.findByLabelText(/^Neues Passwort/), 'neues-passwort');
    await user.type(screen.getByLabelText('Passwort wiederholen'), 'anderes-passwort');
    await user.click(await button('Passwort speichern'));
    expect(await screen.findByText(/stimmen nicht überein/)).toBeTruthy();
    expect(server.to('POST /api/auth/password/reset')).toHaveLength(0);

    await user.clear(screen.getByLabelText('Passwort wiederholen'));
    await user.type(screen.getByLabelText('Passwort wiederholen'), 'neues-passwort');
    await user.click(await button('Passwort speichern'));
    expect(await screen.findByRole('heading', { name: 'Passwort geändert' })).toBeTruthy();
    expect(server.to('POST /api/auth/password/reset').map((c) => c.body)).toEqual([{ token: TOKEN, password: 'neues-passwort' }]);
  });

  it('removes the passkeys too when asked, and keeps the form when the link is refused', async () => {
    const route = 'POST /api/auth/password/reset';
    const { user, server } = await openPage({
      hash: `#/passwort-neu?token=${TOKEN}`,
      routes: { [route]: { status: 400, json: { error: 'Link ungültig oder abgelaufen' } } },
    });
    const save = await button('Passwort speichern') as HTMLButtonElement;
    await user.type(screen.getByLabelText(/^Neues Passwort/), 'kurz');
    await user.type(screen.getByLabelText('Passwort wiederholen'), 'kurz');
    expect(save.disabled).toBe(true);

    await user.type(screen.getByLabelText(/^Neues Passwort/), '-aber-laenger');
    await user.type(screen.getByLabelText('Passwort wiederholen'), '-aber-laenger');
    await user.click(screen.getByRole('checkbox', { name: /Auch alle Passkeys entfernen/ }));
    await user.click(await button('Passwort speichern'));
    expect(await screen.findByText('Link ungültig oder abgelaufen')).toBeTruthy();

    server.set({ [route]: { json: { ok: true } } });
    await user.click(await button('Passwort speichern'));
    expect(await screen.findByText(/Alle Passkeys dieses Kontos sind entfernt/)).toBeTruthy();
    expect(server.to(route)[1].body).toEqual({ token: TOKEN, password: 'kurz-aber-laenger', removePasskeys: true });

    await user.click(await button('Zur Anmeldung'));
    expect(await screen.findByRole('heading', { name: 'Nagellacke' })).toBeTruthy();
  });

  it('shows why a link was refused', async () => {
    await openPage({
      hash: `#/email-bestaetigen?token=${TOKEN}`,
      routes: { 'POST /api/auth/email/verify': { status: 400, json: { error: 'Link ungültig oder abgelaufen' } } },
    });
    expect(await screen.findByText('Link ungültig oder abgelaufen')).toBeTruthy();
    expect(screen.queryByText(/Adresse bestätigt/)).toBeNull();
  });

  // The token works once. A second request would report the link as spent right after it worked.
  it.each([
    ['#/email-bestaetigen', 'POST /api/auth/email/verify', /Adresse bestätigt/],
    ['#/bericht-bestaetigen', 'POST /api/reports/schedule/confirm', /Bestätigt\. Diese Adresse/],
  ])('%s confirms on opening, with exactly one request', async (hash, route, done) => {
    let spent = false;
    const { server } = await openPage({
      hash: `${hash}?token=${TOKEN}`,
      routes: { [route]: () => {
        if (spent) return { status: 400, json: { error: 'Link ungültig oder abgelaufen' } };
        spent = true;
        return { json: { ok: true } };
      } },
    });
    expect(await screen.findByText(done)).toBeTruthy();
    await settle();
    expect(server.to(route).map((c) => c.body.token)).toEqual([TOKEN]);
    expect(screen.getByText(done)).toBeTruthy();
  });

  it('unsubscribes only after a press of the button, and only once', async () => {
    const route = 'POST /api/reports/unsubscribe';
    let answer: () => void = () => {};
    const { user, server } = await openPage({
      hash: `#/bericht-abbestellen?token=${TOKEN}`,
      routes: { [route]: async () => {
        await new Promise<void>((resolve) => { answer = resolve; });
        return { json: { ok: true, email: 'oma@example.org' } };
      } },
    });
    const press = await button('Berichte abbestellen');
    await settle();
    // A mail scanner that opens the link must not cancel anything.
    expect(server.to(route)).toHaveLength(0);

    await user.dblClick(press);
    await waitForCall(server, route);
    answer();
    expect(await screen.findByText(/Abbestellt: oma@example\.org/)).toBeTruthy();
    expect(server.to(route).map((c) => c.body.token)).toEqual([TOKEN]);
  });

  it('lets the reader try again when unsubscribing failed', async () => {
    const route = 'POST /api/reports/unsubscribe';
    const { user, server } = await openPage({
      hash: `#/bericht-abbestellen?token=${TOKEN}`, routes: { [route]: { status: 500, json: { error: 'Speichern fehlgeschlagen' } } },
    });
    await user.click(await button('Berichte abbestellen'));
    expect(await screen.findByText('Speichern fehlgeschlagen')).toBeTruthy();
    server.set({ [route]: { json: { ok: true } } });
    await user.click(await button('Berichte abbestellen'));
    expect(await screen.findByText(/Abbestellt: Diese Adresse bekommt/)).toBeTruthy();
    expect(screen.queryByText('Speichern fehlgeschlagen')).toBeNull();
  });

  it('says so when the unsubscribe link lost its token', async () => {
    await openPage({ hash: '#/bericht-abbestellen' });
    expect(await screen.findByText(/Der Link ist unvollständig/)).toBeTruthy();
    expect((await button('Berichte abbestellen') as HTMLButtonElement).disabled).toBe(true);
  });
});
