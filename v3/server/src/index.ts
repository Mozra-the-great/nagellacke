import Fastify, { type FastifyInstance, type FastifyRequest, type FastifyReply } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import staticFiles from '@fastify/static';
import rateLimitPlugin from '@fastify/rate-limit';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import * as https from 'node:https';
import type { Writable } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { v4 as uuidv4 } from 'uuid';
import { mergeData, purgeExpiredTombstones } from '@nagellacke/core';
import type { AppData } from '@nagellacke/core';
import {
  getData, setData, getUser, getUserCount, createUser, updateUserEmail, removeUserEmail,
  bumpTokenVersion, migrateGlobalDataToFirstUser, migrateFirstUserToAdmin,
  getScheduleConfig, setScheduleConfig, deleteScheduleConfig, getAllScheduleConfigs, markScheduleSent,
  migrateScheduleToPerUser, migrateScheduleRecipients,
  getAiConfig, setAiConfig, addAiJob, getAiJob, PHOTOS_DIR, DATA_DIR,
  setTotpPending, enableTotp, disableTotp, setRecoveryCodes,
  recordTotpFailure, clearTotpFailures, totpLockedUntil,
  recordLoginFailure, clearLoginFailures, loginLockedUntil,
  isAdmin, setUserRole, listUsers, countAdmins, canAccessPhoto, recordPhotoOwner,
  forgetPhotoOwner, migratePhotoOwners,
  getServerSettings, setServerSettings, logAdminAction, getAuditLog,
  photoUploadsAllowed, aiAllowed, publicInstanceEnabled, registrationPowEnabled, getBranding, setBranding, BRANDING_DIR,
  getLegalPages, setLegalPages, LEGAL_PAGE_KEYS, patchUser, findUsers, resetPassword, eraseAccount,
  canonicalUsername, sameUsername, migrateUsernamesToCanonical,
} from './db';
import { resolveBranding, resolvePreset, parseBrandingInput, NAILVAULT_WORDMARK_SVG } from './branding';
import type { ScheduleConfig, AiConfig, AiJob, UserRole, ServerSettings, User } from './db';
import { processAiJobQueue, startAiJobQueue, isAiConfigured, testAiConnection } from './ai';
import type { SearchBackend } from './websearch';
import { assertPublicOutboundUrl, OutboundBlockedError } from './outbound';
import { generateReportHtml, getPeriodBounds } from './report';
import { parseMovingNotice } from './movingNotice';
import { isEmailConfigured, mailSender, senderProblem, senderStartupWarning, sendHtmlEmail, sendTestEmail } from './email';
import { MAIL_LIMIT_MESSAGE, MailLimitError, mailLimitReached, mailLimitStatus, parseMailDailyLimit } from './mailLimit';
import { generateTotpSecret, buildOtpauthUri, verifyTotpCode, generateRecoveryCodes } from './totp';
import { signPhotoToken, verifyPhotoToken } from './photoToken';
import { issuePowChallenge, PowVerifier } from './pow';
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import type { RegistrationResponseJSON, AuthenticationResponseJSON } from '@simplewebauthn/server';
import {
  resolveRelyingParty, relyingPartyProblemText, isValidRpId, ChallengeStore, CHALLENGE_TTL_MS,
  toBase64Url, fromBase64Url, type RelyingParty, type StoredPasskey,
} from './passkeys';
import {
  newAccountToken, hashAccountToken, isWellFormedToken, resetMail, verifyMail, reportRecipientMail, emailChangedMail, passkeyChangedMail, passwordChangedMail, maskEmail,
  RESET_TTL_MS, VERIFY_TTL_MS, RESET_RESEND_MS, VERIFY_RESEND_MS,
} from './accountMail';
import { parseTrustProxy } from './trustProxy';
import { checkReauth, verifySecondFactor, type ReauthOptions } from './reauth';
import {
  AddressThrottle, adHocTargets, applyConfirmation, checkChangeLimit, checkMailLimit, decideAdHocTarget, isRecipientConfirmed, issueConfirmation,
  LIMIT_MESSAGES, MAX_EMAIL_CHANGES_PER_DAY, MAX_VERIFY_MAILS_PER_ADDRESS_PER_DAY, normalizeEmail, recent, recipientStatus, verifyRecipientToken, type LimitReason,
} from './reportRecipient';
import {
  applyUnsubscribe, BLOCKED_MESSAGE, isAddressBlocked, unsubscribeLinks, verifyUnsubscribeToken, type UnsubscribeLinks,
} from './reportUnsubscribe';
import { buildLoggerOptions, mailErrorText } from './logRedact';
import { stripImageMetadata, InvalidImageError } from './imageMeta';
import { stripStoredPhotos } from './photoMigration';
import { adminDeleteAccount, runRetentionJobs } from './retention';
import { runUpdate, readUpdateState, writeUpdateState, detectDeployment, type DeploymentInfo } from './update';

const SEARCH_BACKENDS: SearchBackend[] = ['duckduckgo', 'searxng', 'brave', 'off'];

// Shared by GET /api/ai/settings and GET /api/admin/settings (§4.2 embeds the
// same shape under `ai`) — secrets are never sent back, only whether they're set.
function aiSettingsView(config: AiConfig) {
  return {
    provider: config.provider,
    openrouter: { model: config.openrouter.model, freeOnly: config.openrouter.freeOnly, hasApiKey: !!config.openrouter.apiKey },
    gemini: { model: config.gemini.model, hasApiKey: !!config.gemini.apiKey },
    webSearch: {
      backend: config.webSearch.backend,
      searxngUrl: config.webSearch.searxngUrl,
      hasBraveApiKey: !!config.webSearch.braveApiKey,
    },
  };
}

const PORT         = Number(process.env.PORT ?? 3000);

// Fail closed in production: an unset ALLOWED_ORIGIN silently defaulting to
// "*" is fine for local dev, but a misconfigured production deployment
// should refuse to start rather than quietly serve wildcard CORS (#76).
if (!process.env.ALLOWED_ORIGIN && process.env.NODE_ENV === 'production') {
  console.error('[FATAL] ALLOWED_ORIGIN must be set explicitly when NODE_ENV=production.');
  process.exit(1);
}
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN ?? '*';
// Lifetime of a session-wide photo token (GET /api/photos/token). Short, because
// the web app and the Android app re-mint one whenever it is about to run out;
// it only has to outlive a single browsing session's <img> loads.
const PHOTO_TOKEN_TTL = Number(process.env.PHOTO_TOKEN_TTL ?? 3600);
// Lifetime of the per-file tokens embedded in report emails. Long enough that a
// weekly/monthly report is still readable when it is actually opened, but bounded
// so a forwarded or archived mail stops exposing the photos eventually (#269).
const REPORT_PHOTO_TOKEN_TTL = Number(process.env.REPORT_PHOTO_TOKEN_TTL ?? 30 * 24 * 3600);

if (ALLOWED_ORIGIN === '*') {
  console.warn('[WARN] ALLOWED_ORIGIN is not set — CORS is open to all origins');
}
const SERVICE_NAME = process.env.SERVICE_NAME ?? 'nagellacke-v3';
const APP_ROOT     = path.resolve(process.cwd(), '..', '..');  // /opt/nagellacke

// Probed once: neither git's presence nor whether APP_ROOT is a checkout can
// change while the process runs, and /api/update/check would otherwise spawn
// three git processes per call. See detectDeployment() for why the update
// check must not depend on git succeeding (#340).
let deploymentInfo: DeploymentInfo | null = null;
function deployment(): DeploymentInfo {
  deploymentInfo ??= detectDeployment({ appRoot: APP_ROOT });
  return deploymentInfo;
}

// ── Validate SERVICE_NAME (prevent injection) ─────────────────────────────────
if (!/^[a-zA-Z0-9_.-]+$/.test(SERVICE_NAME)) {
  console.error('Ungültiger SERVICE_NAME:', SERVICE_NAME);
  process.exit(1);
}

// ── X-Api-Key auth (v2-kompatibel) ────────────────────────────────────────────
// NOTE: this key is effectively a root credential — it authorizes
// /api/update/apply, which pulls and executes arbitrary repo code. Treat losing
// it like losing a shell on the host, and rotate it (see rotateApiKey below).
const API_KEY_FILE = path.join(DATA_DIR, '.api_key');
// Age after which startup nags about rotating (#108). Not enforced: the key is
// the only way in for admin endpoints, so expiring it automatically would lock
// the operator out of a self-hosted box with no recovery path.
const API_KEY_MAX_AGE_DAYS = 180;

let API_KEY: string;
let API_KEY_IS_NEW = false;

function writeApiKey(key: string): void {
  fs.writeFileSync(API_KEY_FILE, key, { mode: 0o600 });
}

if (fs.existsSync(API_KEY_FILE)) {
  const stored = fs.readFileSync(API_KEY_FILE, 'utf-8').trim();
  // Fail closed, not open: safeEqual() below compares two zero-length
  // buffers as equal, and an empty X-Api-Key header passes the `typeof
  // === 'string'` check - so a zero-byte .api_key (truncated write, disk
  // full, manual `> data/.api_key`) would otherwise silently accept an
  // empty key and hand out the same de-facto root credential as
  // /api/update/apply and now /api/admin/bootstrap to anyone (#216 review
  // item 3). Refuse to start instead.
  if (!stored) {
    console.error(`[FATAL] ${API_KEY_FILE} exists but is empty. Refusing to start with an empty API key (that would authenticate an empty X-Api-Key header). Delete the file to generate a fresh key on next start, or restore a valid one.`);
    process.exit(1);
  }
  API_KEY = stored;
} else {
  API_KEY = crypto.randomBytes(24).toString('hex');
  writeApiKey(API_KEY);
  API_KEY_IS_NEW = true;
}

/**
 * Printed after the start that created the key. Says where the key is, never what it
 * is: the log outlives this moment, is shipped and shared, and GET /api/logs returns
 * it, while the key is a root credential. The function is given only the path.
 */
export function newApiKeyNotice(file: string): string {
  const fullPath = path.resolve(file);
  return [
    '',
    'Ein neuer API-Schlüssel wurde erzeugt. Er steht aus Sicherheitsgründen nicht im Log, sondern in der Datei:',
    `  ${fullPath}`,
    'Anzeigen:',
    `  sudo cat "${fullPath}"`,
    `  docker exec <container> cat "${fullPath}"   (im Container-Betrieb)`,
    'Meist wird er nicht gebraucht: Das erste registrierte Konto ist automatisch Admin.',
    '',
  ].join('\n');
}

/** Age of the current key in days, or null if it can't be determined. */
function apiKeyAgeDays(): number | null {
  try {
    const { mtimeMs } = fs.statSync(API_KEY_FILE);
    return Math.floor((Date.now() - mtimeMs) / 86_400_000);
  } catch {
    return null;
  }
}

/** Generates and persists a fresh key, replacing the current one immediately. */
function rotateApiKey(): string {
  API_KEY = crypto.randomBytes(24).toString('hex');
  writeApiKey(API_KEY);
  return API_KEY;
}

// ── JWT secret (persistent) ────────────────────────────────────────────────────
function loadOrCreateSecret(): string {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const f = path.join(DATA_DIR, '.jwt_secret');
  if (fs.existsSync(f)) return fs.readFileSync(f, 'utf-8').trim();
  const s = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(f, s, { mode: 0o600 });
  return s;
}
const JWT_SECRET = loadOrCreateSecret();

/**
 * Base URL for links in mails: the panel value, else APP_URL, else '' (no links can be
 * built). Read on every call since #324 S17, so a value saved in the panel takes effect
 * without a restart. Never derived from request headers: that would let anyone who can
 * send a request with a forged Host header decide where reset links point.
 */
function appBaseUrl(): string {
  return (getServerSettings().appUrl || process.env.APP_URL || '').replace(/\/$/, '');
}

/**
 * Signed unsubscribe link and RFC 8058 headers for a report mail to the address (#457), or null
 * without an App-URL. Built from the configured App-URL only, never from request data.
 */
function reportUnsubscribeLinks(username: string, address: string): UnsubscribeLinks | null {
  return unsubscribeLinks(appBaseUrl(), JWT_SECRET, canonicalUsername(username), address);
}

// users.json already holds scrypt password hashes and, as of this PR, TOTP
// secrets and recovery-code hashes too. writeUsers() (db.ts) now creates it
// with mode 0600, but that only applies at file *creation* - installs
// upgrading in place may have an existing users.json created world/group
// readable under the old default mode. Tighten it once at startup.
if (fs.existsSync(path.join(DATA_DIR, 'users.json'))) {
  fs.chmodSync(path.join(DATA_DIR, 'users.json'), 0o600);
}

// Access tokens were 30d, so a token leaked out of localStorage stayed usable
// for a month (#109). Shortened to 7d, with a long-lived refresh token both
// the web client and the Android app (see ServerAdapter.kt, #220) trade in
// silently on a 401 — cutting the exposure window fourfold either way.
/**
 * The refresh token also travels as an httpOnly cookie so the web app never has to
 * keep a 30-day credential anywhere a script can read it (#299).
 *
 * Scoped to /api/auth: no other route needs it, and a cookie that is not sent is a
 * cookie that cannot be stolen off an unrelated request.
 *
 * SameSite depends on how the app is deployed, which ALLOWED_ORIGIN tells us:
 *  - unset (the install.sh default) the SPA is served by this very server, so the
 *    cookie is same-site and can be 'strict' — the strongest setting, and on its own
 *    a complete answer to CSRF.
 *  - set, the SPA lives on another origin (GitHub Pages, or a "Eigener Server" URL
 *    pointing elsewhere). A strict cookie would simply never be sent, so it has to be
 *    'none', which browsers only accept together with Secure — i.e. that deployment
 *    has to be HTTPS, which a cross-origin one should be regardless. CSRF is then
 *    covered by requireFetchHeader on the refresh route rather than by SameSite.
 */
const REFRESH_COOKIE = 'nl_refresh';
const CROSS_ORIGIN_DEPLOYMENT = ALLOWED_ORIGIN !== '*';

function refreshCookieOptions(): {
  httpOnly: true; sameSite: 'strict' | 'none'; secure: boolean; path: string; maxAge: number;
} {
  return {
    httpOnly: true,
    sameSite: CROSS_ORIGIN_DEPLOYMENT ? 'none' : 'strict',
    // 'none' is rejected by browsers without Secure, so a cross-origin deployment is
    // HTTPS-only by construction. A same-origin one may well be plain http on a LAN,
    // and marking the cookie Secure there would silently drop it.
    secure: CROSS_ORIGIN_DEPLOYMENT,
    path: '/api/auth',
    maxAge: refreshCookieMaxAge(),
  };
}

/**
 * JWT_REFRESH_TTL is a jsonwebtoken duration string ('30d', '12h', '90m'...), while a
 * cookie wants seconds. Anything unparseable falls back to the 30-day default rather
 * than to a session cookie, so a typo cannot silently shorten the login to one tab.
 */
function refreshCookieMaxAge(): number {
  const DAY = 86400;
  const match = /^(\d+)\s*([smhd])?$/.exec(REFRESH_TOKEN_TTL.trim());
  if (!match) return 30 * DAY;
  const value = Number(match[1]);
  switch (match[2]) {
    case 's': return value;
    case 'm': return value * 60;
    case 'h': return value * 3600;
    case 'd': return value * DAY;
    default: return value; // bare number = seconds, same as jsonwebtoken
  }
}

function setRefreshCookie(reply: FastifyReply, refreshToken: string): void {
  reply.setCookie(REFRESH_COOKIE, refreshToken, refreshCookieOptions());
}

function clearRefreshCookie(reply: FastifyReply): void {
  // Same attributes as when it was set — a browser matches on path/sameSite/secure,
  // so a clear that differs leaves the original cookie in place.
  reply.clearCookie(REFRESH_COOKIE, refreshCookieOptions());
}

const ACCESS_TOKEN_TTL  = process.env.JWT_ACCESS_TTL  ?? '7d';
const REFRESH_TOKEN_TTL = process.env.JWT_REFRESH_TTL ?? '30d';

// ── Username validation ───────────────────────────────────────────────────────
// The username is embedded verbatim in every issued JWT payload (see
// issueTokens below), which in turn rides along as an HTTP header on every
// subsequent authenticated request. Without an upper bound, an oversized
// username (e.g. tens of thousands of characters) produces a JWT so large
// that the *Bearer header itself* exceeds the server's/proxy's header-size
// limit, and every following request from that account fails at the HTTP
// layer with 431 (Request Header Fields Too Large) — before Fastify even
// routes it. That permanently bricks the account (#275). 64 chars is well
// above any realistic username while keeping headers small. This only gates
// *new* usernames (register/admin-create) — existing accounts, however they
// were named historically, keep working.
const MAX_USERNAME_LENGTH = 64;

/**
 * Returns an error message if `username` is not a valid new-account
 * username, or `undefined` if it's fine to use. Deliberately minimal: only
 * rejects things that are either exploitable (oversized -> #275) or
 * obviously not a real username (empty/whitespace-only, or raw control
 * characters that have no business in an identifier and can cause display /
 * log-injection oddities). Usernames are compared and stored in canonical form
 * (NFKC + lowercase, see canonicalUsername in db.ts, #445), so case variants and
 * look-alike forms of a name are the same account. No character-set allowlist beyond that — existing
 * usernames may already contain characters a stricter allowlist would
 * reject, and this function must never be used to re-validate them.
 */
function usernameError(username: string): string | undefined {
  if (username.trim().length === 0) return 'username darf nicht leer sein';
  // Measured on the canonical form (#445): that is what is stored and what ends up
  // in the JWT, and NFKC can expand a single character into several.
  if (canonicalUsername(username).length > MAX_USERNAME_LENGTH) {
    return `username darf höchstens ${MAX_USERNAME_LENGTH} Zeichen lang sein`;
  }
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(username)) {
    return 'username darf keine Steuerzeichen enthalten';
  }
  return undefined;
}

// ── Image validation ──────────────────────────────────────────────────────────
const MAGIC: [Buffer, string][] = [
  [Buffer.from([0xff, 0xd8, 0xff]), 'image/jpeg'],
  [Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'image/png'],
  [Buffer.from([0x52, 0x49, 0x46, 0x46]), 'image/webp'],
];
function validImage(buf: Buffer): boolean {
  return MAGIC.some(([m]) => buf.slice(0, m.length).equals(m));
}
/** The image without metadata (#451), or null when it is not a well-formed JPEG/PNG/WebP. */
function scrubImage(buf: Buffer): Buffer | null {
  try {
    return stripImageMetadata(buf);
  } catch (e) {
    if (e instanceof InvalidImageError) return null;
    throw e;
  }
}
/** The MIME type the file's own magic bytes claim, or null for anything else. */
function sniffImageType(buf: Buffer): string | null {
  return MAGIC.find(([m]) => buf.slice(0, m.length).equals(m))?.[1] ?? null;
}

// ── Password hashing ──────────────────────────────────────────────────────────
function hashPassword(password: string): string {
  const salt = crypto.randomBytes(32).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(candidate, 'hex'));
}

/**
 * The shared re-auth check for account-security changes (#479, reauth.ts): password on the
 * login lockout counter, plus a TOTP or recovery code when 2FA is on. On refusal it sends the
 * answer (403, or 429 with Retry-After while the account is locked) and returns false.
 */
function reauthOk(reply: FastifyReply, user: User, body: unknown, options?: ReauthOptions): boolean {
  const { password, code } = (body ?? {}) as { password?: unknown; code?: unknown };
  const refusal = checkReauth(user, { password, code }, verifyPassword, options);
  if (!refusal) return true;
  if (refusal.body.retryAfter) void reply.header('Retry-After', String(refusal.body.retryAfter));
  void reply.code(refusal.status).send(refusal.body);
  return false;
}

// Fixed hash used to run a same-cost dummy verification when a login targets
// a username that doesn't exist (#268). Generated once at startup — same
// hashPassword()/scryptSync(..., 64) call and cost as every real hash, so the
// dummy branch below takes about as long as the real one, closing the timing
// side-channel that otherwise let an attacker distinguish "no such user"
// (instant 401) from "wrong password" (401 after a full scrypt hash) and
// enumerate usernames despite both returning the identical error body.
const DUMMY_PASSWORD_HASH = hashPassword(crypto.randomBytes(32).toString('hex'));

// Constant-time string comparison (avoids leaking the API key via response-time
// side channel - crypto.timingSafeEqual itself requires equal-length buffers).
function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Per-file, longer-lived photo tokens for the <img> tags in a generated report.
 * Bound to one filename each, so a forwarded mail exposes only the photos in that
 * report - and only until REPORT_PHOTO_TOKEN_TTL elapses (#269). Module scope
 * because the report scheduler in main() needs it as much as the routes do.
 */
function reportPhotoSigner(username: string): (filename: string) => string {
  const exp = Math.floor(Date.now() / 1000) + REPORT_PHOTO_TOKEN_TTL;
  const tv = getUser(username)?.token_version ?? 0;
  // Only photos the account may read get a token (#352): a report renders
  // whatever the account's records reference, and a reference to another
  // account's filename is something any user can push. An unsigned URL simply
  // does not load.
  return (filename: string) => canAccessPhoto(username, filename)
    ? signPhotoToken({ exp, u: username, tv, f: filename }, JWT_SECRET)
    : '';
}

// ── Sync payload validation ───────────────────────────────────────────────────
// mergeList() (@nagellacke/core) does `for (const item of list) map.set(item.id, item)`
// with no runtime checks — a non-array (e.g. a string) gets iterated char-by-char,
// and non-object items produce a garbage entry keyed by `undefined`. Either one
// gets merged into the user's real collection and persisted to disk (#217).
const APP_DATA_LIST_KEYS = ['polishes', 'customCats', 'manicures', 'stickers'] as const;
function isValidAppDataList(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  return value.every(
    (item) =>
      item !== null &&
      typeof item === 'object' &&
      typeof (item as Record<string, unknown>).id === 'string' &&
      typeof (item as Record<string, unknown>).updatedAt === 'number',
  );
}
function isValidAppData(value: unknown): value is AppData {
  // Array.isArray first: an array passes `typeof x === 'object'`, and every list key
  // reads back as undefined on it, so a bare `data: []` would sail through the loop
  // below as a valid-but-empty AppData and overwrite nothing-shaped over the merge.
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  return APP_DATA_LIST_KEYS.every((key) => {
    const list = (value as Record<string, unknown>)[key];
    return list === undefined || isValidAppDataList(list);
  });
}

// ── GitHub version check helper ───────────────────────────────────────────────
function httpsGet(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'nagellacke-v3' } }, (res) => {
      if (res.statusCode === 301 || res.statusCode === 302) {
        return httpsGet(res.headers.location!).then(resolve).catch(reject);
      }
      let data = '';
      res.on('data', (c: string) => { data += c; });
      res.on('end', () => resolve(data));
    }).on('error', reject);
    req.setTimeout(10_000, () => { req.destroy(); reject(new Error('GitHub API Timeout')); });
  });
}

export interface ServerTimeouts {
  /** Longest time (ms) a client may take to deliver one complete request, headers and body. */
  requestTimeout: number;
  /** Longest time (ms) a socket may sit idle (nothing read or written) before it is closed. */
  connectionTimeout: number;
  /** How often (ms) node looks for requests past requestTimeout; its default of 30 s would stretch the limit by up to that much. */
  checkInterval: number;
}

/**
 * Defence against slow-body denial of service (CVE-2026-135218, fastify < 5.12.9;
 * the timeouts are still the right limit after the fix). The biggest body is a
 * photo upload at bodyLimit 15 MiB: 120 s is enough for it at about 1 Mbit/s, so a
 * slow mobile uplink still gets through, while a connection that never finishes
 * its body is cut off instead of holding memory for good. A socket that sends
 * or receives nothing for 120 s is closed too; no route is meant to hold a response back
 * that long on purpose (AI jobs are queued and polled, the update apply answers first).
 */
export const SERVER_TIMEOUTS: ServerTimeouts = { requestTimeout: 120_000, connectionTimeout: 120_000, checkInterval: 5_000 };

/**
 * Builds and configures the Fastify instance (plugins, auth helpers, every
 * route) without binding a port or starting any background interval. Split
 * out of main() so tests can exercise routes via app.inject() (see #174) —
 * the report-scheduler and AI-job-queue intervals stay in main(), not here,
 * because moving them into buildApp() would leave dangling timers/open
 * handles behind every test that calls this function.
 */
export async function buildApp(
  options: { logStream?: Writable; timeouts?: Partial<ServerTimeouts> } = {},
): Promise<FastifyInstance> {
  // Must run before any request is served (#87, #173, #352, #353, #445). The username
  // migration goes first: the others look users and their data dirs up by name. It throws
  // (and the server does not start) when existing accounts collide case-insensitively.
  migrateUsernamesToCanonical();
  migrateGlobalDataToFirstUser();
  migrateFirstUserToAdmin();
  migrateScheduleToPerUser();
  migrateScheduleRecipients();
  migratePhotoOwners();
  stripStoredPhotos(PHOTOS_DIR, path.join(DATA_DIR, 'photo_metadata.json'));

  // trustProxy is off unless TRUST_PROXY names the reverse proxies to believe (#397).
  // The default deployment (install.sh) binds directly to 0.0.0.0, so req.ip (the
  // rate-limit key below, and the remoteAddress in the log) is the real client IP.
  // Behind a proxy (e.g. the container image behind a reverse proxy) the peer
  // is the proxy: without TRUST_PROXY every client collapses onto one rate-limit
  // bucket. TRUST_PROXY takes IPs/CIDRs only - never `true`, or an X-Forwarded-For
  // header would let anyone spoof their way around the limits (see trustProxy.ts).
  const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);
  // Only checked here, so a typo stops the start; mailLimit.ts reads it on every mail.
  parseMailDailyLimit(process.env.MAIL_DAILY_LIMIT);
  // The request URL is logged on every request and photo access tokens (`?t=`)
  // travel in it, so the logger masks credential-like query parameters (#450,
  // see logRedact.ts). A test passes logStream to capture and inspect the lines.
  const logLevel = options.logStream ? 'info' : process.env.VITEST ? 'silent' : 'info';
  // Fastify keeps every chunk of a request body in memory until the body is
  // complete (bodyLimit counts bytes, not chunks), and requestTimeout and
  // connectionTimeout both default to 0 = never. A client trickling a body in
  // one-byte chunks therefore costs the server far more memory than it sends
  // (CVE-2026-135218), so both are bounded here. See SERVER_TIMEOUTS.
  const timeouts: ServerTimeouts = { ...SERVER_TIMEOUTS, ...options.timeouts };
  const app = Fastify({
    trustProxy,
    requestTimeout: timeouts.requestTimeout,
    connectionTimeout: timeouts.connectionTimeout,
    // node requires headersTimeout <= requestTimeout and otherwise does not enforce the latter.
    http: {
      connectionsCheckingInterval: timeouts.checkInterval,
      headersTimeout: Math.min(60_000, timeouts.requestTimeout),
    },
    logger: buildLoggerOptions(logLevel, options.logStream),
  });

  // @fastify/cors defaults `methods` to the literal string 'GET,HEAD,POST' — it
  // does not reflect the routes actually registered. Every preflight therefore
  // advertised those three methods, so a browser refused to send the real
  // DELETE /api/photos/:filename or PATCH /api/auth/me whenever the web app was
  // served from a different origin than the API (GitHub Pages, or a "Eigener
  // Server" URL pointing elsewhere). Invisible in the same-origin install.sh
  // deployment, where CORS is skipped entirely. (#112)
  await app.register(cors, {
    origin: ALLOWED_ORIGIN,
    methods: ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE'],
    // The refresh token travels as an httpOnly cookie (#299), and a browser only
    // attaches a cross-origin cookie when the response allows credentials. A
    // wildcard origin is incompatible with credentials, so this only takes effect
    // for a configured ALLOWED_ORIGIN — which is exactly the cross-origin case.
    credentials: ALLOWED_ORIGIN !== '*',
  });
  await app.register(cookie);
  await app.register(jwt, { secret: JWT_SECRET });
  // Hardening headers on every response, the SPA and its assets included (#355).
  // In the install.sh deployment this server serves the web app itself, and
  // nothing stopped another site from framing the logged-in UI and overlaying
  // it (clickjacking). Deliberately no script/style CSP: the frame and
  // plugin/base-URI directives cost nothing, a full policy would need auditing
  // against the Vite build first. No HSTS either — install.sh serves plain HTTP
  // on the LAN, and HSTS belongs to whatever terminates TLS in front of it.
  // Registered as a root onRequest hook ahead of the plugins below, so the
  // encapsulated /photos/ plugin and the static SPA handler inherit it and even
  // a 401/404/429 carries the headers.
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'self'; object-src 'none'");
    // Page URLs carry nothing secret, but ?t= photo tokens do travel in URLs;
    // there is no reason to hand any of them to a third party.
    reply.header('Referrer-Policy', 'no-referrer');
  });
  // global: false — each /api/* route below opts in via its own `config.rateLimit`.
  // A global default would also throttle /photos/ and the SPA static assets,
  // and the gallery renders its full photo list unpaginated/unlazy on load, so a
  // shared bucket would 429 legitimate thumbnail bursts on any sizeable collection.
  // In-memory store resets on restart — acceptable for a personal single-user deployment.
  await app.register(rateLimitPlugin, {
    global: false,
    errorResponseBuilder: (_request, context) => {
      const err = new Error('Zu viele Anfragen') as Error & { statusCode: number };
      err.statusCode = context.statusCode;
      return err;
    },
  });
  // #269: photos used to be served by a bare static handler - the unguessable
  // UUID filename was the only protection, so a leaked URL (browser history, a
  // forwarded report mail, a proxy cache) meant permanent anonymous access with
  // no way to revoke it. The handler now lives in its own encapsulated plugin so
  // requirePhotoAccess applies to /photos/* only, and not to the SPA assets
  // registered below.
  await app.register(async (photos) => {
    photos.addHook('onRequest', requirePhotoAccess);
    await photos.register(staticFiles, {
      root: PHOTOS_DIR,
      prefix: '/photos/',
      dotfiles: 'ignore',
      // The default is `public, max-age=0`, which lets a shared cache (CDN, reverse
      // proxy) store an authenticated response and replay it to anyone. These are
      // private to the credential holder: the browser may keep a copy but has to
      // revalidate (ETag / Last-Modified -> 304), which re-runs requirePhotoAccess
      // each time, so revoking a token or a logout-all takes effect. Scoped to this
      // plugin; the SPA shell and assets below keep their own defaults.
      cacheControl: false,
      setHeaders: (res) => {
        res.header('Cache-Control', 'private, no-cache');
      },
    });
  });

  // Rate-limit errors (and any other thrown error) are reshaped to the app's
  // uniform { error: string } response format instead of Fastify's default
  // { statusCode, error, message } shape.
  app.setErrorHandler((error: Error & { statusCode?: number }, request, reply) => {
    const statusCode = error.statusCode ?? 500;
    if (statusCode >= 500) {
      request.log.error({ err: error }, 'Unhandled error');
      return reply.code(statusCode).send({ error: 'Interner Fehler' });
    }
    reply.code(statusCode).send({ error: error.message || 'Interner Fehler' });
  });

  // `null` is valid JSON, so a body of literally `null` with an application/json
  // content-type parses to `request.body === null`. Every handler then does
  // `const { x } = request.body as {...}` and throws a TypeError, which the error
  // handler above reshapes into a 500 - for what is plainly a client input error.
  // Normalising it to {} lets each route's own `!x || !y` checks answer with their
  // usual 400 instead, without touching a single handler (#273).
  app.addHook('preValidation', async (request) => {
    if (request.body === null) request.body = {};
  });

  // Serve web app (built to public/ by install.sh or update/apply). dotfiles is
  // pinned to 'ignore' (404, also the @fastify/static 11 default) so a stray
  // .env or .git left in public/ can never be served, whatever the default is.
  const publicDir = path.join(process.cwd(), 'public');
  if (fs.existsSync(publicDir)) {
    await app.register(staticFiles, { root: publicDir, prefix: '/', decorateReply: false, dotfiles: 'ignore' });
  }

  // ── Auth helpers ──────────────────────────────────────────────────────────────

  async function requireApiKey(request: FastifyRequest, reply: FastifyReply) {
    const key = request.headers['x-api-key'];
    if (typeof key !== 'string' || !safeEqual(key, API_KEY)) {
      return reply.code(401).send({ error: 'Ungültiger API-Schlüssel' });
    }
  }

  // Rejects a verified JWT whose embedded tokenVersion doesn't match the
  // user's current token_version - lets /api/auth/logout-all invalidate
  // every previously issued token for that user immediately, without a
  // separate revocation list (#77).
  function tokenVersionValid(request: FastifyRequest): boolean {
    const { username, tokenVersion } = request.user as { username: string; tokenVersion?: number };
    const user = getUser(username);
    if (!user || (tokenVersion ?? 0) !== (user.token_version ?? 0)) return false;
    // A token minted before #445 may carry the name in its old spelling ("Alice").
    // Handlers read request.user.username and compare it with stored names (job and
    // photo owners, "is this me"), so hand them the account's canonical name.
    (request.user as { username: string }).username = user.username;
    return true;
  }

  // Pre-existing security hole this feature forced us to notice and fix:
  // requireJwt/requireApiKeyOrJwt used to accept *any* validly signed JWT with
  // a matching tokenVersion, regardless of its `typ` claim - only
  // POST /api/auth/refresh checked `typ`. That meant a refresh token already
  // authenticated every protected route (/api/sync, /api/auth/me, /api/photos,
  // ...), since it carries the same secret and a valid tokenVersion. Now that
  // we're about to mint a third token type (`typ: 'mfa'`, the two-step-login
  // challenge token, see totp.ts), leaving this open would make the MFA gate
  // decorative too - the challenge token would authenticate full API access on
  // its own.
  //
  // Legacy tokens minted before the `typ` claim existed have no `typ` at all;
  // the `?? 'access'` fallback keeps them working as access tokens, so this is
  // backwards compatible. Only the new `refresh` and `mfa` types are now
  // rejected on protected routes.
  function tokenTypeValid(request: FastifyRequest): boolean {
    const { typ } = request.user as { typ?: string };
    return (typ ?? 'access') === 'access';
  }

  async function requireJwt(request: FastifyRequest, reply: FastifyReply) {
    try {
      await request.jwtVerify();
    } catch {
      return reply.code(401).send({ error: 'Unauthorized' });
    }
    if (!tokenTypeValid(request) || !tokenVersionValid(request)) {
      return reply.code(401).send({ error: 'Unauthorized' });
    }
  }

  async function requireApiKeyOrJwt(request: FastifyRequest, reply: FastifyReply) {
    const key = request.headers['x-api-key'];
    if (key) {
      if (typeof key !== 'string' || !safeEqual(key, API_KEY)) {
        return reply.code(401).send({ error: 'Ungültiger API-Schlüssel' });
      }
      return;
    }
    try {
      await request.jwtVerify();
    } catch {
      return reply.code(401).send({ error: 'API-Key oder Login erforderlich' });
    }
    if (!tokenTypeValid(request) || !tokenVersionValid(request)) {
      return reply.code(401).send({ error: 'API-Key oder Login erforderlich' });
    }
  }

  /** A flat photo path: one segment, `[A-Za-z0-9_-]` first, then `[A-Za-z0-9_.-]`, image extension. */
  const PHOTO_PATH = /^\/photos\/([A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:png|jpe?g|webp|gif))$/;

  /**
   * The filename of a /photos/<name> URL, or null if the path is anything but a
   * flat `<name>.<ext>` (#515). Judged on the raw, undecoded path: no
   * subdirectories, no percent-encoding at all, no leading dot, image extensions
   * only. That is every name the server produces (`<uuid>.<ext>`), and it closes a
   * decoding mismatch - this hook used to run decodeURIComponent, while
   * @fastify/static resolves the file with decodeURI, which leaves %2F, %3F, %23
   * etc. encoded. With a single, decode-free interpretation the name that is
   * authorised is byte for byte the name that is looked up on disk.
   */
  function requestedPhotoName(rawUrl: string): string | null {
    const pathOnly = rawUrl.split('?')[0];
    const match = PHOTO_PATH.exec(pathOnly);
    return match ? match[1] : null;
  }

  /**
   * Gate for /photos/* (#269). Accepts, in order:
   *  1. `X-Api-Key` or a `Authorization: Bearer <access JWT>` header - what the
   *     Android app and scripted clients can send.
   *  2. a signed `?t=` photo token - the only option for an <img> tag or a mail
   *     client, which cannot set headers. A token bound to a filename (`f`, as
   *     embedded in report emails) is rejected for any other photo.
   *
   * Every credential that names an account - a bearer JWT or a user photo
   * token, session-wide or per-file - additionally has to pass
   * canAccessPhoto() for the requested file (#352). Before that, being logged
   * in as *anyone* was enough to read any photo whose filename one knew, and a
   * session token did not help: any account could mint one. Only X-Api-Key and
   * tokens minted from it (`k`) still reach every photo; that key is the
   * server's root credential anyway.
   *
   * Deliberately an onRequest hook rather than a preHandler: it must reject
   * before @fastify/static gets a chance to stream the file.
   */
  async function requirePhotoAccess(request: FastifyRequest, reply: FastifyReply) {
    // A path that cannot name a stored photo is a plain 404 whatever the
    // credential, answered before any of them is looked at (same body as the
    // not-found handler, so it does not reveal which names exist).
    if (requestedPhotoName(request.url) === null) {
      return reply.code(404).send({ error: 'Not found' });
    }
    const unauthorized = () => reply.code(401).send({ error: 'Unauthorized' });
    const forbidden = () => reply.code(403).send({ error: 'Kein Zugriff auf dieses Foto' });
    const mayRead = (username: string) => {
      const requested = requestedPhotoName(request.url);
      return requested !== null && canAccessPhoto(username, requested);
    };

    const key = request.headers['x-api-key'];
    if (typeof key === 'string' && key) {
      if (safeEqual(key, API_KEY)) return;
      return reply.code(401).send({ error: 'Ungültiger API-Schlüssel' });
    }
    if (request.headers.authorization) {
      try {
        await request.jwtVerify();
      } catch {
        return unauthorized();
      }
      if (!tokenTypeValid(request) || !tokenVersionValid(request)) return unauthorized();
      const { username } = request.user as { username: string };
      if (!mayRead(username)) return forbidden();
      return;
    }

    const { t } = request.query as { t?: string };
    if (typeof t !== 'string' || !t) return unauthorized();
    const payload = verifyPhotoToken(t, JWT_SECRET, { apiKey: API_KEY });
    if (!payload) return unauthorized();

    // A `k` token (minted from X-Api-Key) needs nothing further: it only verifies
    // under a secret derived from the key currently in force, so rotating the key
    // already revoked it. A user token additionally has to match the account's
    // current token_version - that is how /api/auth/logout-all revokes outstanding
    // photo links, the revocation path #269 asked for.
    if (!payload.k) {
      const user = getUser(payload.u);
      if (!user || (payload.tv ?? 0) !== (user.token_version ?? 0)) return unauthorized();
    }

    if (payload.f) {
      const requested = requestedPhotoName(request.url);
      if (requested === null || payload.f !== requested) {
        return reply.code(403).send({ error: 'Forbidden' });
      }
    }
    if (!payload.k && !mayRead(payload.u)) return forbidden();
  }

  // Self-contained (does not compose requireJwt) rather than relying on
  // reply.sent after an awaited sibling preHandler — that behavior isn't
  // guaranteed identical across Fastify majors, and this repo's package.json
  // (^5) already disagrees with what CLAUDE.md documents (v4). Mirrors
  // requireJwt's own body exactly, plus the role check (#173).
  async function requireAdmin(request: FastifyRequest, reply: FastifyReply) {
    try {
      await request.jwtVerify();
    } catch {
      return reply.code(401).send({ error: 'Unauthorized' });
    }
    // tokenTypeValid matters more here than anywhere else: an `mfa` challenge
    // is handed out *before* the second factor has been checked, so accepting
    // one on an admin route would let a half-finished 2FA login administer the
    // server. A `refresh` token must not reach these routes either.
    if (!tokenTypeValid(request) || !tokenVersionValid(request)) {
      return reply.code(401).send({ error: 'Unauthorized' });
    }
    const { username } = request.user as { username: string };
    if (!isAdmin(username)) {
      return reply.code(403).send({ error: 'Nur für Admins' });
    }
  }

  // Deprecation-period "or" for the four historically X-Api-Key-only admin
  // endpoints (#173 §2.3) — additive only, X-Api-Key keeps working unchanged.
  // Mirrors requireApiKeyOrJwt's key-present branch exactly (same truthiness
  // check, same error message on an invalid key) so that behavior is
  // byte-for-byte identical to today; only the no-credential/JWT branches are
  // new. NOTE (documented, not "fixed" here): the no-credential 401 body text
  // differs from plain requireApiKey ("Unauthorized" vs "Ungültiger
  // API-Schlüssel") because the JWT branch has to run first to tell the two
  // cases apart — the status code (401) and the client's status-only check
  // (SettingsPage.tsx) are unaffected.
  async function requireApiKeyOrAdminJwt(request: FastifyRequest, reply: FastifyReply) {
    const key = request.headers['x-api-key'];
    if (key) {
      if (typeof key !== 'string' || !safeEqual(key, API_KEY)) {
        return reply.code(401).send({ error: 'Ungültiger API-Schlüssel' });
      }
      return;
    }
    try {
      await request.jwtVerify();
    } catch {
      return reply.code(401).send({ error: 'API-Key oder Admin-Login erforderlich' });
    }
    if (!tokenTypeValid(request) || !tokenVersionValid(request)) {
      return reply.code(401).send({ error: 'API-Key oder Admin-Login erforderlich' });
    }
    const { username } = request.user as { username: string };
    if (!isAdmin(username)) {
      return reply.code(403).send({ error: 'Nur für Admins' });
    }
  }

  // POST /api/update/apply keeps its extra bar even under the admin-JWT path
  // (#173 §6): it is a documented RCE surface (git pull + npm install as this
  // process's user). Precisely what the re-confirmation buys, and what it
  // doesn't (PR #216 review item 5 — corrects an earlier, broader claim
  // here): the password check re-verifies the *same* password that was
  // already required to obtain the JWT via login, so it adds nothing against
  // someone who already knows that password — they could just log in again.
  // What it does guard against is a *stolen bearer token* held by someone who
  // does NOT know the password (e.g. exfiltrated via XSS from localStorage,
  // a copy-pasted Authorization header, a leaked log line): that token alone
  // is no longer enough to trigger the RCE path, unlike every other
  // admin-JWT-gated endpoint. X-Api-Key still works exactly as before with
  // no extra step; the update/apply auth mechanism itself is a separate,
  // pending decision — not changed here.
  async function requireApiKeyOrAdminReconfirm(request: FastifyRequest, reply: FastifyReply) {
    const key = request.headers['x-api-key'];
    if (key) {
      if (typeof key !== 'string' || !safeEqual(key, API_KEY)) {
        return reply.code(401).send({ error: 'Ungültiger API-Schlüssel' });
      }
      return;
    }
    try {
      await request.jwtVerify();
    } catch {
      return reply.code(401).send({ error: 'API-Key oder Admin-Login erforderlich' });
    }
    if (!tokenTypeValid(request) || !tokenVersionValid(request)) {
      return reply.code(401).send({ error: 'API-Key oder Admin-Login erforderlich' });
    }
    const { username } = request.user as { username: string };
    if (!isAdmin(username)) {
      return reply.code(403).send({ error: 'Nur für Admins' });
    }
    const { password } = (request.body ?? {}) as { password?: string };
    const user = getUser(username);
    if (!user) return reply.code(401).send({ error: 'Passwort-Bestätigung erforderlich' });
    // Same per-account lockout as every other password check (#479); no TOTP step here, the
    // admin panel's update flow only asks for the password.
    const refusal = checkReauth(user, { password }, verifyPassword, { stepUp: false });
    if (refusal?.status === 429) {
      return reply.code(429).header('Retry-After', String(refusal.body.retryAfter ?? 900)).send(refusal.body);
    }
    if (refusal) return reply.code(401).send({ error: 'Passwort-Bestätigung erforderlich' });
  }

  // ── Photo endpoints ────────────────────────────────────────────────────────────

  // GET /api/photos/token - mint a short-lived signed token the client appends
  // to /photos/<file>?t=... . An <img> tag cannot send an Authorization header,
  // so this is how an authenticated browser session reaches its own photos (#269).
  //
  // Must stay below `register(rateLimitPlugin, ...)`: @fastify/rate-limit reads a
  // route's `config.rateLimit` in an onRoute hook, which only fires for routes
  // registered after the plugin. This route used to sit above it — spliced into
  // the middle of the CORS comment above — so the limit below was silently inert
  // (#332). CORS was unaffected there, since those hooks are global and Fastify
  // builds each route's chain at ready(), which is what made it easy to miss.
  app.get('/api/photos/token', {
    preHandler: requireApiKeyOrJwt,
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
  }, async (request) => {
    const exp = Math.floor(Date.now() / 1000) + PHOTO_TOKEN_TTL;
    const key = request.headers['x-api-key'];
    if (typeof key === 'string' && key) {
      return { token: signPhotoToken({ exp, u: '', k: true }, JWT_SECRET, API_KEY), expiresAt: exp * 1000 };
    }
    const { username } = request.user as { username: string };
    return {
      token: signPhotoToken({ exp, u: username, tv: getUser(username)?.token_version ?? 0 }, JWT_SECRET),
      expiresAt: exp * 1000,
    };
  });

  // POST /api/photos — Foto hochladen (base64 body)
  app.post('/api/photos', {
    bodyLimit: 15 * 1024 * 1024,
    preHandler: requireApiKeyOrJwt,
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    // Server-wide switch (#324). Applies to X-Api-Key callers too; the key is not a
    // way around a limit meant to cap disk use. DELETE and reads stay open, since
    // deleting frees space and existing photos remain visible.
    if (!photoUploadsAllowed()) {
      return reply.code(403).send({ error: 'Foto-Uploads sind auf diesem Server deaktiviert' });
    }
    const { data: b64, mimeType } = request.body as { data?: string; mimeType?: string };
    if (!b64 || !mimeType) return reply.code(400).send({ error: 'data und mimeType erforderlich' });
    const original = Buffer.from(b64, 'base64');
    if (!validImage(original)) return reply.code(400).send({ error: 'Ungültiges Bildformat' });
    // EXIF/XMP (GPS, device, timestamps) must not be stored or served back (#451).
    // A file that is not a well-formed JPEG/PNG/WebP container cannot be scrubbed
    // reliably, so it is refused rather than stored as is.
    const buf = scrubImage(original);
    if (!buf) return reply.code(400).send({ error: 'Ungültiges Bildformat' });
    const ext      = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
    const filename = `${uuidv4()}.${ext}`;
    const tmp      = path.join(PHOTOS_DIR, `${filename}.tmp`);
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, path.join(PHOTOS_DIR, filename));
    // The uploader owns the file from here on (#352), which is also what lets
    // a client preview it before any record references it. An X-Api-Key
    // upload names no account, so its photo stays governed by references.
    if (!request.headers['x-api-key']) {
      recordPhotoOwner(filename, (request.user as { username: string }).username);
    }
    return { filename };
  });

  // DELETE /api/photos/:filename
  app.delete('/api/photos/:filename', {
    preHandler: requireApiKeyOrJwt,
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const { filename } = request.params as { filename: string };
    // Require a single `name.ext` segment — rejects bare "." / ".." and anything
    // that could resolve outside PHOTOS_DIR before we even build the path.
    if (!/^[\w-]+\.\w+$/.test(filename)) return reply.code(400).send({ error: 'Ungültiger Dateiname' });
    const photosRoot = path.resolve(PHOTOS_DIR);
    const p = path.resolve(photosRoot, filename);
    if (!p.startsWith(photosRoot + path.sep)) return reply.code(400).send({ error: 'Ungültiger Dateiname' });
    // requireApiKeyOrJwt returns early on the X-Api-Key path without setting
    // request.user — that credential is already root-level (same trust as
    // upload/GET /api/photos/token), so it bypasses the ownership check
    // below. On the JWT path the same rule as reading applies (#343, #352).
    if (!request.headers['x-api-key']) {
      const { username } = request.user as { username: string };
      if (!canAccessPhoto(username, filename)) {
        return reply.code(403).send({ error: 'Kein Zugriff auf dieses Foto' });
      }
    }
    if (fs.existsSync(p)) fs.unlinkSync(p);
    forgetPhotoOwner(filename);
    return { ok: true };
  });

  // GET /api/version
  app.get('/api/version', {
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
  }, async () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf-8')) as { version: string };
    return { version: pkg.version };
  });

  // GET /api/update/check — prüft GitHub auf neue Version
  app.get('/api/update/check', {
    preHandler: requireApiKeyOrAdminJwt,
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
  }, async () => {
    // Deliberately independent of git: a deployment that cannot update itself
    // must still be able to see that a new version exists. Deriving owner/repo
    // from `git remote` and bailing out with updateAvailable: false when that
    // failed is what made the container instance report "aktuell" while it was
    // three releases behind (#340).
    const { repoSlug, selfUpdate, selfUpdateReason } = deployment();
    const [owner, repo] = repoSlug.split('/');
    const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf-8')) as { version: string };
    const current = pkg.version;

    // Harter Gesamt-Timeout: antwortet spätestens nach 8s um Nginx-Timeout zu vermeiden
    const deadline = new Promise<null>(resolve => setTimeout(() => resolve(null), 8_000));

    const fetchLatest = async (): Promise<string | null> => {
      try {
        const rel = JSON.parse(await httpsGet(`https://api.github.com/repos/${owner}/${repo}/releases/latest`)) as { tag_name?: string };
        return rel.tag_name?.replace(/^v/, '') ?? null;
      } catch { /* ignore */ }
      try {
        const tags = JSON.parse(await httpsGet(`https://api.github.com/repos/${owner}/${repo}/tags`)) as { name: string }[];
        const semver = tags.map(t => t.name).filter(t => /^v?\d+\.\d+\.\d+$/.test(t));
        semver.sort((a, b) => {
          const parse = (v: string) => v.replace(/^v/, '').split('.').map(Number);
          const [ma, mi, pa] = parse(a);
          const [mb, mi2, pb] = parse(b);
          return mb - ma || mi2 - mi || pb - pa;
        });
        return semver[0]?.replace(/^v/, '') ?? null;
      } catch { /* ignore */ }
      return null;
    };

    const latestVersion = await Promise.race([fetchLatest(), deadline]);
    const semverGt = (a: string, b: string): boolean => {
      // Strip pre-release suffixes (e.g. "-rc.1") before parsing - otherwise
      // Number("0-rc") is NaN and every comparison against a running
      // pre-release build silently evaluates to false (#203).
      const p = (v: string) => v.split('-')[0].split('.').map(Number);
      const [aMaj, aMin, aPat] = p(a);
      const [bMaj, bMin, bPat] = p(b);
      return aMaj !== bMaj ? aMaj > bMaj : aMin !== bMin ? aMin > bMin : aPat > bPat;
    };
    const updateAvailable = latestVersion ? semverGt(latestVersion, current) : false;
    return { current, latestVersion, updateAvailable, selfUpdate, selfUpdateReason };
  });

  // GET /api/update/status — Fortschritt/Ergebnis des letzten Update-Laufs
  // POST /api/update/apply answers before it has done anything, so this is the
  // only way a client can tell a finished update from one that died at step 1
  // — which is how the tsup/NODE_ENV failure stayed invisible for a month
  // (#335). Survives the restart at the end of a successful update because the
  // state file lives in DATA_DIR, so the UI still finds the result afterwards.
  app.get('/api/update/status', {
    preHandler: requireApiKeyOrAdminJwt,
    config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
  }, async () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf-8')) as { version: string };
    return { version: pkg.version, update: readUpdateState(DATA_DIR) };
  });

  // POST /api/update/apply — fetch + reset + rebuild + restart
  // Antwortet sofort, Build läuft im Hintergrund (verhindert Nginx-Timeout);
  // der Fortschritt ist über GET /api/update/status abrufbar.
  // TRUST BOUNDARY: this resets to whatever HEAD of origin/main currently is -
  // no signature/tag pinning - and npm install runs arbitrary postinstall
  // scripts. requireApiKey is therefore a de facto root/RCE credential, not
  // a normal API key (see #73). Treat API_KEY accordingly; the alternative
  // (pinning to signed release tags) is a deliberate product decision, not
  // made here.
  app.post('/api/update/apply', {
    preHandler: requireApiKeyOrAdminReconfirm,
    config: { rateLimit: { max: 3, timeWindow: '5 minutes' } },
  }, async (request, reply) => {
    // Refuse up front rather than starting a run whose first `git fetch` is
    // guaranteed to die with ENOENT. The client hides the button on this
    // signal too; this is the backstop for API-key callers (#340).
    const { selfUpdate, selfUpdateReason } = deployment();
    if (selfUpdate === 'unsupported') {
      return reply.code(409).send({ error: selfUpdateReason ?? 'Dieses Deployment kann sich nicht selbst aktualisieren.' });
    }

    reply.send({ ok: true });

    // void: the reply is already sent, so nothing awaits this — but runUpdate()
    // is async since #338 (it no longer blocks the event loop), so the result
    // has to be awaited *somewhere* or a failing step would surface as an
    // unhandled rejection instead of a recorded state.
    setImmediate(() => void (async () => {
      try {
        const state = await runUpdate({
          appRoot: APP_ROOT,
          dataDir: DATA_DIR,
          publicDir: path.join(process.cwd(), 'public'),
        });
        if (state.phase !== 'success') {
          console.error(`Update step failed — "${state.step}" (exit ${state.exitCode}):`, state.error);
          return;
        }

        setTimeout(() => {
          // Restart=always in the systemd unit brings the process back
          // automatically - no need to call `systemctl restart` (which would
          // require root, or a sudo/polkit rule the service shouldn't need
          // just to restart itself, see #71).
          process.exit(0);
        }, 300);
      } catch (e: unknown) {
        // runUpdate() records its own failures; this only catches something
        // unforeseen around it, so the state file gets the news too.
        const message = e instanceof Error ? e.message : String(e);
        console.error('Update failed:', message);
        writeUpdateState(DATA_DIR, {
          phase: 'failed', step: 'Update', stepIndex: 0, totalSteps: 0,
          startedAt: Date.now(), updatedAt: Date.now(), finishedAt: Date.now(),
          exitCode: null, error: message,
        });
      }
    })());
  });

  // POST /api/admin/api-key/rotate — replace the admin API key
  // Authorized with the *current* key, so an operator who still holds it can
  // invalidate a leaked copy without shell access to the box. Previously the
  // only rotation path was `rm data/.api_key` plus a restart (#108).
  app.post('/api/admin/api-key/rotate', {
    preHandler: requireApiKeyOrAdminJwt,
    config: { rateLimit: { max: 5, timeWindow: '1 hour' } },
  }, async (request) => {
    const apiKey = rotateApiKey();
    console.warn('[SECURITY] Admin API key rotated — every previously issued key is now invalid.');
    // request.user is only set on the admin-JWT path; requireApiKeyOrAdminJwt
    // returns early for a valid X-Api-Key without populating it.
    const actor = (request.user as { username?: string } | undefined)?.username ?? 'api-key';
    logAdminAction(actor, 'api_key.rotated');
    // Returned once, in the response to the authenticated rotation request
    // itself: the caller needs it to keep working, and it is never recoverable
    // from this endpoint again (only from data/.api_key on the host).
    return { apiKey, rotatedAt: Date.now() };
  });

  // GET /api/logs — systemd journal
  app.get('/api/logs', {
    preHandler: requireApiKeyOrAdminJwt,
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (request) => {
    // parseInt returns NaN for junk like ?lines=abc, and Math.min(NaN, 500) is
    // NaN — which used to reach journalctl as the literal string "NaN".
    const requested = Number.parseInt((request.query as { lines?: string }).lines ?? '100', 10);
    const lines = Number.isFinite(requested) ? Math.min(Math.max(requested, 1), 500) : 100;

    const args = ['-u', SERVICE_NAME, '-n', String(lines), '--no-pager', '--output=short-iso'];
    // install.sh grants exactly this invocation via /etc/sudoers.d, instead of
    // putting the service user in the systemd-journal group — which would have
    // granted read access to the whole system journal, not just our own unit
    // (#110). Fall back to a direct call so deployments that provision journal
    // access some other way (or run the server as root) keep working.
    let r = spawnSync('sudo', ['-n', 'journalctl', ...args], { stdio: 'pipe', timeout: 6000 });
    if (r.error || r.status !== 0) {
      r = spawnSync('journalctl', args, { stdio: 'pipe', timeout: 6000 });
    }
    if (r.status === 0) return { logs: r.stdout?.toString() ?? '', lines };
    return { logs: r.stderr?.toString().trim() || 'journalctl nicht verfügbar', lines, error: true };
  });

  // ── Admin panel (#173) ─────────────────────────────────────────────────────────

  // POST /api/admin/bootstrap — exchange the root X-Api-Key for an admin
  // session, once. Even though migrateFirstUserToAdmin()/first-user-at-register
  // already cover the realistic upgrade/fresh-install paths without this, the
  // issue explicitly asks for an explicit "use the key once" affordance. The
  // idempotent guard below is what makes "used once" an enforced server-side
  // fact, not just a UI convention.
  app.post('/api/admin/bootstrap', {
    preHandler: requireApiKey,
    config: { rateLimit: { max: 5, timeWindow: '15 minutes' } },
  }, async (request, reply) => {
    if (countAdmins() > 0) {
      return reply.code(409).send({ error: 'Admin-Konto existiert bereits' });
    }
    const { username, password } = request.body as { username?: string; password?: string };
    if (!username || !password || password.length < 8) {
      return reply.code(400).send({ error: 'username und password (min 8 Zeichen) erforderlich' });
    }
    // Only enforced for the create-user branch below (`existing` is
    // untouched) — an already-existing account must keep working here
    // however it was historically named.
    const usernameErr = usernameError(username);
    if (!getUser(username) && usernameErr) {
      return reply.code(400).send({ error: usernameErr });
    }
    const name = canonicalUsername(username);
    // If the account already exists, promoting it to admin and handing back
    // a session must not happen without proving knowledge of *that account's*
    // real password - the length check above only validates a fresh
    // password for the create-user branch, it says nothing about `existing`.
    // (PR #216 review item 2 - currently unreachable in practice since it
    // needs countAdmins() === 0 with an existing user, which
    // migrateFirstUserToAdmin() already prevents at every startup, but this
    // must not rely on that invariant alone.)
    const existing = getUser(name);
    if (existing) {
      if (!verifyPassword(password, existing.password_hash)) {
        return reply.code(401).send({ error: 'Passwort ungültig' });
      }
      setUserRole(name, 'admin');
    } else {
      createUser(name, hashPassword(password), 'admin');
    }
    logAdminAction(name, 'bootstrap.admin_created', name);
    const user = getUser(name)!;
    // Promoting the role is the root key holder's prerogative (they own the
    // filesystem anyway), but handing back a *session* must not skip the second
    // factor: an account with TOTP enabled gets the same mfaRequired challenge
    // POST /api/auth/login returns, never real tokens. Without this, whoever
    // holds the API key plus a username could mint an admin session for a
    // 2FA-protected account without ever touching its authenticator (#174).
    if (user.totp_enabled) {
      return { mfaRequired: true, challengeToken: issueMfaChallenge(user.username, user.token_version ?? 0) };
    }
    return issueTokens(user.username, user.token_version ?? 0, reply);
  });

  // GET /api/admin/users
  app.get('/api/admin/users', {
    preHandler: requireAdmin,
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async () => {
    return { users: listUsers() };
  });

  // POST /api/admin/users — admin-created accounts always bypass the
  // allowRegistration gate (an admin adding a household member isn't "open
  // registration"); reuses the same password-length rule as self-registration.
  app.post('/api/admin/users', {
    preHandler: requireAdmin,
    config: { rateLimit: { max: 20, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const { username: actor } = request.user as { username: string };
    const { username, password, role } = request.body as { username?: string; password?: string; role?: UserRole };
    if (!username || !password || password.length < 8) {
      return reply.code(400).send({ error: 'username und password (min 8 Zeichen) erforderlich' });
    }
    const usernameErr = usernameError(username);
    if (usernameErr) return reply.code(400).send({ error: usernameErr });
    if (role !== undefined && role !== 'admin' && role !== 'user') {
      return reply.code(400).send({ error: 'role muss "admin" oder "user" sein' });
    }
    if (getUser(username)) return reply.code(409).send({ error: 'Benutzer existiert bereits' });
    const name = canonicalUsername(username);
    createUser(name, hashPassword(password), role ?? 'user');
    logAdminAction(actor, 'user.created', name, { role: role ?? 'user' });
    return { ok: true };
  });

  // PATCH /api/admin/users/:username/role
  app.patch('/api/admin/users/:username/role', {
    preHandler: requireAdmin,
    config: { rateLimit: { max: 30, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const { username: actor } = request.user as { username: string };
    const { username } = request.params as { username: string };
    const { role } = request.body as { role?: UserRole };
    if (role !== 'admin' && role !== 'user') {
      return reply.code(400).send({ error: 'role muss "admin" oder "user" sein' });
    }
    const target = getUser(username);
    if (!target) return reply.code(404).send({ error: 'Benutzer nicht gefunden' });
    // Last-admin protection, enforced server-side — never trust a
    // client-side disabled button alone (#173 §6).
    if (role === 'user' && isAdmin(username) && countAdmins() <= 1) {
      return reply.code(409).send({ error: 'Der letzte Admin kann nicht entfernt werden' });
    }
    setUserRole(username, role);
    if (role === 'user') {
      // Demotion is security-relevant: force re-login, same semantics as
      // every other bumpTokenVersion() call in this file.
      bumpTokenVersion(username);
    }
    logAdminAction(actor, 'user.role_changed', username, { role });
    return { ok: true };
  });

  // DELETE /api/admin/users/:username
  app.delete('/api/admin/users/:username', {
    preHandler: requireAdmin,
    config: { rateLimit: { max: 20, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const { username: actor } = request.user as { username: string };
    const { username } = request.params as { username: string };
    const target = getUser(username);
    if (!target) return reply.code(404).send({ error: 'Benutzer nicht gefunden' });
    if (sameUsername(username, actor)) {
      return reply.code(409).send({ error: 'Das eigene Konto kann nicht gelöscht werden' });
    }
    if (isAdmin(username) && countAdmins() <= 1) {
      return reply.code(409).send({ error: 'Der letzte Admin kann nicht gelöscht werden' });
    }
    // Login gone and collection renamed at once; the renamed file and the account's
    // photo files are recorded and purged 30 days later (#463, retention.ts).
    adminDeleteAccount(username);
    // Orphan cleanup: schedules are keyed by username since #353, so the
    // deleted user's own schedule (if any) simply goes with it — nothing else
    // can be pointing at it.
    deleteScheduleConfig(username);
    logAdminAction(actor, 'user.deleted', username);
    return { ok: true };
  });

  // GET /api/admin/settings — read-only display values plus, for the hard
  // env-only settings (§1), a trailing `env` block the UI badges as
  // requiresRestart. Secrets are never returned — only booleans/`source` tags.
  app.get('/api/admin/settings', {
    preHandler: requireAdmin,
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async () => {
    const settings = getServerSettings();
    const envAllowRegistration = process.env.ALLOW_REGISTRATION === 'true';
    const allowRegistrationSource = settings.allowRegistration !== undefined
      ? 'panel' : (process.env.ALLOW_REGISTRATION !== undefined ? 'env' : 'default');
    const smtp = settings.smtp;
    const smtpPort = smtp?.port || Number.parseInt(process.env.SMTP_PORT ?? '587', 10);
    const sender = mailSender();
    return {
      allowRegistration: settings.allowRegistration ?? envAllowRegistration,
      allowRegistrationSource,
      smtp: {
        host: smtp?.host || process.env.SMTP_HOST || '',
        port: smtpPort,
        user: smtp?.user || process.env.SMTP_USER || '',
        from: smtp?.from || process.env.SMTP_FROM || '',
        secure: smtp?.secure ?? (smtpPort === 465),
        hasPassword: !!(smtp?.pass || process.env.SMTP_PASS),
        source: smtp ? 'panel' : (process.env.SMTP_HOST ? 'env' : 'default'),
        // The sender mails really use, which `from` does not show when it is the SMTP user (#554).
        // `fromProblem` is a German sentence while no mail can be sent with it. All three are null
        // while mail is not configured.
        effectiveFrom: sender?.from ?? null,
        fromSource: sender?.source ?? null,
        fromProblem: sender?.problem ?? null,
      },
      // MAIL_DAILY_LIMIT (env only) and what the last 24 hours used of it; null = no limit.
      mailLimit: mailLimitStatus(),
      // Read live by appBaseUrl() since #324 S17; the flag stays for older clients.
      appUrl: settings.appUrl || process.env.APP_URL || '',
      appUrlSource: settings.appUrl ? 'panel' : (process.env.APP_URL ? 'env' : 'default'),
      appUrlRequiresRestart: false,
      // No env-var fallback for these three, so the source is only panel or default (#324).
      photoUploadsEnabled: photoUploadsAllowed(),
      photoUploadsEnabledSource: settings.photoUploadsEnabled !== undefined ? 'panel' : 'default',
      aiEnabled: aiAllowed(),
      aiEnabledSource: settings.aiEnabled !== undefined ? 'panel' : 'default',
      publicInstance: publicInstanceEnabled(),
      publicInstanceSource: settings.publicInstance?.enabled !== undefined ? 'panel' : 'default',
      registrationPow: registrationPowEnabled(),
      registrationPowSource: settings.registrationPow !== undefined ? 'panel' : 'default',
      // Passkeys (#228): the effective relying party and how many stored passkeys are
      // bound to a different one, i.e. dead since the App-URL or the domain changed.
      webauthnRpId: settings.webauthnRpId ?? '',
      movingNotice: settings.movingNotice ?? null,
      passkeys: passkeyAdminView(),
      ai: aiSettingsView(getAiConfig()),
      env: {
        port: PORT,
        allowedOrigin: ALLOWED_ORIGIN,
        serviceName: SERVICE_NAME,
        dataDir: DATA_DIR,
        jwtAccessTtl: ACCESS_TOKEN_TTL,
        jwtRefreshTtl: REFRESH_TOKEN_TTL,
      },
    };
  });

  // POST /api/admin/settings — `smtp.pass` omitted means "keep current value",
  // the same "undefined means unchanged" convention POST /api/ai/settings
  // already uses. A new `smtp.from` must be an address nodemailer can send with (400);
  // the value already in force is accepted as it is, because the web app always sends the
  // whole SMTP block and must still be able to save everything else (#554).
  app.post('/api/admin/settings', {
    preHandler: requireAdmin,
    config: { rateLimit: { max: 20, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const { username: actor } = request.user as { username: string };
    const body = request.body as Partial<{
      allowRegistration: boolean;
      smtp: Partial<{ host: string; port: number; user: string; pass: string; from: string; secure: boolean }>;
      appUrl: string;
      photoUploadsEnabled: boolean;
      aiEnabled: boolean;
      publicInstance: boolean;
      registrationPow: boolean;
      webauthnRpId: string;
      /** Removes every stored passkey bound to an RP ID other than the effective one. */
      dropStalePasskeys: boolean;
      /** An empty `url` removes the notice. */
      movingNotice: { url: string; date?: string };
    }>;
    const current = getServerSettings();
    const next: ServerSettings = { ...current };

    if (body.allowRegistration !== undefined) next.allowRegistration = !!body.allowRegistration;

    if (body.appUrl !== undefined) {
      const appUrl = String(body.appUrl).trim().replace(/\/$/, '');
      // It ends up as the base of every link in a mail, so only a plain http(s) origin
      // with an optional path; '' clears it and falls back to APP_URL.
      if (appUrl) {
        let parsed: URL | null = null;
        try { parsed = new URL(appUrl); } catch { /* handled below */ }
        if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
          || parsed.search || parsed.hash || parsed.username || parsed.password) {
          return reply.code(400).send({ error: 'App-URL muss eine http(s)-Adresse ohne Query und Fragment sein' });
        }
      }
      next.appUrl = appUrl;
    }

    if (body.photoUploadsEnabled !== undefined) next.photoUploadsEnabled = !!body.photoUploadsEnabled;
    if (body.aiEnabled !== undefined) next.aiEnabled = !!body.aiEnabled;
    if (body.publicInstance !== undefined) next.publicInstance = { ...current.publicInstance, enabled: !!body.publicInstance };
    if (body.registrationPow !== undefined) next.registrationPow = !!body.registrationPow;
    if (body.webauthnRpId !== undefined) {
      const rpId = String(body.webauthnRpId).trim().toLowerCase();
      if (rpId && !isValidRpId(rpId)) {
        return reply.code(400).send({ error: 'Passkey-Domain muss ein Hostname sein, z. B. example.de' });
      }
      next.webauthnRpId = rpId || undefined;
    }

    if (body.movingNotice !== undefined) {
      const moving = parseMovingNotice(body.movingNotice);
      if ('error' in moving) return reply.code(400).send({ error: moving.error });
      next.movingNotice = moving.notice ?? undefined;
    }

    if (body.smtp) {
      const currentSmtp = current.smtp;
      const port = body.smtp.port !== undefined ? Number(body.smtp.port) : (currentSmtp?.port ?? 587);
      if (!Number.isFinite(port) || port <= 0 || port > 65535) {
        return reply.code(400).send({ error: 'smtp.port muss eine gültige Portnummer sein' });
      }
      const from = body.smtp.from !== undefined ? body.smtp.from.trim() : (currentSmtp?.from ?? '');
      // What GET /api/admin/settings returned as `from`, so the page sends it back unchanged.
      const shownFrom = (currentSmtp?.from || process.env.SMTP_FROM || '').trim();
      const fromProblem = from && from !== shownFrom ? senderProblem(from) : null;
      if (fromProblem) {
        return reply.code(400).send({ error: `${fromProblem} Möglich ist zum Beispiel mail@example.org oder Name <mail@example.org>.` });
      }
      next.smtp = {
        host: body.smtp.host !== undefined ? body.smtp.host.trim() : (currentSmtp?.host ?? ''),
        port,
        user: body.smtp.user !== undefined ? body.smtp.user.trim() : (currentSmtp?.user ?? ''),
        // Omitting pass keeps the stored value untouched.
        pass: body.smtp.pass !== undefined ? body.smtp.pass : (currentSmtp?.pass ?? ''),
        from,
        secure: body.smtp.secure !== undefined ? !!body.smtp.secure : currentSmtp?.secure,
      };
    }

    setServerSettings(next);
    let droppedPasskeys = 0;
    if (body.dropStalePasskeys) droppedPasskeys = dropStalePasskeys();
    // Never log the actual values of secret fields — only that they changed.
    logAdminAction(actor, 'server_settings.updated', undefined, {
      allowRegistration: body.allowRegistration !== undefined,
      appUrl: body.appUrl !== undefined,
      photoUploadsEnabled: body.photoUploadsEnabled !== undefined,
      aiEnabled: body.aiEnabled !== undefined,
      publicInstance: body.publicInstance !== undefined,
      registrationPow: body.registrationPow !== undefined,
      webauthnRpId: body.webauthnRpId !== undefined,
      movingNotice: body.movingNotice !== undefined,
      droppedPasskeys: body.dropStalePasskeys ? droppedPasskeys : undefined,
      smtp: body.smtp !== undefined ? Object.keys(body.smtp) : undefined,
    });
    return { ok: true };
  });

  // POST /api/admin/settings/smtp/test — accepts an inline config override so
  // an admin can test before saving.
  app.post('/api/admin/settings/smtp/test', {
    preHandler: requireAdmin,
    config: { rateLimit: { max: 5, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const { username: actor } = request.user as { username: string };
    const body = request.body as {
      toEmail?: string;
      host?: string; port?: number; user?: string; pass?: string; from?: string; secure?: boolean;
    };
    const toEmail = (body.toEmail ?? '').trim();
    if (!toEmail || !isValidEmail(toEmail)) {
      return reply.code(400).send({ error: 'toEmail fehlt oder ist ungültig' });
    }
    try {
      await sendTestEmail(toEmail, {
        host: body.host, port: body.port, user: body.user, pass: body.pass, from: body.from, secure: body.secure,
      });
    } catch (e: unknown) {
      if (e instanceof MailLimitError) return reply.code(429).send({ error: e.message });
      return reply.code(502).send({ error: e instanceof Error ? e.message : 'Test-E-Mail konnte nicht gesendet werden' });
    }
    logAdminAction(actor, 'smtp.test_sent', toEmail);
    return { ok: true };
  });

  // POST /api/admin/settings/ai/test — minimal 1-request connectivity check.
  app.post('/api/admin/settings/ai/test', {
    preHandler: requireAdmin,
    config: { rateLimit: { max: 10, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const { provider } = request.body as { provider?: AiConfig['provider'] };
    if (provider !== 'openrouter' && provider !== 'gemini') {
      return reply.code(400).send({ error: 'provider muss "openrouter" oder "gemini" sein' });
    }
    try {
      const result = await testAiConnection(provider);
      return { ok: true, model: result.model };
    } catch (e: unknown) {
      return reply.code(502).send({ error: e instanceof Error ? e.message : 'KI-Verbindung fehlgeschlagen' });
    }
  });

  // GET /api/admin/audit
  app.get('/api/admin/audit', {
    preHandler: requireAdmin,
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async () => {
    return { entries: getAuditLog() };
  });

  // ── v3 Sync-Endpoints (JWT) ────────────────────────────────────────────────

  // ── User profile (JWT) ────────────────────────────────────────────────────────

  // GET /api/auth/me
  app.get('/api/auth/me', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
  }, async (request) => {
    const { username } = request.user as { username: string };
    const user = getUser(username);
    return {
      username,
      email: user?.email ?? null,
      emailVerified: !!user?.email_verified,
      smtpConfigured: isEmailConfigured(),
      totpEnabled: !!user?.totp_enabled,
      recoveryCodesRemaining: user?.recovery_codes?.length ?? 0,
      // An old server simply omits `role`; the client treats a missing role as
      // non-admin and hides the Admin tab — no error, degrades gracefully (#173).
      role: user?.role ?? 'user',
    };
  });

  // PATCH /api/auth/me — changes the account e-mail. The address is the recovery channel (password
  // reset goes to it), so changing it needs the current password, like removing it
  // (POST /api/auth/email/remove) and deleting the account: a stolen access token alone must not
  // be able to point the recovery at a mailbox the thief controls (#475). Same check, same limit
  // (5 per 15 minutes) and same answer (403 "Passwort falsch") as the other two. A save that
  // changes nothing needs no password and does nothing. The new address is unverified until its
  // link is opened, every link mailed earlier (reset, verification) stops working, and the old
  // address, if it was verified, is told.
  app.patch('/api/auth/me', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 5, timeWindow: '15 minutes' } },
  }, async (request, reply) => {
    const { username } = request.user as { username: string };
    const { email } = (request.body ?? {}) as { email?: unknown };
    if (typeof email !== 'string' || !email || !isValidEmail(email)) {
      return reply.code(400).send({ error: 'Ungültige E-Mail-Adresse' });
    }
    const user = getUser(username);
    if (!user) return reply.code(404).send({ error: 'Konto nicht gefunden' });
    const address = email.trim().toLowerCase();
    if (user.email === address) return { ok: true, verificationSent: false };
    if (!reauthOk(reply, user, request.body)) return reply;
    // At most MAX_EMAIL_CHANGES_PER_DAY changes per account and 24 h (#483): each one mails a
    // verification link to whatever address was typed, so A→B→A must not become a mail cannon.
    const now = Date.now();
    const changes = recent(user.email_changes_at, now);
    if (changes.length >= MAX_EMAIL_CHANGES_PER_DAY) {
      return reply.code(429).send({ error: 'Du hast die Adresse in den letzten 24 Stunden schon zu oft geändert. Bitte versuche es später noch einmal.' });
    }
    const previous = user.email_verified && user.email ? user.email : null;
    updateUserEmail(username, address);
    patchUser(username, { email_changes_at: [...changes, now] });
    // Audit trail without the address (#482).
    logAdminAction(username, 'account.email_changed', username);
    // Every other session ends (#480): whoever changed the recovery address should be the only
    // one still signed in. The caller gets a fresh pair, like after turning 2FA off.
    const tokens = issueTokens(username, bumpTokenVersion(username), reply);
    // A failed mail must not fail the change, which is already saved.
    if (previous && accountMailAvailable()) {
      const mail = emailChangedMail(appName(), username, address);
      try {
        await sendHtmlEmail(previous, mail.subject, mail.html);
      } catch (e) {
        logAccountMailError('e-mail change notice', e);
      }
    }
    // A new address gets a verification mail right away (#324 S19), unless that address already
    // got too many today (#483).
    const verification = await sendVerificationMail(username);
    return {
      ok: true,
      verificationSent: verification === 'sent',
      ...(verification === 'throttled' ? { verificationThrottled: true } : {}),
      ...tokens,
    };
  });

  // ── Passkeys (#228) ─────────────────────────────────────────────────────────────
  //
  // Opt-in, next to password and TOTP; the password always stays valid, so removing
  // the last passkey locks nobody out. A passkey login requires user verification
  // (PIN, fingerprint, face), which makes it two factors by itself — so it issues
  // tokens directly and never passes through the TOTP step. Nothing before the final
  // verify ever returns a token: the options calls only hand out a challenge.

  const passkeyChallenges = new ChallengeStore();

  function relyingParty(): ReturnType<typeof resolveRelyingParty> {
    return resolveRelyingParty(appBaseUrl(), getServerSettings().webauthnRpId);
  }

  function passkeyAdminView() {
    const rp = relyingParty();
    const all = findUsers((u) => !!u.webauthn_credentials?.length).flatMap((u) => u.webauthn_credentials ?? []);
    const current = typeof rp === 'string' ? null : rp.rpId;
    return {
      rpId: current,
      origin: typeof rp === 'string' ? null : rp.origin,
      problem: typeof rp === 'string' ? relyingPartyProblemText(rp) : null,
      total: all.length,
      stale: all.filter((c) => c.rpId !== current).length,
    };
  }

  function dropStalePasskeys(): number {
    const rp = relyingParty();
    const current = typeof rp === 'string' ? null : rp.rpId;
    let dropped = 0;
    for (const u of findUsers((x) => !!x.webauthn_credentials?.length)) {
      const keep = (u.webauthn_credentials ?? []).filter((c) => c.rpId === current);
      dropped += (u.webauthn_credentials?.length ?? 0) - keep.length;
      patchUser(u.username, { webauthn_credentials: keep.length ? keep : undefined });
    }
    return dropped;
  }

  function requireRelyingParty(reply: FastifyReply): RelyingParty | null {
    const rp = relyingParty();
    if (typeof rp === 'string') {
      void reply.code(409).send({ error: relyingPartyProblemText(rp) });
      return null;
    }
    return rp;
  }

  // GET /api/auth/passkeys — the caller's passkeys, and whether adding one can work here.
  app.get('/api/auth/passkeys', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (request) => {
    const { username } = request.user as { username: string };
    const rp = relyingParty();
    const list = getUser(username)?.webauthn_credentials ?? [];
    return {
      available: typeof rp !== 'string',
      reason: typeof rp === 'string' ? relyingPartyProblemText(rp) : null,
      passkeys: list.map((c) => ({
        id: c.id, name: c.name, createdAt: c.createdAt, lastUsedAt: c.lastUsedAt ?? null,
        // Bound to a different domain than the current one: listed so it can be removed.
        stale: typeof rp === 'string' || c.rpId !== rp.rpId,
      })),
    };
  });

  app.post('/api/auth/passkeys/register/options', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 10, timeWindow: '15 minutes' } },
  }, async (request, reply) => {
    const { username } = request.user as { username: string };
    const rp = requireRelyingParty(reply);
    if (!rp) return reply;
    const user = getUser(username);
    if (!user) return reply.code(404).send({ error: 'Konto nicht gefunden' });
    // Re-auth before a challenge is handed out (#478): a passkey signs in without password or
    // TOTP and survives a password reset, so a stolen access token must not be able to add one.
    // register/verify needs a challenge from here, so it is covered too.
    if (!reauthOk(reply, user, request.body)) return reply;
    let userId = user.webauthn_user_id;
    if (!userId) {
      userId = toBase64Url(crypto.randomBytes(16));
      patchUser(username, { webauthn_user_id: userId });
    }
    const options = await generateRegistrationOptions({
      rpName: resolveBranding(getBranding()).title,
      rpID: rp.rpId,
      userName: username,
      userID: fromBase64Url(userId),
      attestationType: 'none',
      // An authenticator that already holds one of this account's passkeys is refused,
      // rather than silently creating a second one on the same device.
      excludeCredentials: (user.webauthn_credentials ?? [])
        .filter((c) => c.rpId === rp.rpId)
        .map((c) => ({ id: c.id, transports: c.transports })),
      // Discoverable, so signing in needs no username first.
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    passkeyChallenges.put(options.challenge, { kind: 'register', username, expires: Date.now() + CHALLENGE_TTL_MS });
    return options;
  });

  app.post('/api/auth/passkeys/register/verify', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 10, timeWindow: '15 minutes' } },
  }, async (request, reply) => {
    const { username } = request.user as { username: string };
    const rp = requireRelyingParty(reply);
    if (!rp) return reply;
    const { response, name } = (request.body ?? {}) as { response?: RegistrationResponseJSON; name?: unknown };
    if (!response || typeof response !== 'object') return reply.code(400).send({ error: 'Antwort des Geräts fehlt' });
    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response,
        expectedChallenge: (c) => passkeyChallenges.take(c, 'register', username),
        expectedOrigin: rp.origin,
        expectedRPID: rp.rpId,
        requireUserVerification: true,
      });
    } catch (e) {
      return reply.code(400).send({ error: `Passkey nicht angenommen: ${e instanceof Error ? e.message : 'Fehler'}` });
    }
    if (!verification.verified) return reply.code(400).send({ error: 'Passkey nicht angenommen' });
    const { credential } = verification.registrationInfo;
    const user = getUser(username);
    if (!user) return reply.code(404).send({ error: 'Konto nicht gefunden' });
    const existing = user.webauthn_credentials ?? [];
    if (findUsers((u) => (u.webauthn_credentials ?? []).some((c) => c.id === credential.id)).length) {
      return reply.code(409).send({ error: 'Dieser Passkey ist bereits registriert' });
    }
    const label = typeof name === 'string' && name.trim() ? name.trim().slice(0, 60) : `Passkey ${existing.length + 1}`;
    const stored: StoredPasskey = {
      id: credential.id,
      publicKey: toBase64Url(credential.publicKey),
      counter: credential.counter,
      transports: credential.transports,
      name: label,
      rpId: rp.rpId,
      createdAt: Date.now(),
    };
    patchUser(username, { webauthn_credentials: [...existing, stored] });
    logAdminAction(username, 'account.passkey_added', username);
    await sendPasskeyNotice(username, 'added', stored.name);
    return { ok: true, id: stored.id, name: stored.name };
  });

  app.delete('/api/auth/passkeys/:id', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 20, timeWindow: '15 minutes' } },
  }, async (request, reply) => {
    const { username } = request.user as { username: string };
    const { id } = request.params as { id: string };
    const user = getUser(username);
    if (!user) return reply.code(404).send({ error: 'Konto nicht gefunden' });
    // Re-auth (#478): removing the owner's passkeys is part of taking an account over.
    if (!reauthOk(reply, user, request.body)) return reply;
    const list = user.webauthn_credentials ?? [];
    const removed = list.find((c) => c.id === id);
    if (!removed) return reply.code(404).send({ error: 'Passkey nicht gefunden' });
    const keep = list.filter((c) => c.id !== id);
    patchUser(username, { webauthn_credentials: keep.length ? keep : undefined });
    logAdminAction(username, 'account.passkey_removed', username);
    await sendPasskeyNotice(username, 'removed', removed.name);
    return { ok: true };
  });

  /**
   * Tells the account's verified address that a passkey was added or removed (#478). No link, like
   * the e-mail change notice. A failed mail is logged and does not fail the change.
   */
  async function sendPasskeyNotice(username: string, kind: 'added' | 'removed', name: string): Promise<void> {
    const user = getUser(username);
    if (!user?.email || !user.email_verified || !isEmailConfigured()) return;
    const mail = passkeyChangedMail(appName(), username, kind, name);
    try {
      await sendHtmlEmail(user.email, mail.subject, mail.html);
    } catch (e) {
      logAccountMailError('passkey notice', e);
    }
  }

  // POST /api/auth/passkeys/login/options — public. No username: the passkeys are
  // discoverable, so the authenticator offers the accounts it holds, and nothing here
  // tells an anonymous caller which accounts exist.
  app.post('/api/auth/passkeys/login/options', {
    config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
  }, async (_request, reply) => {
    const rp = requireRelyingParty(reply);
    if (!rp) return reply;
    const options = await generateAuthenticationOptions({ rpID: rp.rpId, userVerification: 'required' });
    passkeyChallenges.put(options.challenge, { kind: 'login', expires: Date.now() + CHALLENGE_TTL_MS });
    return options;
  });

  app.post('/api/auth/passkeys/login/verify', {
    config: { rateLimit: { max: 10, timeWindow: '15 minutes' } },
  }, async (request, reply) => {
    const rp = requireRelyingParty(reply);
    if (!rp) return reply;
    const { response } = (request.body ?? {}) as { response?: AuthenticationResponseJSON };
    const refused = () => reply.code(401).send({ error: 'Anmeldung mit Passkey fehlgeschlagen' });
    if (!response || typeof response !== 'object' || typeof response.id !== 'string') return refused();
    const owner = findUsers((u) => (u.webauthn_credentials ?? []).some((c) => c.id === response.id && c.rpId === rp.rpId))[0];
    const stored = owner?.webauthn_credentials?.find((c) => c.id === response.id);
    if (!owner || !stored) {
      // Still spend the challenge, so an unknown credential cannot keep one alive.
      try {
        const clientData = JSON.parse(Buffer.from(response.response?.clientDataJSON ?? '', 'base64url').toString('utf-8')) as { challenge?: string };
        if (typeof clientData.challenge === 'string') passkeyChallenges.take(clientData.challenge, 'login');
      } catch { /* malformed: nothing to spend */ }
      return refused();
    }
    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response,
        expectedChallenge: (c) => passkeyChallenges.take(c, 'login'),
        expectedOrigin: rp.origin,
        expectedRPID: rp.rpId,
        credential: { id: stored.id, publicKey: fromBase64Url(stored.publicKey), counter: stored.counter, transports: stored.transports },
        requireUserVerification: true,
      });
    } catch {
      return refused();
    }
    if (!verification.verified) return refused();
    const credentials = (owner.webauthn_credentials ?? []).map((c) => (c.id === stored.id
      ? { ...c, counter: verification.authenticationInfo.newCounter, lastUsedAt: Date.now() }
      : c));
    patchUser(owner.username, { webauthn_credentials: credentials });
    return issueTokens(owner.username, owner.token_version ?? 0, reply);
  });

  // ── Self-service export and deletion (#324 S20, S21) ─────────────────────────

  // GET /api/me/export — everything the server holds about the caller, as JSON
  // (DSGVO Art. 15). Photos appear as filenames; the files themselves come with the
  // app's own ZIP export, and a second exporter here would only duplicate that.
  // Secrets stay out: no password hash, no TOTP secret, no token hashes.
  app.get('/api/me/export', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 5, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const { username } = request.user as { username: string };
    const user = getUser(username);
    if (!user) return reply.code(404).send({ error: 'Konto nicht gefunden' });
    const body = {
      exportedAt: new Date().toISOString(),
      account: {
        username: user.username,
        email: user.email ?? null,
        emailVerified: !!user.email_verified,
        createdAt: new Date(user.created_at).toISOString(),
        role: user.role ?? 'user',
        totpEnabled: !!user.totp_enabled,
      },
      reportSchedule: getScheduleConfig(username),
      collection: getData(username),
    };
    const stamp = new Date().toISOString().slice(0, 10);
    return reply
      .header('Content-Type', 'application/json; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="nagellacke-konto-${stamp}.json"`)
      .send(JSON.stringify(body, null, 2));
  });

  // POST /api/me/delete — the account deletes itself, after re-entering its password.
  // Erases rather than archives (eraseAccount in db.ts); the admin route keeps the
  // recoverable variant.
  app.post('/api/me/delete', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 5, timeWindow: '15 minutes' } },
  }, async (request, reply) => {
    const { username } = request.user as { username: string };
    const user = getUser(username);
    if (!user) return reply.code(404).send({ error: 'Konto nicht gefunden' });
    if (!reauthOk(reply, user, request.body)) return reply;
    // Same rule as the admin route: never leave accounts behind with nobody able to
    // administer them. The sole account of a server may go; the next registration then
    // bootstraps a new admin.
    if (isAdmin(username) && countAdmins() <= 1 && getUserCount() > 1) {
      return reply.code(409).send({ error: 'Du bist der letzte Admin. Mach zuerst ein anderes Konto zum Admin.' });
    }
    const result = eraseAccount(username);
    clearRefreshCookie(reply);
    // Logged under the account's own name, like an admin action on itself; no content.
    logAdminAction(username, 'account.self_deleted', username, result);
    return { ok: true };
  });

  // ── Password reset and address verification (#324 S17, S19) ──────────────────

  /** Both need SMTP and a base URL for the link; without either there is no way to deliver one. */
  function accountMailAvailable(): boolean {
    return isEmailConfigured() && appBaseUrl() !== '';
  }

  function appName(): string {
    return resolveBranding(getBranding()).title;
  }

  // Verification mails per target address and 24 h, across accounts (#483): the report
  // confirmation has had this since #449. In memory, like that one.
  const verificationAddressThrottle = new AddressThrottle(MAX_VERIFY_MAILS_PER_ADDRESS_PER_DAY);

  /**
   * Issues a fresh verification token and mails it: 'sent', 'throttled' (that address already got
   * MAX_VERIFY_MAILS_PER_ADDRESS_PER_DAY today), 'failed' (delivery), or 'none' (nothing to send:
   * no address, already verified, no mail delivery).
   */
  async function sendVerificationMail(username: string): Promise<'sent' | 'throttled' | 'failed' | 'none'> {
    const user = getUser(username);
    if (!user?.email || user.email_verified || !accountMailAvailable()) return 'none';
    // Before anything is recorded, so the user can ask again as soon as mail flows.
    if (mailLimitReached()) return 'failed';
    const now = Date.now();
    if (!verificationAddressThrottle.allowed(user.email, now)) return 'throttled';
    verificationAddressThrottle.record(user.email, now);
    const { token, hash } = newAccountToken();
    patchUser(username, { verify_hash: hash, verify_expires: now + VERIFY_TTL_MS, verify_sent_at: now });
    const mail = verifyMail(appName(), appBaseUrl(), username, token);
    try {
      await sendHtmlEmail(user.email, mail.subject, mail.html);
      return 'sent';
    } catch (e) {
      logAccountMailError('verification mail', e);
      return 'failed';
    }
  }

  // SMTP rejections usually quote the recipient; mailErrorText() keeps the error code and masks
  // every address (#481). The logs are readable by admins (GET /api/logs).
  function logAccountMailError(what: string, e: unknown): void {
    app.log.error(`[account] ${what} failed: ${mailErrorText(e)}`);
  }

  // POST /api/auth/password/forgot — always answers the same way whether or not the
  // account exists, has an address or is verified: the server has never disclosed
  // which accounts exist (DUMMY_PASSWORD_HASH at login). For the same reason the mail
  // is sent after the response, so its duration cannot tell the two cases apart.
  app.post('/api/auth/password/forgot', {
    config: { rateLimit: { max: 5, timeWindow: '15 minutes' } },
  }, async (request, reply) => {
    if (!accountMailAvailable()) {
      return reply.code(503).send({ error: 'Passwort-Reset ist auf diesem Server nicht eingerichtet' });
    }
    const { identifier } = (request.body ?? {}) as { identifier?: unknown };
    if (typeof identifier !== 'string' || !identifier.trim() || identifier.length > 254) {
      return reply.code(400).send({ error: 'Benutzername oder E-Mail-Adresse erforderlich' });
    }
    const id = identifier.trim();
    const lower = id.toLowerCase();
    const now = Date.now();
    // Only verified addresses: a reset mail to an address nobody proved they own would
    // hand the account to whoever typed it in (#324 S19).
    // With the server's mail limit used up nothing is issued, so an earlier link stays valid; the
    // answer is the same as always.
    const targets = mailLimitReached() ? [] : findUsers((u) => (sameUsername(u.username, id) || u.email === lower)
      && !!u.email && !!u.email_verified
      && !(u.reset_sent_at && now - u.reset_sent_at < RESET_RESEND_MS));
    const mails = targets.map((u) => {
      const { token, hash } = newAccountToken();
      patchUser(u.username, { reset_hash: hash, reset_expires: now + RESET_TTL_MS, reset_sent_at: now });
      return { to: u.email!, ...resetMail(appName(), appBaseUrl(), u.username, token) };
    });
    setImmediate(() => {
      for (const m of mails) {
        sendHtmlEmail(m.to, m.subject, m.html).catch((e) => logAccountMailError('reset mail', e));
      }
    });
    return { ok: true };
  });

  // POST /api/auth/password/reset — the token from the mail plus a new password.
  app.post('/api/auth/password/reset', {
    config: { rateLimit: { max: 10, timeWindow: '15 minutes' } },
  }, async (request, reply) => {
    const { token, password, removePasskeys } = (request.body ?? {}) as { token?: unknown; password?: unknown; removePasskeys?: unknown };
    if (typeof password !== 'string' || password.length < 8) {
      return reply.code(400).send({ error: 'Das Passwort braucht mindestens 8 Zeichen' });
    }
    const invalid = () => reply.code(400).send({ error: 'Der Link ist ungültig oder abgelaufen. Bitte fordere einen neuen an.' });
    if (!isWellFormedToken(token)) return invalid();
    const hash = hashAccountToken(token);
    const now = Date.now();
    const user = findUsers((u) => u.reset_hash === hash)[0];
    if (!user || !user.reset_expires || user.reset_expires <= now) return invalid();
    // Optionally drops every passkey too (#478), for an owner who suspects an intruder added one.
    resetPassword(user.username, hashPassword(password), { removePasskeys: removePasskeys === true });
    logAdminAction(user.username, 'account.password_reset', user.username, { passkeysRemoved: removePasskeys === true });
    return { ok: true, passkeysRemoved: removePasskeys === true };
  });

  // POST /api/auth/password/change (#480) — the signed-in account replaces its password. Before
  // this only the mailed reset could, which an account without a (verified) address cannot use.
  // Re-auth through the shared helper (current password, plus the 2FA code when 2FA is on, with
  // the login lockout). resetPassword() bumps token_version, so every other session and photo link
  // ends and an outstanding reset link dies; the caller gets a fresh pair. A verified address is
  // told, without a link.
  app.post('/api/auth/password/change', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 5, timeWindow: '15 minutes' } },
  }, async (request, reply) => {
    const { username } = request.user as { username: string };
    const { newPassword } = (request.body ?? {}) as { newPassword?: unknown };
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      return reply.code(400).send({ error: 'Das neue Passwort braucht mindestens 8 Zeichen' });
    }
    if (newPassword.length > 1024) return reply.code(400).send({ error: 'Das neue Passwort ist zu lang' });
    const user = getUser(username);
    if (!user) return reply.code(404).send({ error: 'Konto nicht gefunden' });
    if (!reauthOk(reply, user, request.body)) return reply;
    if (verifyPassword(newPassword, user.password_hash)) {
      return reply.code(400).send({ error: 'Das neue Passwort muss sich vom bisherigen unterscheiden' });
    }
    resetPassword(username, hashPassword(newPassword));
    logAdminAction(username, 'account.password_changed', username);
    const tokens = issueTokens(username, getUser(username)?.token_version ?? 0, reply);
    if (user.email && user.email_verified && isEmailConfigured()) {
      const mail = passwordChangedMail(appName(), username);
      try {
        await sendHtmlEmail(user.email, mail.subject, mail.html);
      } catch (e) {
        logAccountMailError('password change notice', e);
      }
    }
    return { ok: true, ...tokens };
  });

  // POST /api/auth/email/verify — public, since the link may be opened on a device with
  // no session. The token alone identifies the account.
  app.post('/api/auth/email/verify', {
    config: { rateLimit: { max: 10, timeWindow: '15 minutes' } },
  }, async (request, reply) => {
    const { token } = (request.body ?? {}) as { token?: unknown };
    const invalid = () => reply.code(400).send({ error: 'Der Link ist ungültig oder abgelaufen.' });
    if (!isWellFormedToken(token)) return invalid();
    const hash = hashAccountToken(token);
    const user = findUsers((u) => u.verify_hash === hash)[0];
    if (!user || !user.verify_expires || user.verify_expires <= Date.now()) return invalid();
    patchUser(user.username, { email_verified: true, verify_hash: undefined, verify_expires: undefined });
    return { ok: true };
  });

  // POST /api/auth/email/resend — "Bestätigungsmail erneut senden", once per hour.
  app.post('/api/auth/email/resend', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 5, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const { username } = request.user as { username: string };
    const user = getUser(username);
    if (!user?.email) return reply.code(400).send({ error: 'Keine E-Mail-Adresse hinterlegt' });
    if (user.email_verified) return { ok: true, alreadyVerified: true };
    if (!accountMailAvailable()) {
      return reply.code(503).send({ error: 'Dieser Server kann keine E-Mails versenden' });
    }
    if (user.verify_sent_at && Date.now() - user.verify_sent_at < VERIFY_RESEND_MS) {
      return reply.code(429).send({ error: 'Bitte warte eine Stunde, bevor du die Mail erneut anforderst' });
    }
    if (mailLimitReached()) return reply.code(429).send({ error: MAIL_LIMIT_MESSAGE });
    const sent = await sendVerificationMail(username);
    if (sent === 'throttled') {
      return reply.code(429).send({ error: 'An diese Adresse gingen in den letzten 24 Stunden schon zu viele Bestätigungsmails. Bitte versuche es morgen noch einmal.' });
    }
    if (sent !== 'sent') return reply.code(502).send({ error: 'Die Mail konnte nicht gesendet werden' });
    return { ok: true };
  });

  // ── Report endpoints (JWT) ────────────────────────────────────────────────────


  function isValidEmail(s: string): boolean {
    if (!s || s.length > 254) return false;
    // Reject CR/LF and other control characters outright — a defense-in-depth
    // guard against SMTP header injection if an address ever ends up written
    // into a raw email header (see #259; nodemailer's own addressparser
    // likely already neutralizes this, but this makes it explicit).
    // eslint-disable-next-line no-control-regex
    if (/[\x00-\x1f\x7f]/.test(s)) return false;
    // Whitespace and the address-list, angle-addr, comment and group delimiters
    // are never part of an address we accept: nodemailer parses its `to` string
    // as an address list, so "a@x.org,b@y.org" or "x<b@y.org>@x.org" would add
    // a second recipient (nodemailer addressparser advisories, #409).
    if (/[\s,;<>()[\]":\\]/.test(s)) return false;
    const at = s.lastIndexOf('@');
    if (at <= 0 || at >= s.length - 1) return false;
    const domain = s.slice(at + 1);
    return domain.includes('.') && !domain.startsWith('.') && !domain.endsWith('.');
  }

  // GET /api/reports/preview?period=week&date=2026-06-19
  app.get('/api/reports/preview', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const { username } = request.user as { username: string };
    const query = request.query as { period?: string; date?: string };
    const period = (query.period === 'month' ? 'month' : 'week') as 'week' | 'month';
    const date = query.date ? new Date(query.date + 'T00:00:00') : new Date();
    if (isNaN(date.getTime())) return reply.code(400).send({ error: 'Ungültiges Datum' });
    const html = generateReportHtml(getData(username), period, date, appBaseUrl(), reportPhotoSigner(username));
    return reply.type('text/html').send(html);
  });

  // POST /api/reports/send — send email immediately (rate limited: 10/hour per IP).
  // Since #456 only to an address that has agreed to receive reports: the account's own
  // verified address or the schedule's currently confirmed recipient (reportRecipient.ts,
  // #449). Anything else is a 403 that says why and sends nothing.
  app.post('/api/reports/send', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 10, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    if (!isEmailConfigured()) {
      return reply.code(503).send({ error: 'E-Mail nicht konfiguriert (SMTP_HOST, SMTP_USER, SMTP_PASS fehlen)' });
    }
    const { username } = request.user as { username: string };
    const { period: rawPeriod, date: rawDate, toEmail: rawToEmail } = (request.body ?? {}) as { period?: string; date?: string; toEmail?: string };
    const requested = (typeof rawToEmail === 'string' ? rawToEmail : '').trim();
    if (!requested || !isValidEmail(requested)) {
      return reply.code(400).send({ error: 'toEmail fehlt oder ist ungültig' });
    }
    const schedule = getScheduleConfig(username);
    const user = getUser(username);
    const decision = decideAdHocTarget(schedule, user, requested);
    if (!decision.allowed) {
      // An address that opted out says so (#457), instead of "not confirmed yet".
      const optedOut = isAddressBlocked(schedule, user, requested);
      return reply.code(403).send({
        error: optedOut ? BLOCKED_MESSAGE : decision.message,
        code: 'recipient-not-allowed',
        reason: optedOut ? 'recipient-unsubscribed' : decision.reason,
        allowed: adHocTargets(schedule, user).map((t) => t.email),
      });
    }
    const toEmail = decision.target.email;
    // Like every report mail it carries the unsubscribe link (#457). A third party is not mailed without it.
    const unsubscribe = reportUnsubscribeLinks(username, toEmail);
    if (!unsubscribe && decision.target.kind === 'recipient') {
      return reply.code(503).send({ error: 'Die App-URL des Servers fehlt, daher kann der Bericht keinen Abmeldelink enthalten. Bitte unter Admin → Server-Einstellungen setzen.' });
    }
    const period = (rawPeriod === 'month' ? 'month' : 'week') as 'week' | 'month';
    const date = rawDate ? new Date(rawDate + 'T00:00:00') : new Date();
    if (isNaN(date.getTime())) return reply.code(400).send({ error: 'Ungültiges Datum' });

    if (mailLimitReached()) return reply.code(429).send({ error: MAIL_LIMIT_MESSAGE });
    const { label } = getPeriodBounds(period, date);
    const periodLabel = period === 'week' ? 'Wochen' : 'Monats';
    const html = generateReportHtml(getData(username), period, date, appBaseUrl(), reportPhotoSigner(username), unsubscribe?.pageUrl);
    try {
      await sendHtmlEmail(toEmail, `💅 Nagellacke ${periodLabel}bericht · ${label}`, html, unsubscribe?.headers);
    } catch (e: unknown) {
      request.log.error({ err: e }, '[reports] Failed to send email');
      return reply.code(502).send({ error: 'E-Mail konnte nicht gesendet werden. Bitte SMTP-Konfiguration prüfen.' });
    }
    return { ok: true };
  });

  // ── Report schedule and its recipient (#353, #449) ───────────────────────────────
  //
  // The schedule is per account (#353). Since #449 its recipient needs a double
  // opt-in (reportRecipient.ts): an address receives reports only once it is the
  // account's own verified address or its owner has clicked the link in the
  // confirmation mail. The hourly job skips every other schedule.

  /** Per target address, across all accounts: one victim cannot be flooded through many accounts. */
  const confirmationAddressThrottle = new AddressThrottle();

  /** What the routes reveal about a schedule: no counters or sequence numbers. */
  function scheduleView(username: string, cfg: ScheduleConfig | null) {
    const user = getUser(username);
    // Where "Jetzt per E-Mail senden" may go (#456); the web UI offers exactly these.
    const sendTargets = adHocTargets(cfg, user);
    if (!cfg) return { config: null, recipient: { status: 'none' as const }, sendTargets };
    const { status, via } = recipientStatus(cfg, user);
    return {
      sendTargets,
      config: { enabled: cfg.enabled, frequency: cfg.frequency, toEmail: cfg.toEmail, lastSentAt: cfg.lastSentAt, username: cfg.username },
      recipient: {
        status,
        ...(via ? { via } : {}),
        // Set only while pending and once a mail for the current address has gone out;
        // the UI says "sent to ..." only then.
        ...(status === 'pending' && cfg.confirmSentAt ? { confirmationSentAt: cfg.confirmSentAt } : {}),
        // The recipient used the unsubscribe link (#457): the owner is told here. `blocked`: that address
        // may not be asked again, so the UI offers no resend.
        ...(cfg.lastUnsubscribe && normalizeEmail(cfg.lastUnsubscribe.email) === normalizeEmail(cfg.toEmail) && !cfg.enabled
          ? { unsubscribedAt: cfg.lastUnsubscribe.at } : {}),
        ...(isAddressBlocked(cfg, user, cfg.toEmail) ? { blocked: true } : {}),
        // The retention job removed a recipient that never confirmed (#470); the UI says why the field is empty.
        ...(!cfg.toEmail && cfg.recipientExpiredAt ? { expiredAt: cfg.recipientExpiredAt } : {}),
      },
    };
  }

  /** Why no confirmation mail may be sent for this schedule right now, or null. */
  function confirmationLimit(cfg: ScheduleConfig, now: number): LimitReason | null {
    return checkMailLimit(cfg, now)
      ?? (confirmationAddressThrottle.allowed(cfg.toEmail, now) ? null : 'address');
  }

  /**
   * Issues a fresh confirmation (older links die), stores it and mails it. The caller has
   * checked the limits and accountMailAvailable(). 'failed' means the schedule is saved and
   * pending but the mail did not go out (SMTP trouble); the user can ask for it again.
   */
  async function sendRecipientConfirmation(username: string, cfg: ScheduleConfig, now: number): Promise<'sent' | 'failed'> {
    const owner = canonicalUsername(username);
    const { cfg: issued, token } = issueConfirmation(cfg, owner, JWT_SECRET, now);
    setScheduleConfig(username, issued);
    confirmationAddressThrottle.record(issued.toEmail, now);
    const mail = reportRecipientMail(appName(), appBaseUrl(), owner, issued.frequency, token);
    try {
      await sendHtmlEmail(issued.toEmail, mail.subject, mail.html);
      return 'sent';
    } catch (e) {
      logAccountMailError('report recipient confirmation', e);
      return 'failed';
    }
  }

  // GET /api/reports/schedule — scoped to the caller's own schedule (#353:
  // schedule.json used to be one record shared by every account).
  app.get('/api/reports/schedule', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (request) => {
    const { username } = request.user as { username: string };
    return {
      ...scheduleView(username, getScheduleConfig(username)),
      smtpConfigured: isEmailConfigured(),
      // Whether this server can send the confirmation mail at all (SMTP and an App-URL).
      confirmationAvailable: accountMailAvailable(),
    };
  });

  // POST /api/reports/schedule — likewise scoped to the caller (#353). A new or changed
  // recipient is pending until confirmed (#449) and triggers the confirmation mail.
  app.post('/api/reports/schedule', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 20, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const { username } = request.user as { username: string };
    const body = (request.body ?? {}) as Partial<ScheduleConfig>;
    const toEmail = (body.toEmail ?? '').trim();
    if (body.enabled && (!toEmail || !isValidEmail(toEmail))) {
      return reply.code(400).send({ error: 'toEmail fehlt oder ist ungültig' });
    }
    const now = Date.now();
    const current = getScheduleConfig(username);
    const address = toEmail || current?.toEmail || '';
    const changed = normalizeEmail(address) !== normalizeEmail(current?.toEmail ?? '');
    // An address that used the unsubscribe link in a report mail (#457) is not switched back on.
    if (body.enabled && isAddressBlocked(current, getUser(username), address)) {
      return reply.code(409).send({ error: BLOCKED_MESSAGE, code: 'recipient-unsubscribed' });
    }

    let config: ScheduleConfig = {
      ...current,
      enabled:     !!body.enabled,
      frequency:   body.frequency === 'monthly' ? 'monthly' : 'weekly',
      toEmail:     address,
      lastSentAt:  current?.lastSentAt,
      // The caller owns the collection this reports on — collections are
      // per-user since #87, so the hourly job needs to know which one.
      username,
    };
    // The "recipient unsubscribed" notice is about the last pause; saving the schedule on again (own
    // address) or pointing it elsewhere ends it.
    if (config.enabled || changed) config.lastUnsubscribe = undefined;
    // Likewise the "recipient removed after 48 h" notice (#470) ends with the next recipient.
    if (changed) config.recipientExpiredAt = undefined;
    if (changed) {
      const blocked = checkChangeLimit(current, now);
      if (blocked) return reply.code(429).send({ error: LIMIT_MESSAGES[blocked] });
      // A new address starts unconfirmed; the bumped sequence number kills any link mailed for the old one.
      config = {
        ...config,
        confirmedEmail: undefined, confirmedAt: undefined, confirmSentAt: undefined,
        confirmSeq: (current?.confirmSeq ?? 0) + 1,
        recipientChangesAt: [...recent(current?.recipientChangesAt, now), now],
      };
    }

    const { status } = recipientStatus(config, getUser(username));
    const wantsMail = config.enabled && isValidEmail(config.toEmail) && status === 'pending'
      && (changed || config.confirmSentAt === undefined);
    if (!wantsMail) {
      setScheduleConfig(username, config);
      const confirmation = config.enabled && status === 'pending' ? 'pending' : 'not-needed';
      return { ok: true, ...scheduleView(username, getScheduleConfig(username)), confirmation };
    }
    if (!accountMailAvailable()) {
      // Saved, but nothing can be mailed: it stays pending and no report goes out.
      setScheduleConfig(username, config);
      return { ok: true, ...scheduleView(username, getScheduleConfig(username)), confirmation: 'unavailable' };
    }
    const limit = confirmationLimit(config, now);
    if (limit) return reply.code(429).send({ error: LIMIT_MESSAGES[limit] });
    if (mailLimitReached()) return reply.code(429).send({ error: MAIL_LIMIT_MESSAGE });

    const confirmation = await sendRecipientConfirmation(username, config, now);
    return { ok: true, ...scheduleView(username, getScheduleConfig(username)), confirmation };
  });

  // POST /api/reports/schedule/confirmation — "Bestätigungsmail erneut senden" for the
  // pending recipient. Same limits as above, so it cannot be used to flood an address.
  app.post('/api/reports/schedule/confirmation', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 10, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const { username } = request.user as { username: string };
    const cfg = getScheduleConfig(username);
    if (!cfg?.toEmail || !isValidEmail(cfg.toEmail)) {
      return reply.code(400).send({ error: 'Keine Empfängeradresse hinterlegt' });
    }
    if (recipientStatus(cfg, getUser(username)).status === 'confirmed') return { ok: true, alreadyConfirmed: true };
    if (isAddressBlocked(cfg, getUser(username), cfg.toEmail)) {
      return reply.code(409).send({ error: BLOCKED_MESSAGE, code: 'recipient-unsubscribed' });
    }
    if (!accountMailAvailable()) {
      return reply.code(503).send({ error: 'Dieser Server kann keine E-Mails versenden' });
    }
    const now = Date.now();
    const limit = confirmationLimit(cfg, now);
    if (limit) return reply.code(429).send({ error: LIMIT_MESSAGES[limit] });
    if (mailLimitReached()) return reply.code(429).send({ error: MAIL_LIMIT_MESSAGE });
    if (await sendRecipientConfirmation(username, cfg, now) === 'failed') {
      return reply.code(502).send({ error: 'Die Mail konnte nicht gesendet werden' });
    }
    return { ok: true };
  });

  // POST /api/reports/schedule/confirm — public: the link is opened by the recipient, who has
  // no session (and no account). The signed token alone identifies schedule and address.
  app.post('/api/reports/schedule/confirm', {
    config: { rateLimit: { max: 10, timeWindow: '15 minutes' } },
  }, async (request, reply) => {
    const { token } = (request.body ?? {}) as { token?: unknown };
    const invalid = () => reply.code(400).send({ error: 'Der Link ist ungültig oder abgelaufen.' });
    const payload = verifyRecipientToken(token, JWT_SECRET);
    if (!payload) return invalid();
    const schedule = getScheduleConfig(payload.u);
    // A confirmation mail that was already out when the recipient unsubscribed cannot undo that (#457).
    if (isAddressBlocked(schedule, getUser(payload.u), payload.e)) return invalid();
    const confirmed = applyConfirmation(schedule, payload, Date.now());
    if (!confirmed) return invalid();
    setScheduleConfig(payload.u, confirmed);
    return { ok: true };
  });

  // POST /api/auth/email/remove — the account removes its own e-mail address (#471), so the
  // consent behind it can be withdrawn without asking the operator (Art. 7(3) GDPR). Needs the
  // password, like deleting the account: without an address there is no password reset, and a
  // stolen session token alone must not be able to take that away. Login by username, 2FA and
  // passkeys are unaffected. A report schedule that mails this address is paused and its
  // recipient cleared, so nothing goes to it any more. Adding an address later is the usual
  // PATCH /api/auth/me, unverified until its link is opened. Lives here, after the schedule
  // routes, because it answers with their view.
  app.post('/api/auth/email/remove', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 5, timeWindow: '15 minutes' } },
  }, async (request, reply) => {
    const { username } = request.user as { username: string };
    const user = getUser(username);
    if (!user) return reply.code(404).send({ error: 'Konto nicht gefunden' });
    if (!reauthOk(reply, user, request.body)) return reply;
    if (!user.email) return reply.code(400).send({ error: 'Keine E-Mail-Adresse hinterlegt' });
    const removed = removeUserEmail(username);
    logAdminAction(username, 'account.email_removed', username);
    // Ends every other session (#480); the caller gets a fresh pair.
    const tokens = issueTokens(username, bumpTokenVersion(username), reply);
    let scheduleCleared = false;
    const schedule = getScheduleConfig(username);
    if (removed && schedule?.toEmail && normalizeEmail(schedule.toEmail) === normalizeEmail(removed)) {
      setScheduleConfig(username, {
        ...schedule,
        enabled: false,
        toEmail: '',
        confirmedEmail: undefined,
        confirmedAt: undefined,
        confirmSentAt: undefined,
        confirmSeq: (schedule.confirmSeq ?? 0) + 1,
        lastUnsubscribe: undefined,
        recipientExpiredAt: undefined,
      });
      scheduleCleared = true;
    }
    return { ok: true, scheduleCleared, schedule: scheduleView(username, getScheduleConfig(username)), ...tokens };
  });

  // ── Unsubscribe from report mails (#457, RFC 8058) ────────────────────────────────
  //
  // Public, like the confirmation: the link is opened by the recipient, who has no account. The
  // signed token alone names schedule and address (reportUnsubscribe.ts). One handler for the
  // web page (JSON body) and for mail clients, which POST `List-Unsubscribe=One-Click` as a
  // form to the URL from the List-Unsubscribe header, with the token in the query string (it
  // is masked in the request log by logRedact). It is its own plugin so the form parser exists
  // for this route only, not for the JSON API. A valid token always answers 200, however often
  // it is used: the first call stops the reports, later calls change nothing.
  await app.register(async (scope) => {
    scope.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 4096 }, (_request, body, done) => {
      done(null, Object.fromEntries(new URLSearchParams(typeof body === 'string' ? body : body.toString('utf-8'))));
    });

    const tokenFrom = (request: FastifyRequest): unknown => {
      const fromBody = (request.body ?? {}) as { token?: unknown };
      const fromQuery = (request.query ?? {}) as { token?: unknown };
      return fromBody.token ?? fromQuery.token;
    };

    scope.post('/api/reports/unsubscribe', {
      // Mail providers post for many users from shared addresses, hence a generous limit.
      config: { rateLimit: { max: 60, timeWindow: '15 minutes' } },
    }, async (request, reply) => {
      const payload = verifyUnsubscribeToken(tokenFrom(request), JWT_SECRET);
      if (!payload) return reply.code(400).send({ error: 'Der Link ist ungültig.' });
      const result = applyUnsubscribe(getScheduleConfig(payload.u), getUser(payload.u), payload, Date.now());
      if (result?.changed) setScheduleConfig(payload.u, result.cfg);
      return { ok: true, email: payload.e };
    });

    // A client without one-click support opens the header URL in a browser: send it to the page.
    scope.get('/api/reports/unsubscribe', {
      config: { rateLimit: { max: 60, timeWindow: '15 minutes' } },
    }, async (request, reply) => {
      const token = tokenFrom(request);
      if (!verifyUnsubscribeToken(token, JWT_SECRET) || typeof token !== 'string' || !appBaseUrl()) {
        return reply.code(400).send({ error: 'Der Link ist ungültig.' });
      }
      return reply.redirect(`${appBaseUrl()}/#/bericht-abbestellen?token=${token}`, 302);
    });
  });

  /**
   * Whether anyone may register right now: the very first user always may
   * (bootstrap), otherwise it takes the allowRegistration flag — a panel value
   * in server_settings.json wins over the env var when set, see the
   * precedence-rule comment on ServerSettings in db.ts.
   *
   * Shared by POST /api/auth/register and GET /api/auth/registration-status so
   * the two can't drift apart and show the user a register form the server
   * would then refuse (#278).
   */
  function registrationOpen(): boolean {
    if (getUserCount() === 0) return true;
    return getServerSettings().allowRegistration ?? (process.env.ALLOW_REGISTRATION === 'true');
  }

  // GET /api/auth/registration-status — deliberately public. The web app has to
  // decide whether to offer a register form *before* anyone is logged in, and
  // the only other place carrying this flag (GET /api/admin/settings) is
  // admin-only. It discloses nothing a client couldn't already learn by POSTing
  // to /api/auth/register and reading the 403, and nothing about who exists —
  // `firstUser` says only that the server has no accounts at all yet, which is
  // exactly the state POST /api/admin/bootstrap already advertises (#278).
  app.get('/api/auth/registration-status', {
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async () => {
    const firstUser = getUserCount() === 0;
    return {
      allowed: registrationOpen(), firstUser, requiresPow: registrationRequiresPow(),
      // Whether "Passwort vergessen?" can work at all here (#324 S18). Says nothing
      // about any account, only whether this server can send the mail.
      passwordReset: accountMailAvailable(),
      // Whether "Mit Passkey anmelden" can work here (#228): a relying party can be
      // derived, i.e. an https (or localhost) App-URL is set.
      passkeys: typeof relyingParty() !== 'string',
    };
  });

  /**
   * Whether POST /api/auth/register wants a proof of work right now (#324 S13). Never
   * for the very first account: that one bootstraps the server and there is no admin
   * yet who could have switched the check on deliberately.
   */
  function registrationRequiresPow(): boolean {
    return registrationPowEnabled() && getUserCount() > 0;
  }

  const powVerifier = new PowVerifier(JWT_SECRET);

  // GET /api/auth/pow-challenge — public like registration-status, since it is needed
  // before an account exists. Handed out whether or not the check is on: a challenge
  // grants nothing by itself, and answering 404 while it is off would only make a
  // client's behaviour depend on a race with the admin panel.
  app.get('/api/auth/pow-challenge', {
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async () => issuePowChallenge(JWT_SECRET));

  // ── Branding (#324 S6) ──────────────────────────────────────────────────────────

  // GET /api/admin/branding — the stored choice plus every preset resolved, so the
  // panel can preview them and pre-fill "custom" from one.
  app.get('/api/admin/branding', {
    preHandler: requireAdmin,
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async () => {
    const settings = getBranding();
    return {
      settings,
      resolved: resolveBranding(settings),
      presets: { nagellacke: resolvePreset('nagellacke'), nailvault: resolvePreset('nailvault') },
    };
  });

  app.post('/api/admin/branding', {
    preHandler: requireAdmin,
    config: { rateLimit: { max: 20, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const { username: actor } = request.user as { username: string };
    const current = getBranding();
    const parsed = parseBrandingInput(request.body, current);
    if ('error' in parsed) return reply.code(400).send({ error: parsed.error });
    // The logo is managed through its own route; never let this one drop or forge it.
    parsed.settings.custom = { ...parsed.settings.custom, logo: current.custom?.logo };
    setBranding(parsed.settings);
    const body = (request.body ?? {}) as { custom?: Record<string, unknown> };
    logAdminAction(actor, 'branding.updated', undefined, {
      preset: parsed.settings.preset,
      custom: body.custom && typeof body.custom === 'object' ? Object.keys(body.custom) : undefined,
    });
    return { ok: true, resolved: resolveBranding(parsed.settings) };
  });

  // POST /api/admin/branding/logo — the custom preset's logo. PNG, JPEG or WebP only,
  // identified by its own magic bytes rather than the declared type: the file is served
  // publicly from this origin, and an SVG or HTML upload would be a stored-XSS vector.
  app.post('/api/admin/branding/logo', {
    preHandler: requireAdmin,
    bodyLimit: 3 * 1024 * 1024,
    config: { rateLimit: { max: 20, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const { username: actor } = request.user as { username: string };
    const { data } = (request.body ?? {}) as { data?: string };
    if (!data) return reply.code(400).send({ error: 'data erforderlich' });
    const original = Buffer.from(data, 'base64');
    const mimeType = sniffImageType(original);
    if (!mimeType) return reply.code(400).send({ error: 'Logo muss ein PNG-, JPEG- oder WebP-Bild sein' });
    // The logo is served publicly, so it gets the same metadata scrub as photos (#451).
    const buf = scrubImage(original);
    if (!buf) return reply.code(400).send({ error: 'Logo muss ein PNG-, JPEG- oder WebP-Bild sein' });
    const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
    fs.mkdirSync(BRANDING_DIR, { recursive: true });
    const filename = `logo.${ext}`;
    const tmp = path.join(BRANDING_DIR, `${filename}.tmp`);
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, path.join(BRANDING_DIR, filename));
    for (const other of ['logo.png', 'logo.jpg', 'logo.webp']) {
      if (other !== filename) fs.rmSync(path.join(BRANDING_DIR, other), { force: true });
    }
    const current = getBranding();
    setBranding({ ...current, custom: { ...current.custom, logo: { filename, mimeType, updatedAt: Date.now() } } });
    logAdminAction(actor, 'branding.logo_updated');
    return { ok: true, resolved: resolveBranding(getBranding()) };
  });

  app.delete('/api/admin/branding/logo', {
    preHandler: requireAdmin,
    config: { rateLimit: { max: 20, timeWindow: '1 hour' } },
  }, async (request) => {
    const { username: actor } = request.user as { username: string };
    const current = getBranding();
    if (current.custom?.logo) {
      fs.rmSync(path.join(BRANDING_DIR, path.basename(current.custom.logo.filename)), { force: true });
      setBranding({ ...current, custom: { ...current.custom, logo: undefined } });
      logAdminAction(actor, 'branding.logo_removed');
    }
    return { ok: true };
  });

  // GET /api/branding/logo — public, it sits in the header before anyone logs in. The
  // URL carries a version (?v=) from resolveBranding, so it can be cached for a day.
  app.get('/api/branding/logo', {
    config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
  }, async (_request, reply) => {
    const settings = getBranding();
    reply.header('Cache-Control', 'public, max-age=86400');
    if (settings.preset === 'nailvault') {
      return reply.type('image/svg+xml').send(NAILVAULT_WORDMARK_SVG);
    }
    const logo = settings.preset === 'custom' ? settings.custom?.logo : undefined;
    const file = logo && path.join(BRANDING_DIR, path.basename(logo.filename));
    if (!logo || !file || !fs.existsSync(file)) {
      reply.header('Cache-Control', 'no-store');
      return reply.code(404).send({ error: 'Kein Logo gesetzt' });
    }
    return reply.type(logo.mimeType).send(fs.readFileSync(file));
  });

  // ── Legal pages (#324 S11) ──────────────────────────────────────────────────────

  const MAX_LEGAL_TITLE = 120;
  const MAX_LEGAL_BODY = 50_000;

  // GET /api/legal — public: an Impressum has to be reachable without an account. A page
  // nobody maintained comes back as null, and the web app then shows no link to it, so
  // an install.sh instance looks exactly as before.
  app.get('/api/legal', {
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async () => {
    const pages = getLegalPages();
    return { impressum: pages.impressum ?? null, datenschutz: pages.datenschutz ?? null };
  });

  // Separate from /api/admin/settings on purpose: several KB of text would otherwise
  // travel along with every panel load and every SMTP save.
  app.get('/api/admin/legal', {
    preHandler: requireAdmin,
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async () => {
    const pages = getLegalPages();
    return { impressum: pages.impressum ?? null, datenschutz: pages.datenschutz ?? null };
  });

  // POST /api/admin/legal — { impressum?: { title, body } | null, datenschutz?: … }.
  // An omitted key is left alone; null or an empty body removes the page.
  app.post('/api/admin/legal', {
    preHandler: requireAdmin,
    config: { rateLimit: { max: 20, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const { username: actor } = request.user as { username: string };
    const body = (request.body ?? {}) as Record<string, unknown>;
    const pages = getLegalPages();
    const changed: string[] = [];
    for (const key of LEGAL_PAGE_KEYS) {
      if (!(key in body)) continue;
      const v = body[key] as { title?: unknown; body?: unknown } | null;
      if (v === null || (v && typeof v.body === 'string' && !v.body.trim())) {
        delete pages[key];
        changed.push(key);
        continue;
      }
      if (!v || typeof v.title !== 'string' || typeof v.body !== 'string') {
        return reply.code(400).send({ error: `${key} braucht title und body als Text` });
      }
      if (v.title.length > MAX_LEGAL_TITLE) return reply.code(400).send({ error: `Titel darf höchstens ${MAX_LEGAL_TITLE} Zeichen lang sein` });
      if (v.body.length > MAX_LEGAL_BODY) return reply.code(400).send({ error: `Text darf höchstens ${MAX_LEGAL_BODY} Zeichen lang sein` });
      pages[key] = {
        title: v.title.trim() || (key === 'impressum' ? 'Impressum' : 'Datenschutz'),
        body: v.body,
        updatedAt: Date.now(),
      };
      changed.push(key);
    }
    setLegalPages(pages);
    // Which pages changed, never their content.
    logAdminAction(actor, 'legal.updated', undefined, { pages: changed });
    return { ok: true, impressum: pages.impressum ?? null, datenschutz: pages.datenschutz ?? null };
  });

  // GET /api/instance-config — deliberately public, like registration-status above
  // and for the same reason: the web app has to know what this server offers before
  // anyone is logged in (#324). It carries the capability flags and not just the mode,
  // because today the web app hides AI features purely client-side and knows nothing
  // the server decided; without the flags a user would get a 403 where the feature
  // should simply not be offered. Nothing here is secret: each flag can already be
  // learned by calling the endpoint it guards and reading the 403.
  app.get('/api/instance-config', {
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async () => {
    return {
      publicInstance: publicInstanceEnabled(),
      photoUploads: photoUploadsAllowed(),
      ai: aiAllowed(),
      branding: resolveBranding(getBranding()),
      movingNotice: getServerSettings().movingNotice ?? null,
    };
  });

  // POST /api/auth/register
  app.post('/api/auth/register', {
    config: { rateLimit: { max: 5, timeWindow: '15 minutes' } },
  }, async (request, reply) => {
    const isFirstUser = getUserCount() === 0;
    if (!registrationOpen()) {
      return reply.code(403).send({ error: 'Registrierung deaktiviert' });
    }
    const { username, password, pow, email } = request.body as { username?: string; password?: string; pow?: unknown; email?: unknown };
    // Checked before the username, so the solution is spent even when the name turns
    // out to be taken: one solved challenge buys one attempt, not a probe per name.
    if (registrationRequiresPow()) {
      const failure = powVerifier.verify(pow);
      if (failure) {
        return reply.code(400).send({
          error: failure === 'expired'
            ? 'Sicherheitsprüfung abgelaufen, bitte erneut versuchen'
            : 'Sicherheitsprüfung fehlgeschlagen',
          powRequired: true,
        });
      }
    }
    if (!username || !password || password.length < 8) {
      return reply.code(400).send({ error: 'username und password (min 8 Zeichen) erforderlich' });
    }
    const usernameErr = usernameError(username);
    if (usernameErr) return reply.code(400).send({ error: usernameErr });
    // Optional address (#324 S19), the only way to a password reset later on.
    const address = typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : null;
    if (email !== undefined && email !== null && email !== '' && (!address || !isValidEmail(address))) {
      return reply.code(400).send({ error: 'Ungültige E-Mail-Adresse' });
    }
    // Case-insensitive (#445): "ALICE" is taken when "alice" exists.
    if (getUser(username)) return reply.code(409).send({ error: 'Benutzer existiert bereits' });
    const name = canonicalUsername(username);
    // The very first registered user becomes admin immediately (#173) — rather
    // than relying solely on migrateFirstUserToAdmin() at the next restart,
    // which would leave a window where this session isn't yet admin.
    createUser(name, hashPassword(password), isFirstUser ? 'admin' : undefined);
    if (address) {
      updateUserEmail(name, address);
      // After the response: SMTP can take seconds, and a failed mail must not fail
      // the registration. "Erneut senden" in the settings covers a lost one.
      setImmediate(() => { void sendVerificationMail(name); });
    }
    const user = getUser(name);
    return issueTokens(name, user?.token_version ?? 0, reply);
  });

  // POST /api/auth/login
  // If the account has TOTP enabled, this does not return real tokens — it
  // returns a short-lived MFA challenge that only POST /api/auth/login/verify
  // accepts (see tokenTypeValid above: a `typ: 'mfa'` token cannot reach any
  // other protected route). Accounts without 2FA get the unchanged response
  // shape, so this is fully backwards compatible for existing clients
  // (including the Android app, which only ever reads `.token`).
  app.post('/api/auth/login', {
    config: { rateLimit: { max: 10, timeWindow: '15 minutes' } },
  }, async (request, reply) => {
    const { username, password } = request.body as { username?: string; password?: string };
    const user = username ? getUser(username) : undefined;
    if (!password) return reply.code(401).send({ error: 'Ungültige Anmeldedaten' });
    if (!user) {
      // Run a dummy verification of the same cost as the real one below
      // (#268) — without this, a non-existent username short-circuits here
      // instantly while an existing one falls through to a full scrypt hash,
      // and that measurable timing gap enumerates usernames even though the
      // error body is identical either way. The result is discarded; only
      // the elapsed time matters.
      verifyPassword(password, DUMMY_PASSWORD_HASH);
      return reply.code(401).send({ error: 'Ungültige Anmeldedaten' });
    }

    // Account-scoped brute-force lockout (#259 hardening pass) — independent
    // of the route's per-IP rate limit above, which alone doesn't stop an
    // attacker distributing guesses across many source IPs against one known
    // username. Mirrors the equivalent guard already in place for 2FA's
    // login/verify.
    if (loginLockedUntil(user.username)) {
      return reply.code(401).send({ error: 'Konto vorübergehend gesperrt — zu viele Fehlversuche' });
    }

    if (!verifyPassword(password, user.password_hash)) {
      recordLoginFailure(user.username);
      return reply.code(401).send({ error: 'Ungültige Anmeldedaten' });
    }
    clearLoginFailures(user.username);
    if (user.totp_enabled) {
      return { mfaRequired: true, challengeToken: issueMfaChallenge(user.username, user.token_version ?? 0) };
    }
    return issueTokens(user.username, user.token_version ?? 0, reply);
  });

  /**
   * Mints an access/refresh pair. Both carry the user's current tokenVersion,
   * so POST /api/auth/logout-all revokes refresh tokens too — otherwise a
   * stolen refresh token would outlive the very thing meant to kill it.
   *
   * `token` keeps its old name and shape so existing clients (and the Android
   * app, which ignores the rest) keep working; they simply get a 7-day token
   * instead of a 30-day one and re-login when it lapses.
   */
  /**
   * Mints an access/refresh pair and, when a reply is supplied, additionally
   * parks the refresh token in an httpOnly cookie (#299).
   *
   * The refresh token stays in the JSON body regardless, because the Android
   * client has no cookie jar and reads it from there. The browser simply stops
   * *storing* what it is handed: an XSS cannot read a response the page received
   * before the script ran, but it can read localStorage at any time — which is
   * what made a 30-day credential sitting there the actual problem.
   *
   * The one place that distinction has teeth is /api/auth/refresh: see the note
   * there on why a cookie-authenticated refresh must not echo the new refresh
   * token back into a body an injected script could simply ask for.
   */
  function issueTokens(username: string, tokenVersion: number, reply?: FastifyReply) {
    const tokens = {
      token: app.jwt.sign({ username, tokenVersion, typ: 'access' }, { expiresIn: ACCESS_TOKEN_TTL }),
      refreshToken: app.jwt.sign({ username, tokenVersion, typ: 'refresh' }, { expiresIn: REFRESH_TOKEN_TTL }),
    };
    if (reply) setRefreshCookie(reply, tokens.refreshToken);
    return tokens;
  }

  // ── TOTP two-step login (#174) ────────────────────────────────────────────────
  //
  // Two independent brute-force layers on /api/auth/login/verify, because a
  // per-IP rate limit alone doesn't stop a distributed guesser:
  //   1. the route-level `config.rateLimit` below (per source IP);
  //   2. mfaAttempts, keyed on the challenge token's `jti`, independent of IP —
  //      this is what stops an attacker who rotates IPs but is still stuck
  //      brute-forcing the *same* challenge, since minting a fresh one needs
  //      the password again.
  // In-memory, scoped to this app instance: a restart (or, in tests, a fresh
  // buildApp()) invalidates all in-flight challenges and their attempt counts
  // — the same tradeoff already accepted for the rate-limit plugin's
  // in-memory store. This is backstopped by the account-scoped counter in
  // db.ts (recordTotpFailure/totpLockedUntil), which IS persisted to
  // users.json and therefore survives a restart — chosen over just
  // documenting the gap since it was no extra work once item 3's counter
  // existed anyway (hardening items 3+4, #174 security review).
  const MFA_MAX_ATTEMPTS = 5;
  const mfaAttempts = new Map<string, { count: number; mintedAt: number }>();
  // Opportunistic pruning so a long-running process doesn't accumulate dead
  // entries forever. unref() so it never keeps the process (or a test) alive.
  setInterval(() => {
    const cutoff = Date.now() - 10 * 60 * 1000;
    for (const [jti, a] of mfaAttempts) {
      if (a.mintedAt < cutoff) mfaAttempts.delete(jti);
    }
  }, 5 * 60 * 1000).unref();

  function issueMfaChallenge(username: string, tokenVersion: number): string {
    const jti = uuidv4();
    mfaAttempts.set(jti, { count: 0, mintedAt: Date.now() });
    return app.jwt.sign({ username, tokenVersion, typ: 'mfa', jti }, { expiresIn: '5m' });
  }

  // POST /api/auth/login/verify — second step of a 2FA login. Accepts either
  // a 6-digit TOTP code or a recovery code.
  app.post('/api/auth/login/verify', {
    config: { rateLimit: { max: 10, timeWindow: '15 minutes' } },
  }, async (request, reply) => {
    const { challengeToken, code } = request.body as { challengeToken?: string; code?: string };
    if (!challengeToken || !code) return reply.code(400).send({ error: 'challengeToken und code erforderlich' });

    let payload: { username?: string; tokenVersion?: number; typ?: string; jti?: string };
    try {
      payload = app.jwt.verify(challengeToken);
    } catch {
      return reply.code(401).send({ error: 'Challenge ungültig oder abgelaufen' });
    }
    if (payload.typ !== 'mfa' || !payload.username || !payload.jti) {
      return reply.code(401).send({ error: 'Challenge ungültig oder abgelaufen' });
    }

    const attempt = mfaAttempts.get(payload.jti) ?? { count: 0, mintedAt: Date.now() };
    if (attempt.count >= MFA_MAX_ATTEMPTS) {
      return reply.code(401).send({ error: 'Zu viele Fehlversuche' });
    }
    attempt.count += 1;
    mfaAttempts.set(payload.jti, attempt);

    const user = getUser(payload.username);
    if (!user || !user.totp_enabled || (payload.tokenVersion ?? 0) !== (user.token_version ?? 0)) {
      return reply.code(401).send({ error: 'Challenge ungültig oder abgelaufen' });
    }

    // Account-scoped lockout (hardening item 3, #174 security review):
    // independent of source IP and of the per-jti cap above, both of which
    // reset for an attacker who rotates IP or mints a fresh challenge (which
    // only needs the password again — the case this guards against an
    // attacker who already has).
    const lockedUntil = totpLockedUntil(user.username);
    if (lockedUntil) {
      return reply.code(401).send({ error: 'Konto vorübergehend gesperrt — zu viele Fehlversuche' });
    }

    // TOTP code (with replay guard) or recovery code; shared with the re-auth step-up (#479).
    if (!verifySecondFactor(user, code)) {
      recordTotpFailure(user.username);
      return reply.code(401).send({ error: 'Ungültiger Code' });
    }

    clearTotpFailures(user.username);
    mfaAttempts.delete(payload.jti);
    return issueTokens(user.username, user.token_version ?? 0, reply);
  });

  // POST /api/auth/totp/setup — starts (or restarts) enrollment: generates a
  // fresh, unverified secret and stores it as pending. Never flips
  // totp_enabled — only POST /api/auth/totp/enable does, after a successful
  // code check (verify-before-enable, see #174 plan §5).
  //
  // Blocked while 2FA is already enabled: setTotpPending() also clears
  // totp_enabled, so without this check a session-only call (no password)
  // could silently turn 2FA off — exactly the bypass /disable's
  // password-reentry requirement exists to prevent, just routed through a
  // different endpoint. Disable first, then re-enroll.
  app.post('/api/auth/totp/setup', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 10, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const { username } = request.user as { username: string };
    if (getUser(username)?.totp_enabled) {
      return reply.code(400).send({ error: '2FA ist bereits aktiviert — zuerst deaktivieren, um neu einzurichten' });
    }
    const secret = generateTotpSecret();
    setTotpPending(username, secret);
    // otpauthUri/secret must only ever appear in the response body — never as a
    // query param or path segment, or they'd end up in the server's own access
    // log (Fastify logs at { level: 'info' }, which includes the request URL).
    return { secret, otpauthUri: buildOtpauthUri(secret, username), qrLabel: username };
  });

  // POST /api/auth/totp/enable — verifies a code against the pending secret
  // from /setup. Only on success does totp_enabled flip true and recovery
  // codes get generated. On a wrong code, the pending secret is left in place
  // so the user can retry without re-scanning.
  //
  // Requires re-entering the password (security review of #174 — BLOCKER 2):
  // requireJwt alone means a stolen access token, without the password, was
  // enough to turn 2FA on with a secret/recovery codes only the attacker
  // holds — an unrecoverable lockout for the real owner, since this app has
  // no password-reset flow. /disable and /recovery-codes/regenerate already
  // required the password for the equivalent reason; /enable was the odd one
  // out.
  //
  // Also blocked while already enabled (same reasoning as /setup above): it
  // would otherwise regenerate recovery codes and reset the replay-guard
  // counter on session alone.
  //
  // enableTotp() bumps token_version, which invalidates the very access token
  // this request is authenticated with — a fresh pair is minted and returned
  // in the same response so the caller isn't logged out mid-enrollment,
  // mirroring what /disable already does.
  app.post('/api/auth/totp/enable', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 10, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const { username } = request.user as { username: string };
    const { code, password } = (request.body ?? {}) as { code?: string; password?: unknown };
    const user = getUser(username);
    if (user?.totp_enabled) {
      return reply.code(400).send({ error: '2FA ist bereits aktiviert' });
    }
    if (!user) return reply.code(404).send({ error: 'Konto nicht gefunden' });
    // Password only: 2FA is still off here, and `code` belongs to the new secret (#479).
    if (!reauthOk(reply, user, { password }, { stepUp: false })) return reply;
    if (!user.totp_secret) {
      return reply.code(400).send({ error: 'Kein 2FA-Setup gestartet — zuerst /totp/setup aufrufen' });
    }
    if (!code || verifyTotpCode(user.totp_secret, code.trim(), username) === null) {
      return reply.code(401).send({ error: 'Ungültiger Code' });
    }
    const { codes, hashes } = generateRecoveryCodes();
    const newTokenVersion = enableTotp(username, hashes);
    logAdminAction(username, 'account.totp_enabled', username);
    return { ok: true, recoveryCodes: codes, ...issueTokens(username, newTokenVersion, reply) };
  });

  // POST /api/auth/totp/disable — requires re-entering the password (not just
  // having a session), so a stolen unlocked tab can't silently disable 2FA.
  // Bumps token_version (via disableTotp), which would otherwise kill the
  // caller's own access token mid-flow — a fresh token pair is minted and
  // returned in the same response so the UI doesn't silently 401 right after.
  app.post('/api/auth/totp/disable', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 10, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const { username } = request.user as { username: string };
    const user = getUser(username);
    if (!user) return reply.code(404).send({ error: 'Konto nicht gefunden' });
    // Password plus a TOTP or recovery code (#479): otherwise 2FA never acted as a second step.
    if (!reauthOk(reply, user, request.body)) return reply;
    // Guard mirrors /recovery-codes/regenerate, and deliberately sits *after* the
    // password check so it can't be used to probe whether an account has 2FA.
    // Without it, disableTotp() ran unconditionally - and it bumps token_version
    // unconditionally too, so a defensive or retried call on an account that never
    // had 2FA silently logged the user out of every other device while reporting
    // { ok: true } as if something had been turned off (#276).
    if (!user.totp_enabled) {
      return reply.code(400).send({ error: '2FA ist nicht aktiviert' });
    }
    disableTotp(username);
    logAdminAction(username, 'account.totp_disabled', username);
    const updated = getUser(username);
    return { ok: true, ...issueTokens(username, updated?.token_version ?? 0, reply) };
  });

  // POST /api/auth/totp/recovery-codes/regenerate — invalidates all previous
  // recovery codes. Does not touch totp_last_counter (unlike enableTotp),
  // since this isn't a re-enrollment.
  app.post('/api/auth/totp/recovery-codes/regenerate', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 5, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const { username } = request.user as { username: string };
    const user = getUser(username);
    if (!user) return reply.code(404).send({ error: 'Konto nicht gefunden' });
    // Password plus a TOTP or recovery code (#479): otherwise 2FA never acted as a second step.
    if (!reauthOk(reply, user, request.body)) return reply;
    if (!user.totp_enabled) {
      return reply.code(400).send({ error: '2FA ist nicht aktiviert' });
    }
    const { codes, hashes } = generateRecoveryCodes();
    setRecoveryCodes(username, hashes);
    logAdminAction(username, 'account.recovery_codes_regenerated', username);
    return { recoveryCodes: codes };
  });

  // POST /api/auth/refresh — trade a refresh token for a fresh access token.
  // Deliberately not behind requireJwt: the caller presents a refresh token in
  // the body, not an access token in the header (the access token it is
  // replacing has usually expired by then).
  app.post('/api/auth/refresh', {
    config: { rateLimit: { max: 60, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    // Two callers with different constraints. Android has no cookie jar and sends the
    // token in the body; the browser sends nothing and lets the httpOnly cookie ride
    // along (#299). Body wins when both are present, so an explicit token is never
    // silently ignored in favour of a stale cookie.
    const bodyToken = (request.body as { refreshToken?: string } | null)?.refreshToken;
    const cookieToken = request.cookies[REFRESH_COOKIE];
    const fromCookie = !bodyToken && !!cookieToken;
    const refreshToken = bodyToken ?? cookieToken;
    if (!refreshToken) return reply.code(400).send({ error: 'refreshToken erforderlich' });

    // A cookie-authenticated refresh is CSRF-able where SameSite can't help — the
    // cross-origin deployment, where the cookie must be SameSite=none. Requiring a
    // header no simple cross-site form or <img> can set forces a preflight, which
    // CORS then answers only for ALLOWED_ORIGIN. Not applied to the body path: that
    // caller already had to possess the token.
    if (fromCookie && CROSS_ORIGIN_DEPLOYMENT && request.headers['x-nagellacke-refresh'] !== '1') {
      return reply.code(403).send({ error: 'Fehlender X-Nagellacke-Refresh-Header' });
    }

    let payload: { username?: string; tokenVersion?: number; typ?: string };
    try {
      payload = app.jwt.verify(refreshToken);
    } catch {
      return reply.code(401).send({ error: 'Refresh-Token ungültig oder abgelaufen' });
    }
    // An access token must not be usable as a refresh token — otherwise a
    // leaked access token could be renewed indefinitely, undoing the short TTL.
    if (payload.typ !== 'refresh' || !payload.username) {
      return reply.code(401).send({ error: 'Refresh-Token ungültig oder abgelaufen' });
    }
    const user = getUser(payload.username);
    if (!user || (payload.tokenVersion ?? 0) !== (user.token_version ?? 0)) {
      // A rejected cookie is a dead cookie — drop it so the browser stops replaying it
      // on every reload after a logout-all or a deleted account.
      if (fromCookie) clearRefreshCookie(reply);
      return reply.code(401).send({ error: 'Refresh-Token ungültig oder abgelaufen' });
    }
    const tokens = issueTokens(payload.username, user.token_version ?? 0, reply);
    // This is the line that makes the cookie worth anything. A script injected into
    // the page can already call this endpoint and have the browser attach the cookie
    // for it — but if the response echoed the new refresh token, that script would
    // walk away with a 30-day credential and we would be exactly back where #299
    // started. The cookie path therefore hands back only the short-lived access
    // token; the refresh token exists solely as a cookie the script cannot read.
    if (fromCookie) return { token: tokens.token };
    return tokens;
  });

  // POST /api/auth/logout-all — invalidate every previously issued token for
  // the current user (e.g. after a device is lost/stolen). No way to revoke
  // a single token without per-token tracking, but bumping the version
  // covers the actual threat: an attacker with a stolen long-lived token.
  // POST /api/auth/logout — ends the session on this device only (#345). The
  // browser cannot drop the httpOnly refresh cookie itself, so without this
  // route "Abmelden" in the web app cleared its own state but left a cookie
  // that keeps trading itself for fresh access tokens for JWT_REFRESH_TTL. No
  // auth required: the access token may already have expired, and all this
  // can do is make a browser forget its own credential.
  app.post('/api/auth/logout', {
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (_request, reply) => {
    clearRefreshCookie(reply);
    return { ok: true };
  });

  app.post('/api/auth/logout-all', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 10, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const { username } = request.user as { username: string };
    bumpTokenVersion(username);
    // The version bump already makes the cookie's token unusable, but leaving it in
    // the browser means every subsequent reload sends a credential the server will
    // only reject. Clearing it is what makes "logged out" true on this device too.
    clearRefreshCookie(reply);
    return { ok: true };
  });

  // Every sync route below reads/writes only the authenticated user's own
  // collection. Previously they all operated on one global data.json, so any
  // account could read — and /api/sync/push could wipe — another's data (#87).

  // GET /api/sync — aktuellen Stand abrufen (JWT)
  app.get('/api/sync', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
  }, async (request) => {
    const { username } = request.user as { username: string };
    return { data: getData(username) };
  });

  // POST /api/sync — Daten zusammenführen (JWT)
  app.post('/api/sync', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const { username } = request.user as { username: string };
    const { data: clientData } = request.body as { data?: unknown };
    if (!clientData) return reply.code(400).send({ error: 'data erforderlich' });
    if (!isValidAppData(clientData)) return reply.code(400).send({ error: 'data ungültig' });
    // Deletion markers past the retention are dropped on every write (#464).
    const merged = purgeExpiredTombstones(mergeData(getData(username), clientData));
    setData(username, merged);
    return { data: merged };
  });

  // POST /api/sync/push — fertig gemergten Stand hochladen (JWT)
  // Merges against the current server state (rather than overwriting it) so a
  // client push based on a slightly stale snapshot can't clobber writes made
  // server-side in the meantime (e.g. by an AI background job).
  app.post('/api/sync/push', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const { username } = request.user as { username: string };
    const { data } = request.body as { data?: unknown };
    if (!data) return reply.code(400).send({ error: 'data erforderlich' });
    if (!isValidAppData(data)) return reply.code(400).send({ error: 'data ungültig' });
    // Merge rather than overwrite: AI jobs write to this user's collection in
    // the background, and a client push built from a stale snapshot would
    // otherwise silently drop those writes.
    const merged = purgeExpiredTombstones(mergeData(getData(username), data));
    setData(username, merged);
    return { ok: true };
  });

  // ── KI-Assistenz (AI Auto-Fill / Smart-Cart) ──────────────────────────────────

  // GET /api/ai/settings — secrets are never sent back, only whether they're set
  app.get('/api/ai/settings', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async () => {
    return aiSettingsView(getAiConfig());
  });

  // POST /api/ai/settings
  // requireAdmin, not requireJwt (#173): previously any registered user could
  // change the whole household's AI provider/keys — a latent bug fixed here as
  // a deliberate behavior tightening, called out in CHANGELOG.md.
  app.post('/api/ai/settings', {
    preHandler: requireAdmin,
    config: { rateLimit: { max: 20, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const body = request.body as Partial<{
      provider: AiConfig['provider'];
      openrouter: Partial<{ apiKey: string; model: string; freeOnly: boolean }>;
      gemini: Partial<{ apiKey: string; model: string }>;
      webSearch: Partial<{ backend: SearchBackend; searxngUrl: string; braveApiKey: string }>;
    }>;
    if (body.provider !== 'openrouter' && body.provider !== 'gemini') {
      return reply.code(400).send({ error: 'provider muss "openrouter" oder "gemini" sein' });
    }
    // Every field below was written through on an `!== undefined` check alone, so a
    // JSON number was stored under a key AiConfig types as `string` (#301). The type
    // drift is the smaller half: searxngUrl is the one field the handler calls a
    // method on (.trim()) before storing, so a number there threw a TypeError and the
    // route answered 500 — a server error for a plainly malformed request.
    // `undefined` stays valid throughout: omitting a field means "keep the current
    // value", which is how the UI saves a model change without resending a key it
    // was never shown.
    const stringFields: ReadonlyArray<readonly [unknown, string]> = [
      [body.openrouter?.apiKey, 'openrouter.apiKey'],
      [body.openrouter?.model, 'openrouter.model'],
      [body.gemini?.apiKey, 'gemini.apiKey'],
      [body.gemini?.model, 'gemini.model'],
      [body.webSearch?.searxngUrl, 'webSearch.searxngUrl'],
      [body.webSearch?.braveApiKey, 'webSearch.braveApiKey'],
    ];
    for (const [value, field] of stringFields) {
      if (value !== undefined && typeof value !== 'string') {
        return reply.code(400).send({ error: `${field} muss ein String sein` });
      }
    }
    if (body.openrouter?.freeOnly !== undefined && typeof body.openrouter.freeOnly !== 'boolean') {
      return reply.code(400).send({ error: 'openrouter.freeOnly muss ein Boolean sein' });
    }
    // Early reject (#401): the SearXNG address is fetched by the server, so a
    // private, loopback or non-https target is refused when it is entered, not
    // only silently on every search. An empty value clears the setting. The
    // check at fetch time (outbound.ts) stays the authoritative one.
    const searxngUrl = body.webSearch?.searxngUrl?.trim();
    if (searxngUrl) {
      try {
        await assertPublicOutboundUrl(searxngUrl);
      } catch (e) {
        if (e instanceof OutboundBlockedError) {
          return reply.code(400).send({ error: `webSearch.searxngUrl: ${e.message}` });
        }
        throw e;
      }
    }
    const current = getAiConfig();
    const config: AiConfig = {
      provider: body.provider,
      openrouter: {
        apiKey: body.openrouter?.apiKey !== undefined ? body.openrouter.apiKey : current.openrouter.apiKey,
        model: body.openrouter?.model || current.openrouter.model,
        freeOnly: body.openrouter?.freeOnly ?? current.openrouter.freeOnly,
      },
      gemini: {
        apiKey: body.gemini?.apiKey !== undefined ? body.gemini.apiKey : current.gemini.apiKey,
        model: body.gemini?.model || current.gemini.model,
      },
      webSearch: {
        backend: SEARCH_BACKENDS.includes(body.webSearch?.backend as SearchBackend)
          ? body.webSearch!.backend as SearchBackend
          : current.webSearch.backend,
        searxngUrl: body.webSearch?.searxngUrl !== undefined ? body.webSearch.searxngUrl.trim() : current.webSearch.searxngUrl,
        braveApiKey: body.webSearch?.braveApiKey !== undefined ? body.webSearch.braveApiKey : current.webSearch.braveApiKey,
      },
    };
    setAiConfig(config);
    const { username: actor } = request.user as { username: string };
    logAdminAction(actor, 'ai_settings.updated', undefined, { provider: config.provider });
    return { ok: true };
  });

  // POST /api/ai/autofill — kick off a background job to research color/finish.
  // Takes the polish's name/brand/num directly (not an id) — the result is
  // handed back via the job for the client to apply itself, so this doesn't
  // depend on the client having already synced the new polish to the server.
  app.post('/api/ai/autofill', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 20, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const { username } = request.user as { username: string };
    const { name, brand, num } = request.body as { name?: string; brand?: string; num?: string };
    if (!name) return reply.code(400).send({ error: 'name erforderlich' });
    if (!aiAllowed()) {
      return reply.code(403).send({ error: 'KI-Funktionen sind auf diesem Server deaktiviert' });
    }
    const config = getAiConfig();
    if (!isAiConfigured(config)) {
      return reply.code(400).send({ error: 'KI-Anbieter ist nicht konfiguriert (Einstellungen → KI-Assistenz)' });
    }
    const job: AiJob = {
      id: uuidv4(), type: 'autofill', status: 'pending', username,
      input: { polish: { name, brand: brand ?? '', num: num ?? '' } },
      createdAt: Date.now(), updatedAt: Date.now(),
    };
    addAiJob(job);
    setImmediate(() => { void processAiJobQueue(); });
    return { jobId: job.id };
  });

  // POST /api/ai/smart-cart — kick off a background job to research + add cart items
  app.post('/api/ai/smart-cart', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 10, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const { username } = request.user as { username: string };
    const { prompt } = request.body as { prompt?: string };
    if (!prompt || !prompt.trim()) return reply.code(400).send({ error: 'prompt erforderlich' });
    if (!aiAllowed()) {
      return reply.code(403).send({ error: 'KI-Funktionen sind auf diesem Server deaktiviert' });
    }
    const config = getAiConfig();
    if (!isAiConfigured(config)) {
      return reply.code(400).send({ error: 'KI-Anbieter ist nicht konfiguriert (Einstellungen → KI-Assistenz)' });
    }
    const job: AiJob = { id: uuidv4(), type: 'smart-cart', status: 'pending', username, input: { prompt: prompt.trim() }, createdAt: Date.now(), updatedAt: Date.now() };
    addAiJob(job);
    setImmediate(() => { void processAiJobQueue(); });
    return { jobId: job.id };
  });

  // GET /api/ai/jobs/:id — poll job status
  // Generous limit: the client polls this every 2s for up to 2 minutes while a
  // job runs (see pollAiJob), so ~60 requests per job is normal traffic.
  app.get('/api/ai/jobs/:id', {
    preHandler: requireJwt,
    config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const { username } = request.user as { username: string };
    const { id } = request.params as { id: string };
    const job = getAiJob(id);
    // Job ids are UUIDs, but a job carries its owner's prompt and researched
    // results, so ownership is checked rather than relying on unguessability.
    // 404 rather than 403 — don't confirm that someone else's job id exists.
    if (!job || !sameUsername(job.username, username)) return reply.code(404).send({ error: 'Job nicht gefunden' });
    return { job };
  });

  // ── SPA Fallback ──────────────────────────────────────────────────────────────
  // The SPA shell is only the answer for a path the web app itself could own.
  // /api/* (#67) and /photos/* (#435) are server namespaces: an unknown path in
  // there is a plain 404, not a 200 with index.html that looks like a resource.
  // The path is normalised first (query dropped, percent-encoding decoded,
  // leading slashes collapsed) so `//photos/x` or `/%70hotos/x` cannot dodge it.
  const isServerNamespace = (rawUrl: string): boolean => {
    let pathname = rawUrl.split('?')[0];
    try {
      pathname = decodeURIComponent(pathname);
    } catch {
      // malformed percent-encoding: judge the raw path
    }
    pathname = pathname.replace(/^\/+/, '/');
    return pathname.startsWith('/api/') || pathname === '/photos' || pathname.startsWith('/photos/');
  };
  app.setNotFoundHandler((request, reply) => {
    if (isServerNamespace(request.url)) {
      reply.code(404).send({ error: 'Not found' });
      return;
    }
    const index = path.join(process.cwd(), 'public', 'index.html');
    if (fs.existsSync(index)) {
      reply.type('text/html').send(fs.readFileSync(index));
    } else {
      reply.code(404).send({ error: 'Not found' });
    }
  });

  return app;
}

/** Accounts already warned about an unconfirmed recipient, so the log says it once. */
const unconfirmedWarned = new Set<string>();
const noLinkWarned = new Set<string>();

/**
 * The hourly report job. Schedules are per-user since #353 - each is independent, so one
 * user's config being broken (bad email, send failure) must not block the rest. `at` is
 * injectable so the tests can run it at "Monday 08:00 UTC".
 *
 * Every mail carries the unsubscribe link and headers (#457). A third-party recipient is
 * never mailed without them: if the server has lost its App-URL the report waits (the
 * owner's own address can still be mailed, they manage it in Settings).
 */
export async function runReportSchedules(at: Date = new Date()): Promise<void> {
  if (!isEmailConfigured()) return;

  for (const [reportUser, cfg] of getAllScheduleConfigs()) {
    if (!cfg.enabled || !cfg.toEmail) continue;

    const hour = at.getUTCHours();
    const dayOfWeek = at.getUTCDay(); // 0=Sun, 1=Mon
    const dayOfMonth = at.getUTCDate();

    const shouldSend = cfg.frequency === 'weekly'
      ? dayOfWeek === 1 && hour === 8  // Every Monday at 08:00 UTC
      : dayOfMonth === 1 && hour === 8; // 1st of each month at 08:00 UTC

    if (!shouldSend) continue;

    // Double opt-in (#449): a recipient nobody has confirmed gets nothing.
    const reportAccount = getUser(reportUser);
    if (!isRecipientConfirmed(cfg, reportAccount)) {
      if (!unconfirmedWarned.has(reportUser)) {
        unconfirmedWarned.add(reportUser);
        console.warn(`[reports] Schedule of "${reportUser}" skipped: its recipient is not confirmed (#449).`);
      }
      continue;
    }

    // Avoid sending twice in the same hour window
    if (cfg.lastSentAt) {
      const hoursSinceLast = (at.getTime() - cfg.lastSentAt) / (1000 * 60 * 60);
      if (hoursSinceLast < 2) continue;
    }

    const unsubscribe = reportUnsubscribeLinks(reportUser, cfg.toEmail);
    if (!unsubscribe && recipientStatus(cfg, reportAccount).via !== 'account') {
      if (!noLinkWarned.has(reportUser)) {
        noLinkWarned.add(reportUser);
        console.warn(`[reports] Schedule of "${reportUser}" skipped: no App-URL, so the mail could not carry an unsubscribe link (#457).`);
      }
      continue;
    }

    const refDate = new Date(at);
    if (cfg.frequency === 'weekly') {
      refDate.setUTCDate(at.getUTCDate() - 7);
    } else {
      refDate.setUTCMonth(at.getUTCMonth() - 1);
    }

    try {
      const { label } = getPeriodBounds(cfg.frequency === 'monthly' ? 'month' : 'week', refDate);
      const periodLabel = cfg.frequency === 'weekly' ? 'Wochen' : 'Monats';
      const baseUrl = appBaseUrl() || `http://localhost:${PORT}`;
      const html = generateReportHtml(getData(reportUser), cfg.frequency === 'monthly' ? 'month' : 'week', refDate, baseUrl, reportPhotoSigner(reportUser), unsubscribe?.pageUrl);
      await sendHtmlEmail(cfg.toEmail, `💅 Nagellacke ${periodLabel}bericht · ${label}`, html, unsubscribe?.headers);
      markScheduleSent(reportUser, at.getTime());
      console.log(`[reports] Scheduled ${cfg.frequency} report for "${reportUser}" sent to ${maskEmail(cfg.toEmail)}`);
    } catch (e: unknown) {
      // The recipient is often a third party: no full address in the log (#481).
      console.error(`[reports] Failed to send scheduled report for "${reportUser}": ${mailErrorText(e)}`);
    }
  }
}

async function main() {
  const app = await buildApp();

  // ── Report scheduler ──────────────────────────────────────────────────────────
  // Checks every hour whether any user's scheduled report should be sent (runReportSchedules).
  setInterval(() => { void runReportSchedules(); }, 60 * 60 * 1000); // every hour

  // ── Retention (#463, #464, #465) ─────────────────────────────────────────────────
  // Purges what an admin deletion left behind after 30 days and deletion markers older
  // than 90 days, and photo files no record references. Once now, so a server that was down for a while catches up at start,
  // then hourly. Idempotent, and a failing part is logged without stopping the rest.
  runRetentionJobs();
  setInterval(() => { runRetentionJobs(); }, 60 * 60 * 1000);

  startAiJobQueue();

  try {
    await app.listen({ port: PORT, host: '0.0.0.0' });
    if (API_KEY_IS_NEW) {
      console.log(newApiKeyNotice(API_KEY_FILE));
    } else {
      const age = apiKeyAgeDays();
      if (age !== null && age >= API_KEY_MAX_AGE_DAYS) {
        console.warn(
          `[SECURITY] Der Admin-API-Key ist ${age} Tage alt. Rotieren mit ` +
          'POST /api/admin/api-key/rotate (mit dem aktuellen X-Api-Key) oder ' +
          '`rm data/.api_key` + Neustart.',
        );
      }
    }
    if (isEmailConfigured() && !appBaseUrl()) {
      console.warn('[reports] WARNING: SMTP is configured but no App-URL is set — links in emails (report photos, password reset, address verification) will be broken. Set it under Admin → Server-Einstellungen or via APP_URL.');
    }
    const senderWarning = senderStartupWarning();
    if (senderWarning) console.warn(senderWarning);
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
}

// Skipped under vitest (VITEST is set automatically by the test runner) so
// importing this module for buildApp() in integration tests doesn't also bind
// a port and start the background intervals. NAGELLACKE_NO_AUTOSTART stays
// supported as an explicit opt-out for callers outside the test runner (#173).
if (!process.env.VITEST && process.env.NAGELLACKE_NO_AUTOSTART !== 'true') {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
