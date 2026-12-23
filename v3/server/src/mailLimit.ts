import * as fs from 'node:fs';
import * as path from 'node:path';
import { DATA_DIR } from './db';

/**
 * Optional server-wide cap on outgoing mail (`MAIL_DAILY_LIMIT`), off by default.
 *
 * The other mail limits are per account, per target address or per client IP. None of them bounds
 * the total: enough new accounts with enough addresses can still make the server send any number
 * of mails. That matters when the mail provider has a small daily allowance, above all when other
 * mailboxes share it. The cap belongs well below what the provider allows.
 *
 * The window is a rolling 24 hours, so no calendar day (whichever timezone the provider counts
 * in) can see more than the limit. Every attempt counts, delivered or not, because providers
 * count attempts too. The timestamps live in `data/mail_limit.json`, so a restart does not hand
 * out a fresh allowance. The file holds times only, no addresses.
 */

const WINDOW_MS = 24 * 60 * 60 * 1000;

export const MAIL_LIMIT_MESSAGE =
  'Dieser Server hat sein Tageslimit für E-Mails erreicht. Bitte versuche es morgen noch einmal.';

export class MailLimitError extends Error {
  constructor() {
    super(MAIL_LIMIT_MESSAGE);
    this.name = 'MailLimitError';
  }
}

/**
 * Parses MAIL_DAILY_LIMIT: unset or empty means no limit (null), otherwise a whole number of at
 * least 1. Anything else throws, so a typo stops the start instead of silently lifting the cap.
 */
export function parseMailDailyLimit(raw: string | undefined): number | null {
  const value = (raw ?? '').trim();
  if (value === '') return null;
  if (!/^[1-9]\d{0,5}$/.test(value)) {
    throw new Error(`Invalid MAIL_DAILY_LIMIT "${value}": expected a whole number from 1 to 999999. Unset it for no limit.`);
  }
  return Number(value);
}

const LIMIT_FILE = path.join(DATA_DIR, 'mail_limit.json');

/**
 * Attempts of the last 24 hours. A missing file means none. An unreadable one throws: treating it
 * as empty would lift the cap. A timestamp in the future (clock set back) still counts.
 */
function attempts(now: number): number[] {
  if (!fs.existsSync(LIMIT_FILE)) return [];
  // Stryker disable next-line StringLiteral: equivalent mutant - without an encoding readFileSync() returns a Buffer, which JSON.parse() reads as the same UTF-8 text
  const raw: unknown = JSON.parse(fs.readFileSync(LIMIT_FILE, 'utf-8'));
  if (!Array.isArray(raw) || !raw.every((t): t is number => typeof t === 'number')) {
    throw new Error(`${LIMIT_FILE} is not a list of timestamps`);
  }
  return raw.filter((t) => t > now - WINDOW_MS);
}

/** Limit and attempts of the last 24 hours for the admin panel, or null without a limit. An unreadable file reads as used up. */
export function mailLimitStatus(now = Date.now()): { limit: number; used: number } | null {
  const limit = parseMailDailyLimit(process.env.MAIL_DAILY_LIMIT);
  if (limit === null) return null;
  try {
    return { limit, used: attempts(now).length };
  } catch (e) {
    console.error(`[mail] ${LIMIT_FILE} is unreadable, no mail is sent until it is repaired or deleted: ${e instanceof Error ? e.message : String(e)}`);
    return { limit, used: limit };
  }
}

/** Whether the next mail would be refused. Lets a route say so before it changes anything. */
export function mailLimitReached(now = Date.now()): boolean {
  const status = mailLimitStatus(now);
  return status !== null && status.used >= status.limit;
}

/** Counts one attempt, or throws MailLimitError when the cap is used up. Call right before sending. */
export function takeMailSlot(now = Date.now()): void {
  const limit = parseMailDailyLimit(process.env.MAIL_DAILY_LIMIT);
  if (limit === null) return;
  const used = attempts(now);
  if (used.length >= limit) throw new MailLimitError();
  const tmp = `${LIMIT_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify([...used, now]), { mode: 0o600 });
  fs.renameSync(tmp, LIMIT_FILE);
  if (used.length + 1 === limit) {
    console.warn(`[mail] Daily limit of ${limit} mails reached (MAIL_DAILY_LIMIT); further mails are refused until the oldest one is 24 h old.`);
  }
}
