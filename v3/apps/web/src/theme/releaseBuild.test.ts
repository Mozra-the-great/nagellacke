import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

/**
 * A self-hosted server updates to whatever is on main, so half of a port must never be in
 * the released app (#468). Until the change that replaces the app shell, nothing reachable
 * from main.tsx may load a Svelte page or the design kit. That change removes this test.
 */
it('keeps the ported pages out of the released app until the switch', () => {
  const src = path.resolve(__dirname, '..');
  const seen = new Set<string>();
  const early: string[] = [];
  const visit = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const [, target] of readFileSync(file, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      if (target.endsWith('.svelte') || target === 'svelte' || target.startsWith('@mozra-the-great/kern')) {
        early.push(`${path.relative(src, file)}: ${target}`);
      } else if (target.startsWith('.')) {
        const base = path.resolve(path.dirname(file), target);
        const found = [base, `${base}.ts`, `${base}.tsx`].find((f) => /\.tsx?$/.test(f) && existsSync(f));
        if (found) visit(found);
      }
    }
  };
  visit(path.join(src, 'main.tsx'));
  expect(seen.size).toBeGreaterThan(40);
  expect(early).toEqual([]);
});
