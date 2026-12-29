// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { screen } from '@testing-library/dom';
import { branding, closePage, eventually, instanceConfig, openPage, settle } from './harness';

afterEach(closePage);

describe('instance branding (#324 S8)', () => {
  it('shows name, browser title, tagline and accent colour of the instance', async () => {
    const { currentAccent } = await openPage({
      routes: instanceConfig(false, branding({ tagline: 'Alle Farben', accentColor: '#0a7d5c' })),
    });
    expect(await screen.findByRole('heading', { name: 'Testlack', level: 1 })).toBeTruthy();
    expect(screen.getByText('Alle Farben')).toBeTruthy();
    expect(document.title).toBe('Testlack-Titel');
    await eventually(() => expect(currentAccent()).toBe('#0a7d5c'));
  });

  it('shows the logo under the name of the instance', async () => {
    await openPage({ routes: instanceConfig(false, branding({ logoUrl: '/api/branding/logo?v=1' })) });
    const logo = await screen.findByRole('img', { name: 'Testlack' });
    expect(logo.getAttribute('src')).toBe('/api/branding/logo?v=1');
  });

  it.each([
    ['no colour', null],
    ['something that is not a colour', 'red;} body{display:none'],
  ])('keeps the accent of the design for %s', async (_name, accentColor) => {
    const { currentAccent } = await openPage({ routes: instanceConfig(false, branding({ accentColor })) });
    await screen.findByRole('heading', { name: 'Testlack', level: 1 });
    expect(currentAccent()).toBe('');
  });

  it('keeps its own name when the server does not know about branding', async () => {
    const { currentAccent } = await openPage();
    await settle();
    expect(await screen.findByRole('heading', { name: 'Nail Lacquer', level: 1 })).toBeTruthy();
    expect(document.title).toBe('Nagellacke');
    expect(currentAccent()).toBe('');
  });
});
