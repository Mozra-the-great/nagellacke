import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { nodeSatisfies } from './nodeRange';

describe('nodeSatisfies', () => {
  it.each([
    ['v24.11.0', '^24.11.0 || >=26.0.0', true],
    ['24.10.0', '^24.11.0 || >=26.0.0', false],
    ['25.9.0', '^24.11.0 || >=26.0.0', false],
    ['26.0.0', '^24.11.0 || >=26.0.0', true],
    ['24.11.0', '>= 24', true],
    ['24.11.0', '24', true],
    ['24.11.0', '24.10', false],
    ['24.11.0', '>24', false],
    ['25.0.0', '>24', true],
    ['24.11.0', '<=24', true],
    ['24.11.0', '>=22 <24.11.0', false],
    ['24.11.0', '*', true],
  ])('%s in "%s" is %s', (version, range, expected) => {
    expect(nodeSatisfies(version, range)).toBe(expected);
  });

  it('answers null for what it cannot judge', () => {
    expect(nodeSatisfies('24.11.0', '~24.11.0')).toBeNull();
    expect(nodeSatisfies('24.11.0', '22 - 24')).toBeNull();
    expect(nodeSatisfies('unknown', '>=24')).toBeNull();
  });
});

/**
 * `engine-strict` applies to every package in the lockfile, so a dependency bump can
 * raise the real minimum without touching `engines` (tsup 9 did: 24.11, no Node 25).
 * Whoever self-hosts then learns about it from a failed update. If this fails, raise
 * `engines` in v3/package.json together with install.sh and docs/installation.md, or
 * hold the bump back.
 */
describe('engines.node', () => {
  const v3 = path.resolve(__dirname, '../..');
  const read = <T>(file: string) => JSON.parse(fs.readFileSync(path.join(v3, file), 'utf-8')) as T;
  type Package = { engines?: { node?: string }; optional?: boolean };
  const { packages } = read<{ packages: Record<string, Package> }>('package-lock.json');
  const range = read<{ engines: { node: string } }>('package.json').engines.node;

  it('is the same in the lockfile', () => {
    expect(packages[''].engines?.node).toBe(range);
  });

  it('allows no Node version that a package in the lockfile refuses', () => {
    // The lowest version of every alternative, plus the releases of the majors around them.
    const lowest = range.split('||').map((part) => part.replace(/[^\d.]/g, ''));
    const candidates = [...lowest, ...[22, 23, 24, 25, 26, 27].flatMap((major) => [`${major}.0.0`, `${major}.99.0`])]
      .filter((version) => nodeSatisfies(version, range));
    expect(candidates).toEqual(expect.arrayContaining(lowest));

    const refused = candidates.flatMap((version) => Object.entries(packages)
      // npm skips an optional package that does not fit instead of failing.
      .filter(([, p]) => !p.optional && p.engines?.node && nodeSatisfies(version, p.engines.node) === false)
      .map(([name, p]) => `${name} (${p.engines?.node}) refuses ${version}`));
    expect(refused).toEqual([]);
  });
});
