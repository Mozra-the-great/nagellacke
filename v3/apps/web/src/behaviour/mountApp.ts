import { createElement, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../App';

/**
 * The only file of these tests that knows which framework draws the app (#468). When
 * the app shell moves to Svelte, this becomes `mount(App, { target })` and every test
 * next to it runs unchanged against the new version.
 *
 * StrictMode as in main.tsx: its double-run effects are what a single-use token has to
 * survive.
 */
export function mountApp(target: HTMLElement): () => void {
  const root = createRoot(target);
  root.render(createElement(StrictMode, null, createElement(App)));
  return () => root.unmount();
}

/** The accent colour in force, '' while the design's own accent applies. */
export function currentAccent(): string {
  return document.documentElement.style.getPropertyValue('--md-primary');
}
