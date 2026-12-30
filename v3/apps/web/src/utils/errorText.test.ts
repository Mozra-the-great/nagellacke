import { expect, it } from 'vitest';
import { errorText } from './errorText';

it('passes on what the server says and translates a failed connection', () => {
  expect(errorText(new Error('Link ungültig'))).toBe('Link ungültig');
  for (const e of [new TypeError('Failed to fetch'), new Error(''), 'kaputt', undefined]) {
    expect(errorText(e)).toMatch(/^Keine Verbindung zum Server/);
  }
});
