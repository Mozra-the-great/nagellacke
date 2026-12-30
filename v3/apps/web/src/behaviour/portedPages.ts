import { createElement, useEffect, useLayoutEffect, useRef } from 'react';
import type { Component } from 'svelte';
import { vi } from 'vitest';

/**
 * Puts every page that exists in Svelte (pages/<Name>.svelte) in the place of the React page
 * of the same name (pages/<Name>.tsx), for the tests only (#468). The released app never
 * mixes the two: it stays React until one change replaces the whole app shell.
 */
type Props = Record<string, unknown>;

/** For pages that take other props than their React version. All others get the same ones. */
const ADAPT: Record<string, (props: Props) => Props> = {
  StatsPage: ({ appData }) => ({ data: (appData as { data: unknown }).data }),
};

const pages = import.meta.glob<{ default: Component<Props> }>('../pages/*.svelte');

function inReact(load: () => Promise<{ default: Component<Props> }>, adapt: (props: Props) => Props) {
  return function PortedPageInReact(props: Props) {
    const host = useRef<HTMLDivElement>(null);
    const latest = useRef(props);
    const running = useRef<{ update(next: Props): void } | null>(null);

    // Everything is loaded per mount: after vi.resetModules() the page shares its module
    // state (tokens, instance config) with the app around it, and its Svelte runtime with
    // PortedPage. Being asynchronous, it also mounts once although StrictMode runs the
    // effect twice: Svelte has no such double run.
    useEffect(() => {
      let gone = false;
      let stop = () => {};
      void Promise.all([
        load(), import('./PortedPage.svelte'), import('svelte'), import('@mozra-the-great/kern'),
      ]).then(([page, { default: PortedPage }, { mount, unmount }, kern]) => {
        if (gone || !host.current) return;
        kern.registerStrings('de', kern.de);
        kern.setLocale('de');
        const instance = mount(PortedPage, {
          target: host.current, props: { page: page.default, initial: adapt(latest.current) },
        }) as { update(next: Props): void }; // tsc does not read the exports of .svelte files
        running.current = instance;
        stop = () => { running.current = null; void unmount(instance); };
      });
      return () => { gone = true; stop(); };
    }, []);
    useLayoutEffect(() => {
      latest.current = props;
      running.current?.update(adapt(props));
    });

    return createElement('div', { ref: host });
  };
}

for (const [file, load] of Object.entries(pages)) {
  const name = file.slice('../pages/'.length, -'.svelte'.length);
  vi.doMock(`../pages/${name}.tsx`, () => ({ default: inReact(load, ADAPT[name] ?? ((props) => props)) }));
}

// Compiled here, before the first test: in a fresh checkout that takes longer than a test waits.
await Promise.all([...Object.values(pages).map((load) => load()), import('./PortedPage.svelte'), import('@mozra-the-great/kern')]);
