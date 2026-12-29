import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { render } from 'svelte/server';
import { Button, Stat } from '@mozra-the-great/kern';

/**
 * How the design kit gets onto a machine (#468). People self-host this app, and both
 * install.sh and the in-app self-update run a plain `npm install` there, so the kit has
 * to come from a public URL (no registry login, no git, no build step) and the lockfile
 * has to hold the hash of exactly that file.
 */
const NAME = '@mozra-the-great/kern';
const webDir = path.resolve(__dirname, '..');

interface Manifest { version?: string; resolved?: string; integrity?: string; dependencies?: Record<string, string> }
const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;

describe('design kit dependency (#468)', () => {
  const spec = readJson<Manifest>(path.join(webDir, 'package.json')).dependencies?.[NAME] ?? '';
  const lock = readJson<{ packages: Record<string, Manifest> }>(path.join(webDir, '../../package-lock.json')).packages;

  it('is one exact release file, which installs without a token', () => {
    const m = /^https:\/\/github\.com\/Mozra-the-great\/kern\/releases\/download\/v(\d+\.\d+\.\d+)\/mozra-the-great-kern-(\d+\.\d+\.\d+)\.tgz$/.exec(spec);
    expect(m, `unexpected source: ${spec}`).not.toBeNull();
    expect(m?.[1]).toBe(m?.[2]);
  });

  it('is pinned by hash in the lockfile, in a single copy', () => {
    const copies = Object.entries(lock).filter(([key]) => key.endsWith(`node_modules/${NAME}`));
    expect(copies).toHaveLength(1);
    const entry = copies[0][1];
    expect(entry.resolved).toBe(spec);
    expect(entry.integrity).toMatch(/^sha512-[A-Za-z0-9+/]{86}==$/);
    expect(spec).toContain(`/v${entry.version}/`);
  });

  it('may be fetched by npm 12, which blocks URL dependencies by default', () => {
    expect(readFileSync(path.join(webDir, '../../.npmrc'), 'utf8')).toMatch(/^allow-remote=root$/m);
    // The image build installs too, and only sees the files it copies.
    expect(readFileSync(path.join(webDir, '../../Dockerfile'), 'utf8')).toMatch(/^COPY .*\.npmrc .*$/m);
  });

  it('compiles and renders with the installed Svelte', () => {
    expect(render(Stat, { props: { label: 'Lacke', value: 12 } }).body).toContain('Lacke');
    expect(render(Button, { props: { href: '#/x' } }).body).toContain('href="#/x"');
  });

  it('brings the flower theme in a light and a dark variant', () => {
    const css = readFileSync(createRequire(import.meta.url).resolve(`${NAME}/themes/flower.css`), 'utf8');
    const brand = /@import\s+['"](\.\/brands\/flower\.css)['"]/.exec(css)?.[1] ?? '';
    const themeDir = path.dirname(createRequire(import.meta.url).resolve(`${NAME}/themes/flower.css`));
    const rules = readFileSync(path.join(themeDir, brand), 'utf8');
    expect(rules).toMatch(/\[data-theme=['"]flower['"]\]/);
    expect(rules).toMatch(/\[data-theme=['"]flower-wald['"]\]/);
  });
});
