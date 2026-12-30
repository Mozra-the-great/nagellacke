// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { applyInstanceAccent } from './instanceAccent';

const css = () => document.getElementById('kern-accent')?.textContent ?? '';
const rule = (theme: string) => new RegExp(`\\[data-theme=['"]${theme}['"]\\][^{]*\\{([^}]*)\\}`).exec(css())?.[1] ?? '';

afterEach(() => applyInstanceAccent(null));

describe('accent of an instance (#468)', () => {
  it('leaves the accent to the theme when the instance has none', () => {
    applyInstanceAccent(null);
    expect(css()).toBe('');
  });

  it('puts the colour of the instance on the light and the dark theme, and only on the accent', () => {
    applyInstanceAccent('#0a7d5c');
    expect(rule('flower')).toContain('--k-accent:#0a7d5c');
    expect(rule('flower-wald')).toContain('--k-accent-mark:');
    expect(css()).not.toContain('--k-primary');
    expect(css()).not.toContain('--k-focus');
  });

  it('goes back to the theme when the colour is taken away or is none', () => {
    applyInstanceAccent('#0a7d5c');
    applyInstanceAccent(null);
    expect(css()).toBe('');
    applyInstanceAccent('#0a7d5c');
    applyInstanceAccent('red;} body{display:none');
    expect(css()).toBe('');
  });
});
