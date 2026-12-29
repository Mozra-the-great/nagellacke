/**
 * Just enough of npm's version ranges to compare a Node version with an `engines.node`
 * entry: `||`, `^`, `>=`, `>`, `<=`, `<`, `*` and plain or partial versions. Anything
 * else (hyphen ranges, `~`, pre-releases) answers null, "cannot tell", so that a range
 * this server does not understand never blocks an update; npm still has the last word.
 */
type Version = [number, number, number];

function compare(a: Version, b: Version): number {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

export function nodeSatisfies(version: string, range: string): boolean | null {
  const v = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  if (!v) return null;
  const actual: Version = [Number(v[1]), Number(v[2]), Number(v[3])];

  let matches = false;
  for (const alternative of range.split('||')) {
    let ok = true;
    for (const part of alternative.replace(/([<>=^])\s+/g, '$1').trim().split(/\s+/)) {
      if (part === '' || part === '*') continue;
      const m = /^(\^|>=|<=|>|<|=)?v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(part);
      if (!m) return null;
      const [, op = '=', major, minor, patch] = m;
      const low: Version = [Number(major), Number(minor ?? 0), Number(patch ?? 0)];
      // First version after everything a partial version ("24", "24.11") stands for.
      const next: Version = minor === undefined ? [low[0] + 1, 0, 0]
        : patch === undefined ? [low[0], low[1] + 1, 0]
          : [low[0], low[1], low[2] + 1];
      const fromLow = compare(actual, low) >= 0;
      const beforeNext = compare(actual, next) < 0;
      if (op === '^') ok &&= fromLow && actual[0] === low[0];
      else if (op === '>=') ok &&= fromLow;
      else if (op === '>') ok &&= !beforeNext;
      else if (op === '<') ok &&= !fromLow;
      else if (op === '<=') ok &&= beforeNext;
      else ok &&= fromLow && beforeNext;
    }
    matches ||= ok;
  }
  return matches;
}
