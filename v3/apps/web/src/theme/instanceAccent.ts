import { installAccent, removeAccent } from '@mozra-the-great/kern';

/**
 * The accent of the page: bars, stars and other marks. Without a colour of its own an
 * instance has the coral red of the theme. A colour set by the admin replaces it; kern
 * shifts its lightness where it would be too faint on the light or the dark background.
 * Buttons and focus rings keep the colours of the theme.
 */
export function applyInstanceAccent(color: string | null): void {
  if (color === null || !installAccent(color, { roles: ['accent'], themeColor: 'accent' }).ok) removeAccent();
}
