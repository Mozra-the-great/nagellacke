/**
 * Announcement that the same server will be reached under another address. The web app shows it to
 * everyone who still uses the old one. Someone working without an account needs it most: that
 * collection lives in the browser storage of the old address and does not follow by itself.
 */
export interface MovingNotice {
  /** The new address, http(s), without a trailing slash. */
  url: string;
  /** Day of the move, YYYY-MM-DD; absent while it is not fixed. */
  date?: string;
}

/** Whether `value` is an existing calendar day written as YYYY-MM-DD. */
function isCalendarDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(`${value}T00:00:00Z`);
  // JavaScript turns February 30th into March 2nd instead of refusing it.
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value);
}

/**
 * Checks the admin panel's input. An empty address means no notice (null). The address becomes a
 * link shown to every visitor, so only a plain http(s) address is accepted.
 */
export function parseMovingNotice(input: unknown): { notice: MovingNotice | null } | { error: string } {
  const { url, date } = (input ?? {}) as { url?: unknown; date?: unknown };
  const address = typeof url === 'string' ? url.trim() : '';
  if (!address) return { notice: null };
  let parsed: URL | null = null;
  try { parsed = new URL(address); } catch { /* handled below */ }
  if (!parsed || !['https:', 'http:'].includes(parsed.protocol) || parsed.search || parsed.hash || parsed.username || parsed.password) {
    return { error: 'Die neue Adresse muss eine http(s)-Adresse ohne Query und Fragment sein' };
  }
  const day = typeof date === 'string' ? date.trim() : '';
  if (day && !isCalendarDay(day)) return { error: 'Das Umzugsdatum muss ein Datum wie 2027-01-31 sein' };
  return { notice: { url: parsed.href.replace(/\/$/, ''), ...(day ? { date: day } : {}) } };
}
