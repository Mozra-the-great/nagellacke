const LIGHT = 'flower';
const DARK = 'flower-wald';

/** Sets the kern theme from the system colour scheme and keeps following it. Returns the stop function. */
export function followSystemTheme(root: HTMLElement = document.documentElement): () => void {
  const query = matchMedia('(prefers-color-scheme: dark)');
  const apply = () => { root.dataset.theme = query.matches ? DARK : LIGHT; };
  apply();
  query.addEventListener('change', apply);
  return () => query.removeEventListener('change', apply);
}
