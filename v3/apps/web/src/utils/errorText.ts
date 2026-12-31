/**
 * What to show for a failed request. Server refusals carry a text meant for the user; fetch()
 * itself fails with a TypeError in the language of the browser ("Failed to fetch").
 */
export function errorText(e: unknown): string {
  if (e instanceof Error && !(e instanceof TypeError) && e.message) return e.message;
  return 'Keine Verbindung zum Server. Bitte versuche es später noch einmal.';
}
