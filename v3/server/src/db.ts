import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { normalizeFinish, type AppData } from '@nagellacke/core';
import type { WebSearchConfig } from './websearch';
import { DEFAULT_WEB_SEARCH } from './websearch';
import { hashRecoveryCode } from './totp';
import type { StoredPasskey } from './passkeys';
import { BRANDING_PRESETS, DEFAULT_BRANDING_SETTINGS } from './branding';
import type { MovingNotice } from './movingNotice';
import type { BrandingPreset, BrandingSettings } from './branding';

// Stryker disable all: mutation testing (#498, stryker.config.json) covers only the username
// canonicalisation and the photo-ownership check in this file; the rest is out of scope.

export const DATA_DIR = process.env.DATA_DIR ?? path.join(process.cwd(), 'data');
const DATA_FILE = path.join(DATA_DIR, 'data.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
export const PHOTOS_DIR = path.join(DATA_DIR, 'photos');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(PHOTOS_DIR, { recursive: true });

// ── App data ──────────────────────────────────────────────────────────────────
//
// Each user gets their own collection. Before this, getData()/setData() operated
// on one global data.json regardless of which account was authenticated, so any
// two registered accounts shared — and could silently overwrite — the same
// collection, sticker list and diary (#87).

const EMPTY_DATA: AppData = { polishes: [], customCats: [], manicures: [], stickers: [] };

export const USER_DATA_DIR = path.join(DATA_DIR, 'users');

// Stryker restore all

/**
 * The canonical form of a username (#445): Unicode NFKC, then lowercase. Every
 * comparison, lookup, stored name and data-dir name goes through this, so
 * `ALICE`, `Alice` and a full-width `ａlice` are all the same account.
 *
 * NFKC folds compatibility look-alikes (full-width, ligatures, ...) onto their
 * plain form; the second normalize() keeps the result stable under the
 * lowercasing (idempotent: canonicalUsername(canonicalUsername(x)) is itself).
 * There is deliberately no character allowlist: accounts created before this
 * were never restricted to one, and canonicalisation must keep them reachable.
 */
export function canonicalUsername(username: string): string {
  return username.normalize('NFKC').toLowerCase().normalize('NFKC');
}

/** Whether two usernames denote the same account (canonical comparison). */
export function sameUsername(a: string, b: string): boolean {
  return canonicalUsername(a) === canonicalUsername(b);
}

// Stryker disable all

/**
 * Maps a username to a filesystem-safe directory name. Usernames are
 * user-supplied and reach us from the JWT, so they must never be interpolated
 * into a path unescaped — a name like `../../etc` would otherwise walk out of
 * DATA_DIR. Anything outside [A-Za-z0-9_-] is percent-escaped, which is
 * reversible and collision-free (unlike stripping). The name is canonicalised
 * first (#445), so `Alice` and `alice` — different strings, same directory on a
 * case-insensitive file system — can never end up as two accounts sharing one
 * data.json.
 */
function escapedDirName(name: string): string {
  return encodeURIComponent(name).replace(/[.*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
}

export function userDirName(username: string): string {
  return escapedDirName(canonicalUsername(username));
}

function userDataFile(username: string): string {
  return path.join(USER_DATA_DIR, userDirName(username), 'data.json');
}

function readDataFile(file: string): AppData {
  try {
    if (!fs.existsSync(file)) return EMPTY_DATA;
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as Partial<AppData>;
    return {
      polishes:   (raw.polishes   ?? []).map((p) => ({
        ...(p.count == null ? { ...p, count: 1 } : p),
        finish: normalizeFinish((p as { finish?: unknown }).finish),
      })),
      customCats: raw.customCats  ?? [],
      manicures:  raw.manicures   ?? [],
      stickers:   raw.stickers    ?? [],
    };
  } catch (e) {
    // The path embeds the (user-chosen) username, so it must never be the
    // format string itself: console.error treats %s/%d/%o in its first
    // argument as directives (CodeQL js/tainted-format-string). Pass it as an
    // argument to a constant format instead.
    console.error('%s corrupt — returning empty:', file, e);
    return EMPTY_DATA;
  }
}

function writeDataFile(file: string, data: AppData): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function getData(username: string): AppData {
  return readDataFile(userDataFile(username));
}

export function setData(username: string, data: AppData): void {
  writeDataFile(userDataFile(username), data);
}

// Stryker restore all

/**
 * Whether `filename` is referenced by one of the user's own records —
 * polishes, stickers, or a manicure photo/photo slot. Since #352 only the
 * fallback inside canAccessPhoto() for photos with no recorded uploader: a
 * reference is something any account can push, so on its own it proves
 * nothing about who uploaded the file.
 *
 * Deliberately checks soft-deleted records too (deletedAt set): the web
 * app's undo-snackbar flow marks a record deleted and syncs it *before* it
 * calls DELETE /api/photos for its photo, so at that point the only record
 * referencing the filename already has deletedAt set — excluding those
 * would make every normal delete-with-photo flow 403.
 */
export function userOwnsPhoto(username: string, filename: string): boolean {
  const data = getData(username);
  if (data.polishes.some((p) => p.photo === filename)) return true;
  if (data.stickers.some((s) => s.photo === filename)) return true;
  return data.manicures.some((m) => {
    if (m.photo === filename) return true;
    return Object.values(m.photos ?? {}).some((f) => f === filename);
  });
}

// ── Photo ownership (#352) ───────────────────────────────────────────────────
//
// Photos share one PHOTOS_DIR, so who may read or delete one used to be
// decided by userOwnsPhoto() alone: "some record of yours references it". That
// is a claim anyone can make — pushing a record whose `photo` is another
// account's filename was enough to pass it. The uploader is now recorded at
// upload time and is authoritative; references only decide for photos that
// have no recorded uploader (uploaded via X-Api-Key, which carries no account,
// or referenced by more than one account when the table was first built).

const PHOTO_OWNERS_FILE = path.join(DATA_DIR, 'photo_owners.json');

// Cached: /photos/* consults this on every thumbnail, and this process is the
// only writer.
let photoOwnersCache: Map<string, string> | null = null;

function photoOwners(): Map<string, string> {
  if (photoOwnersCache) return photoOwnersCache;
  try {
    // Stryker disable StringLiteral: equivalent mutant - without an encoding readFileSync returns a Buffer, which JSON.parse() stringifies to the same text
    const raw: unknown = fs.existsSync(PHOTO_OWNERS_FILE)
      ? JSON.parse(fs.readFileSync(PHOTO_OWNERS_FILE, 'utf-8'))
      : {};
    // Stryker restore StringLiteral
    photoOwnersCache = new Map(
      Object.entries(raw && typeof raw === 'object' ? raw : {})
        .filter((e): e is [string, string] => typeof e[1] === 'string'),
    );
  } catch (e) {
    console.error('photo_owners.json corrupt — falling back to record references:', e);
    photoOwnersCache = new Map();
  }
  return photoOwnersCache;
}

function writePhotoOwners(owners: Map<string, string>): void {
  const tmp = `${PHOTO_OWNERS_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(owners)));
  fs.renameSync(tmp, PHOTO_OWNERS_FILE);
  photoOwnersCache = owners;
}

export function recordPhotoOwner(filename: string, username: string): void {
  const owners = new Map(photoOwners());
  owners.set(filename, canonicalUsername(username));
  writePhotoOwners(owners);
}

export function forgetPhotoOwner(filename: string): void {
  const owners = photoOwners();
  if (!owners.has(filename)) return;
  const next = new Map(owners);
  next.delete(filename);
  writePhotoOwners(next);
}

export function photoOwner(filename: string): string | undefined {
  return photoOwners().get(filename);
}

/** Filenames of the photos whose recorded uploader (#352) is this account. */
export function photosOwnedBy(username: string): string[] {
  return [...photoOwners()].filter(([, owner]) => sameUsername(owner, username)).map(([f]) => f);
}

/**
 * Whether `username` may read or delete `filename`: admins always, otherwise
 * the recorded uploader — or, only for a photo without one, an account whose
 * records reference it. The single check behind GET /photos/*, DELETE
 * /api/photos/:filename and the per-file tokens in report emails.
 */
export function canAccessPhoto(username: string, filename: string): boolean {
  if (isAdmin(username)) return true;
  const owner = photoOwner(filename);
  if (owner !== undefined) return sameUsername(owner, username);
  return userOwnsPhoto(username, filename);
}

// Stryker disable all

function referencedPhotos(data: AppData): Set<string> {
  const files = new Set<string>();
  for (const p of data.polishes) if (p.photo) files.add(p.photo);
  for (const st of data.stickers) if (st.photo) files.add(st.photo);
  for (const m of data.manicures) {
    if (m.photo) files.add(m.photo);
    for (const f of Object.values(m.photos ?? {})) if (f) files.add(f);
  }
  return files;
}

/**
 * One-time startup backfill of photo_owners.json from what each account's
 * records reference, so photos uploaded before #352 get an owner too. A photo
 * referenced by more than one account is left without one: there is no way to
 * tell which of them uploaded it, so it keeps the old reference-based rule.
 * Runs only while the file does not exist yet; afterwards uploads maintain it.
 */
export function migratePhotoOwners(): void {
  if (fs.existsSync(PHOTO_OWNERS_FILE)) return;
  const seen = new Map<string, string | null>();
  for (const { username } of readUsers()) {
    for (const f of referencedPhotos(getData(username))) {
      const prev = seen.get(f);
      seen.set(f, prev === undefined || prev === username ? username : null);
    }
  }
  const owners = new Map<string, string>();
  for (const [f, u] of seen) if (u !== null) owners.set(f, u);
  writePhotoOwners(owners);
  if (owners.size) console.log(`[migration] Recorded owners for ${owners.size} existing photo(s) (#352).`);
}

/**
 * One-time migration of the pre-#87 global data.json into the first-registered
 * user's private collection. Runs at startup, before any request is served.
 *
 * The oldest account is the one that bootstrapped the server (registration is
 * gated on "no users exist yet" unless ALLOW_REGISTRATION is set), so it is the
 * one whose collection the global file actually represents. Every other account
 * starts empty — which is the point of the change, but does mean a shared
 * household deployment will see other members' collections go blank until they
 * re-sync from a device that still holds the data locally.
 *
 * The global file is renamed rather than deleted, so the pre-migration state
 * stays recoverable by hand.
 */
export function migrateGlobalDataToFirstUser(): void {
  if (!fs.existsSync(DATA_FILE)) return;

  const users = readUsers();
  if (users.length === 0) {
    console.warn('[migration] data.json exists but no users are registered — leaving it in place.');
    return;
  }

  const owner = users.reduce((a, b) => (a.created_at <= b.created_at ? a : b));
  const target = userDataFile(owner.username);
  if (fs.existsSync(target)) {
    console.warn(`[migration] ${owner.username} already has a private collection — leaving data.json in place.`);
    return;
  }

  writeDataFile(target, readDataFile(DATA_FILE));
  fs.renameSync(DATA_FILE, `${DATA_FILE}.pre-user-isolation`);
  console.log(
    `[migration] Global collection assigned to first-registered user "${owner.username}" (#87). ` +
    `Previous file kept as data.json.pre-user-isolation. Other accounts now start with an empty collection.`,
  );
}

// ── Canonical usernames (#445) ───────────────────────────────────────────────

/**
 * Thrown by migrateUsernamesToCanonical() when existing data cannot be moved
 * to canonical usernames without merging or overwriting accounts. Startup
 * aborts on it: serving requests would make the collision worse (a lookup by
 * canonical name could pick either account, and both would share one data dir).
 */
export class UsernameCollisionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsernameCollisionError';
  }
}

/**
 * One-time (idempotent) startup migration to canonical usernames (#445). Runs
 * before every other migration and before any request is served.
 *
 * Before #445 usernames were case-sensitive, so `alice` and `ALICE` could both
 * exist, and each got its own users/<name>/ directory — the same directory on a
 * case-insensitive file system. The migration therefore first looks for
 * collisions and refuses to start (UsernameCollisionError, listing every
 * affected name) rather than guessing which account wins or merging them:
 *   - two accounts whose names canonicalise to the same string;
 *   - a legacy data dir whose canonical target already holds a data.json.
 * Nothing is changed before all checks passed. The operator resolves it by hand
 * (rename or delete one account in users.json, move the data dir) and restarts.
 *
 * Without collisions every non-canonical account is renamed to its canonical
 * form: users.json, users/<dir>/, the keys of schedule.json, the owner values of
 * photo_owners.json and the username of ai_jobs.json. The users.json rewrite is
 * the last step, so a crash half way is simply resumed by the next start (a dir
 * that is already renamed is skipped). Old JWTs keep working: lookups are
 * case-insensitive and the auth hooks canonicalise the name they carry. The
 * audit log is history and keeps the names as they were written.
 */
export function migrateUsernamesToCanonical(): void {
  const users = readUsers();
  if (users.length === 0) return;

  const groups = new Map<string, string[]>();
  for (const u of users) {
    const key = canonicalUsername(u.username);
    groups.set(key, [...(groups.get(key) ?? []), u.username]);
  }
  const clashes = [...groups].filter(([, names]) => names.length > 1);
  if (clashes.length > 0) {
    const list = clashes
      .map(([key, names]) => `  "${key}": ${names.map((n) => JSON.stringify(n)).join(', ')}`)
      .join('\n');
    throw new UsernameCollisionError(
      `[migration] Refusing to start: these usernames collide case-insensitively (#445) and would share one ` +
      `account and data directory:\n${list}\n` +
      `Resolve it by hand: rename or remove all but one of each group in ${USERS_FILE} (and move or delete ` +
      `the matching directories under ${USER_DATA_DIR}), then restart. Nothing was changed.`,
    );
  }

  const renames = users.filter((u) => u.username !== canonicalUsername(u.username));
  if (renames.length === 0) return;

  // Plan the directory moves and check them all before touching anything.
  const entries = fs.existsSync(USER_DATA_DIR) ? new Set(fs.readdirSync(USER_DATA_DIR)) : new Set<string>();
  type DirMove = { from: string; to: string; mode: 'rename' | 'file' };
  const moves: DirMove[] = [];
  const dirConflicts: string[] = [];
  for (const u of renames) {
    const from = escapedDirName(u.username);   // the legacy, case-preserving name
    const to = userDirName(canonicalUsername(u.username));
    if (from === to || !entries.has(from)) continue;   // nothing on disk, or already moved
    if (!entries.has(to)) {
      moves.push({ from, to, mode: 'rename' });
    } else if (fs.existsSync(path.join(USER_DATA_DIR, to, 'data.json'))
        && fs.existsSync(path.join(USER_DATA_DIR, from, 'data.json'))) {
      dirConflicts.push(`  users/${from}/data.json and users/${to}/data.json`);
    } else {
      // The target holds only leftovers (e.g. data.json.deleted-* of a removed account).
      moves.push({ from, to, mode: 'file' });
    }
  }
  if (dirConflicts.length > 0) {
    throw new UsernameCollisionError(
      `[migration] Refusing to start: legacy data directories would be merged into an existing canonical one (#445):\n` +
      `${dirConflicts.join('\n')}\nMove or delete one of each pair under ${USER_DATA_DIR}, then restart. Nothing was changed.`,
    );
  }

  for (const m of moves) {
    const fromPath = path.join(USER_DATA_DIR, m.from);
    const toPath = path.join(USER_DATA_DIR, m.to);
    if (m.mode === 'rename') {
      // Two steps: on a case-insensitive file system Alice -> alice is a no-op
      // (or an error) as a direct rename.
      const tmp = `${fromPath}.canonical-${process.pid}`;
      fs.renameSync(fromPath, tmp);
      fs.renameSync(tmp, toPath);
    } else {
      const src = path.join(fromPath, 'data.json');
      if (fs.existsSync(src)) fs.renameSync(src, path.join(toPath, 'data.json'));
    }
  }

  // Keyed side tables follow the rename; each is a no-op once canonical.
  const owners = photoOwners();
  if ([...owners.values()].some((o) => o !== canonicalUsername(o))) {
    writePhotoOwners(new Map([...owners].map(([f, o]) => [f, canonicalUsername(o)] as [string, string])));
  }
  const schedules = readScheduleStore();
  if ([...schedules].some(([k, c]) => k !== canonicalUsername(k) || (c.username !== undefined && c.username !== canonicalUsername(c.username)))) {
    const next = new Map<string, ScheduleConfig>();
    for (const [k, c] of schedules) {
      const key = canonicalUsername(k);
      if (next.has(key)) continue;
      next.set(key, { ...c, ...(c.username !== undefined ? { username: key } : {}) });
    }
    writeScheduleStore(next);
  }
  const jobs = readAiJobs();
  if (jobs.some((j) => j.username !== canonicalUsername(j.username))) {
    writeAiJobs(jobs.map((j) => ({ ...j, username: canonicalUsername(j.username) })));
  }

  writeUsers(users.map((u) => ({ ...u, username: canonicalUsername(u.username) })));
  console.log(
    `[migration] ${renames.length} username(s) converted to canonical lowercase form (#445): ` +
    renames.map((u) => `"${u.username}" -> "${canonicalUsername(u.username)}"`).join(', '),
  );
}

// ── Users ─────────────────────────────────────────────────────────────────────

export type UserRole = 'admin' | 'user';

export interface User {
  username: string;
  password_hash: string;
  created_at: number;
  email?: string;
  token_version?: number;
  /**
   * Absent on every row written before #173 — treated as 'user' everywhere
   * that reads it. Deliberately NOT carried in the JWT: tokenVersionValid()
   * already does a getUser() lookup on every authenticated request (to check
   * token_version), so role is read from that same lookup instead of adding a
   * second source of truth. A promotion/demotion therefore takes effect on the
   * very next request, not the next login.
   */
  role?: UserRole;
  // TOTP (2FA, #174). Zero-migration: readUsers() has no normalizer, so
  // existing records simply lack these keys and read back as undefined —
  // every call site that gates on them already treats undefined as "off".
  totp_secret?: string;          // base32, set by setTotpPending; only "live" once totp_enabled is true
  totp_enabled?: boolean;        // false/undefined until verify-before-enable succeeds
  totp_last_counter?: number;    // replay guard — see totp.ts / login/verify
  recovery_codes?: string[];     // sha256 hex hashes, single-use
  // Account-scoped brute-force lockout for /api/auth/login/verify (#174
  // follow-up security review). Independent of source IP and of the
  // per-challenge (`jti`) attempt cap in index.ts's in-memory mfaAttempts map —
  // both of those reset for an attacker who rotates IP or mints a fresh
  // challenge (a fresh challenge just needs the password again, which is
  // exactly the case this guards: an attacker who already has the password).
  // Persisted here (rather than in-memory) so a server restart doesn't reset
  // it — seemed clearly worth doing since the field already lives right next
  // to totp_last_counter with the same persistence story.
  totp_fail_count?: number;
  totp_locked_until?: number;    // epoch ms; login/verify rejects while in the future
  // Account-scoped brute-force lockout for plain (non-2FA) /api/auth/login
  // (#259 hardening pass) — same shape and reasoning as totp_fail_count /
  // totp_locked_until above, kept as separate fields since a wrong password
  // and a wrong TOTP code are different failure modes with independent budgets.
  login_fail_count?: number;
  login_locked_until?: number;
  // Password reset (#324 S17). Only the sha256 of the emailed token is stored, the
  // pattern recovery_codes uses: a leaked users.json does not hand out reset links.
  reset_hash?: string;
  reset_expires?: number;        // epoch ms
  reset_sent_at?: number;        // epoch ms; throttles repeat mails to one address
  // E-mail verification (#324 S19), same shape. Unverified accounts work fully; they
  // only cannot trigger a password reset, since the reset mail goes to that address.
  email_verified?: boolean;
  verify_hash?: string;
  verify_expires?: number;
  verify_sent_at?: number;
  // Timestamps of address changes in the last 24 h (#483), for the daily limit. Kept when the
  // address is removed, so remove + add cannot reset it.
  email_changes_at?: number[];
  // Passkeys (#228). The user handle is random rather than the username, so an
  // authenticator's stored account list does not carry the name into other contexts.
  webauthn_user_id?: string;     // base64url, 16 random bytes, fixed per account
  webauthn_credentials?: StoredPasskey[];
}

function readUsers(): User[] {
  try {
    if (!fs.existsSync(USERS_FILE)) return [];
    return JSON.parse(fs.readFileSync(USERS_FILE, 'utf-8')) as User[];
  } catch (e) {
    console.error('users.json corrupt — returning empty:', e);
    return [];
  }
}

// Holds password hashes and, as of #174, TOTP secrets and recovery-code
// hashes — the same trust boundary as .jwt_secret and .api_key (DATA_DIR,
// host-level trust; no separate encryption layer, see #174 plan §2).
function writeUsers(users: User[]): void {
  const tmp = `${USERS_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(users), { mode: 0o600 });
  fs.renameSync(tmp, USERS_FILE);
}

/**
 * The accounts for a job that must not mistake an unreadable users.json for "no accounts"
 * (readUsers() answers [] then): null when the file exists but cannot be parsed or is not
 * a list.
 */
export function readUsersStrict(): User[] | null {
  try {
    if (!fs.existsSync(USERS_FILE)) return [];
    const raw: unknown = JSON.parse(fs.readFileSync(USERS_FILE, 'utf-8'));
    return Array.isArray(raw) ? raw as User[] : null;
  } catch {
    return null;
  }
}

export function getUser(username: string): User | undefined {
  return readUsers().find((u) => sameUsername(u.username, username));
}

export function getUserCount(): number {
  return readUsers().length;
}

/**
 * The account that bootstrapped this server (registration is gated on "no users
 * exist yet" unless ALLOW_REGISTRATION is set). Used as the owner for data that
 * predates per-user isolation and carries no username of its own (#87).
 */
export function getFirstUsername(): string | undefined {
  const users = readUsers();
  if (users.length === 0) return undefined;
  return users.reduce((a, b) => (a.created_at <= b.created_at ? a : b)).username;
}

export function createUser(username: string, passwordHash: string, role?: UserRole): void {
  const users = readUsers();
  // The uniqueness constraint of the (file-based) user table (#445): callers
  // pre-check with getUser() to answer 409, this is the backstop that makes a
  // case-variant duplicate impossible whatever path leads here.
  if (users.some((u) => sameUsername(u.username, username))) {
    throw new Error('username already exists');
  }
  users.push({ username: canonicalUsername(username), password_hash: passwordHash, created_at: Date.now(), ...(role ? { role } : {}) });
  writeUsers(users);
}

// Bumps a user's token_version, immediately invalidating every previously
// issued JWT for that user (they carry the old version and get rejected by
// requireJwt). Returns the new version so callers don't need a second read.
export function bumpTokenVersion(username: string): number {
  const users = readUsers();
  const idx = users.findIndex((u) => sameUsername(u.username, username));
  if (idx < 0) return 0;
  const next = (users[idx].token_version ?? 0) + 1;
  users[idx] = { ...users[idx], token_version: next };
  writeUsers(users);
  return next;
}

/**
 * Sets the account's e-mail address. A changed address is unverified again (#324 S19):
 * whoever controlled the old one proved nothing about the new one. Setting the same
 * address again keeps its status.
 */
export function updateUserEmail(username: string, email: string): void {
  const users = readUsers();
  const idx = users.findIndex((u) => sameUsername(u.username, username));
  if (idx >= 0) {
    const unchanged = users[idx].email === email;
    users[idx] = { ...users[idx], email };
    if (!unchanged) {
      // A new address starts unverified, and no link mailed earlier may work any more (#475):
      // a password-reset link sitting in the old inbox would otherwise outlive the change.
      for (const k of ['email_verified', 'verify_hash', 'verify_expires', 'verify_sent_at', 'reset_hash', 'reset_expires', 'reset_sent_at'] as const) {
        delete users[idx][k];
      }
    }
    writeUsers(users);
  }
}

/**
 * Removes the account's e-mail address (#471): the address, its verification state and any
 * outstanding verification or password-reset token, so no link mailed to it earlier still
 * works. Returns the removed address (as stored), or null when the account had none.
 * Without an address there is no password reset; the route warns about that first.
 */
export function removeUserEmail(username: string): string | null {
  const users = readUsers();
  const idx = users.findIndex((u) => sameUsername(u.username, username));
  if (idx < 0 || !users[idx].email) return null;
  const removed = users[idx].email ?? null;
  const next: User = { ...users[idx] };
  for (const k of ['email', 'email_verified', 'verify_hash', 'verify_expires', 'verify_sent_at', 'reset_hash', 'reset_expires', 'reset_sent_at'] as const) {
    delete next[k];
  }
  users[idx] = next;
  writeUsers(users);
  return removed;
}

/** Shallow-merges `changes` into one user; a key set to undefined is removed. */
export function patchUser(username: string, changes: Partial<Omit<User, 'username'>>): void {
  const users = readUsers();
  const idx = users.findIndex((u) => sameUsername(u.username, username));
  if (idx < 0) return;
  const next: User = { ...users[idx] };
  for (const [k, v] of Object.entries(changes) as [keyof User, unknown][]) {
    if (v === undefined) delete next[k];
    else (next as unknown as Record<string, unknown>)[k] = v;
  }
  users[idx] = next;
  writeUsers(users);
}

export function findUsers(predicate: (u: User) => boolean): User[] {
  return readUsers().filter(predicate);
}

/**
 * Replaces the password after a reset (#324 S17): clears the reset token so the link
 * works once, clears the login lockout the forgotten password may have caused, and
 * bumps token_version so every session and photo link issued before is dead.
 * `removePasskeys` also drops every passkey (#478): a passkey an intruder added signs in
 * without the password and would otherwise survive the reset.
 */
export function resetPassword(username: string, passwordHash: string, options: { removePasskeys?: boolean } = {}): void {
  const users = readUsers();
  const idx = users.findIndex((u) => sameUsername(u.username, username));
  if (idx < 0) return;
  const next: User = {
    ...users[idx],
    password_hash: passwordHash,
    token_version: (users[idx].token_version ?? 0) + 1,
  };
  delete next.reset_hash;
  delete next.reset_expires;
  delete next.login_fail_count;
  delete next.login_locked_until;
  if (options.removePasskeys) delete next.webauthn_credentials;
  users[idx] = next;
  writeUsers(users);
}

// ── TOTP (2FA, #174) ─────────────────────────────────────────────────────────

/**
 * Stores a freshly generated, *unverified* TOTP secret. `totp_enabled` is
 * deliberately left untouched — enable-before-verify never happens; only
 * enableTotp() (called after a successful code check) flips it. Calling this
 * again (e.g. the user re-scans) simply replaces the pending secret.
 */
export function setTotpPending(username: string, secret: string): void {
  const users = readUsers();
  const idx = users.findIndex((u) => sameUsername(u.username, username));
  if (idx >= 0) {
    users[idx] = { ...users[idx], totp_secret: secret, totp_enabled: false };
    writeUsers(users);
  }
}

/**
 * Flips totp_enabled on and stores recovery-code hashes. Only ever called
 * after a verify step succeeds.
 *
 * Also bumps token_version (security review of #174 — BLOCKER 1): without
 * this, a refresh token stolen *before* enrollment stays valid forever after
 * 2FA is turned on, since /api/auth/refresh only checks tokenVersion, never
 * totp_enabled. Bumping it here invalidates every session that predates
 * enrollment, including the enrolling user's own — the caller (POST
 * /api/auth/totp/enable) mints and returns a fresh pair in the same response
 * so the UI doesn't 401 mid-flow, mirroring what disableTotp() already does.
 * Returns the new token_version so the caller doesn't need a second read.
 *
 * Clears any stale account-lockout counters too, so a locked-out account that
 * disables and re-enrolls 2FA doesn't start back at zero attempts already
 * spent.
 */
export function enableTotp(username: string, recoveryCodeHashes: string[]): number {
  const users = readUsers();
  const idx = users.findIndex((u) => sameUsername(u.username, username));
  if (idx < 0) return 0;
  const nextVersion = (users[idx].token_version ?? 0) + 1;
  const { totp_fail_count, totp_locked_until, ...rest } = users[idx];
  void totp_fail_count; void totp_locked_until;
  users[idx] = {
    ...rest,
    totp_enabled: true,
    totp_last_counter: -1,
    recovery_codes: recoveryCodeHashes,
    token_version: nextVersion,
  };
  writeUsers(users);
  return nextVersion;
}

/**
 * Clears all TOTP fields and bumps token_version, so a leaked session from
 * before the disable cannot be used to silently re-enable 2FA (e.g. under an
 * attacker-controlled authenticator) on the same account.
 */
export function disableTotp(username: string): void {
  const users = readUsers();
  const idx = users.findIndex((u) => sameUsername(u.username, username));
  if (idx >= 0) {
    const { totp_secret, totp_enabled, totp_last_counter, recovery_codes, totp_fail_count, totp_locked_until, ...rest } = users[idx];
    void totp_secret; void totp_enabled; void totp_last_counter; void recovery_codes;
    void totp_fail_count; void totp_locked_until;
    users[idx] = { ...rest, token_version: (rest.token_version ?? 0) + 1 };
    writeUsers(users);
  }
}

/**
 * Replaces recovery-code hashes without touching totp_enabled/totp_last_counter
 * — used by the "regenerate recovery codes" endpoint, which must not reset the
 * replay-guard counter the way enableTotp() (re-enrollment) does.
 */
export function setRecoveryCodes(username: string, hashes: string[]): void {
  const users = readUsers();
  const idx = users.findIndex((u) => sameUsername(u.username, username));
  if (idx >= 0) {
    users[idx] = { ...users[idx], recovery_codes: hashes };
    writeUsers(users);
  }
}

/** Persists the replay-guard counter after an accepted TOTP code. */
export function updateTotpCounter(username: string, counter: number): void {
  const users = readUsers();
  const idx = users.findIndex((u) => sameUsername(u.username, username));
  if (idx >= 0) {
    users[idx] = { ...users[idx], totp_last_counter: counter };
    writeUsers(users);
  }
}

/**
 * Hashes `code`, scans recovery_codes for a match with a constant-time
 * comparison (avoids a timing side channel across candidates), splices the
 * matched hash out (single-use) and persists. Returns whether a match was found.
 */
export function consumeRecoveryCode(username: string, code: string): boolean {
  const users = readUsers();
  const idx = users.findIndex((u) => sameUsername(u.username, username));
  if (idx < 0) return false;
  const hashes = users[idx].recovery_codes ?? [];
  const candidate = hashRecoveryCode(code);
  const candidateBuf = Buffer.from(candidate);
  const matchIdx = hashes.findIndex((h) => {
    const hBuf = Buffer.from(h);
    return hBuf.length === candidateBuf.length && crypto.timingSafeEqual(hBuf, candidateBuf);
  });
  if (matchIdx < 0) return false;
  const remaining = hashes.slice(0, matchIdx).concat(hashes.slice(matchIdx + 1));
  users[idx] = { ...users[idx], recovery_codes: remaining };
  writeUsers(users);
  return true;
}

// Account-scoped brute-force lockout for /api/auth/login/verify (security
// review of #174, hardening items 3+4). The route rate limit (per IP) and the
// per-challenge attempt cap in index.ts's mfaAttempts map (per `jti`) both
// reset for an attacker who rotates IP or mints a fresh challenge — minting a
// fresh challenge only needs the password again, and this guards exactly the
// case where the attacker already has it. This counter is keyed on the
// account alone and persisted here, so it survives both.
const TOTP_ACCOUNT_MAX_FAILURES = 10;
const TOTP_ACCOUNT_LOCKOUT_MS = 15 * 60 * 1000;

/**
 * Records one failed TOTP/recovery-code verification against `username`. On
 * the Nth consecutive failure (no successful verification in between —
 * clearTotpFailures resets the counter), locks the account for
 * TOTP_ACCOUNT_LOCKOUT_MS. Returns the lockout expiry (epoch ms) if the
 * account is now locked, or 0 otherwise. Already-locked accounts are left
 * untouched rather than having their lockout extended by further attempts —
 * the fixed window is enough to make guessing impractical without also
 * giving an attacker a way to keep a victim locked out indefinitely.
 */
export function recordTotpFailure(username: string): number {
  const users = readUsers();
  const idx = users.findIndex((u) => sameUsername(u.username, username));
  if (idx < 0) return 0;
  const now = Date.now();
  const user = users[idx];
  if (user.totp_locked_until && user.totp_locked_until > now) {
    return user.totp_locked_until;
  }
  const count = (user.totp_fail_count ?? 0) + 1;
  if (count >= TOTP_ACCOUNT_MAX_FAILURES) {
    const lockedUntil = now + TOTP_ACCOUNT_LOCKOUT_MS;
    users[idx] = { ...user, totp_fail_count: 0, totp_locked_until: lockedUntil };
    writeUsers(users);
    return lockedUntil;
  }
  users[idx] = { ...user, totp_fail_count: count };
  writeUsers(users);
  return 0;
}

/** Resets the failure counter after a successful verification. */
export function clearTotpFailures(username: string): void {
  const users = readUsers();
  const idx = users.findIndex((u) => sameUsername(u.username, username));
  if (idx < 0) return;
  if (!users[idx].totp_fail_count && !users[idx].totp_locked_until) return;
  const { totp_fail_count, totp_locked_until, ...rest } = users[idx];
  void totp_fail_count; void totp_locked_until;
  users[idx] = rest;
  writeUsers(users);
}

/** Returns the lockout expiry (epoch ms) if `username` is currently locked out, or 0 otherwise. */
export function totpLockedUntil(username: string): number {
  const user = getUser(username);
  if (!user?.totp_locked_until) return 0;
  return user.totp_locked_until > Date.now() ? user.totp_locked_until : 0;
}

// Account-scoped brute-force lockout for plain (non-2FA) /api/auth/login
// (#259 hardening pass). The route already has a per-IP rate limit (10
// req/15min), but that alone doesn't stop an attacker distributing password
// guesses for one known username across many source IPs — 2FA's login/verify
// already had this account-scoped backstop, plain login didn't. Mirrors
// recordTotpFailure/clearTotpFailures/totpLockedUntil above exactly, just
// keyed on a separate pair of fields.
const LOGIN_MAX_FAILURES = 10;
const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;

/**
 * Records one failed password check against `username`. On the Nth
 * consecutive failure, locks the account for LOGIN_LOCKOUT_MS. Returns the
 * lockout expiry (epoch ms) if the account is now locked, or 0 otherwise.
 */
export function recordLoginFailure(username: string): number {
  const users = readUsers();
  const idx = users.findIndex((u) => sameUsername(u.username, username));
  if (idx < 0) return 0;
  const now = Date.now();
  const user = users[idx];
  if (user.login_locked_until && user.login_locked_until > now) {
    return user.login_locked_until;
  }
  const count = (user.login_fail_count ?? 0) + 1;
  if (count >= LOGIN_MAX_FAILURES) {
    const lockedUntil = now + LOGIN_LOCKOUT_MS;
    users[idx] = { ...user, login_fail_count: 0, login_locked_until: lockedUntil };
    writeUsers(users);
    return lockedUntil;
  }
  users[idx] = { ...user, login_fail_count: count };
  writeUsers(users);
  return 0;
}

/** Resets the failure counter after a successful login. */
export function clearLoginFailures(username: string): void {
  const users = readUsers();
  const idx = users.findIndex((u) => sameUsername(u.username, username));
  if (idx < 0) return;
  if (!users[idx].login_fail_count && !users[idx].login_locked_until) return;
  const { login_fail_count, login_locked_until, ...rest } = users[idx];
  void login_fail_count; void login_locked_until;
  users[idx] = rest;
  writeUsers(users);
}

/** Returns the lockout expiry (epoch ms) if `username` is currently locked out, or 0 otherwise. */
export function loginLockedUntil(username: string): number {
  const user = getUser(username);
  if (!user?.login_locked_until) return 0;
  return user.login_locked_until > Date.now() ? user.login_locked_until : 0;
}

// ── Admin / roles (#173) ────────────────────────────────────────────────────

export interface AdminUserView {
  username: string;
  email?: string;
  role: UserRole;
  createdAt: number;
}

function toAdminView(u: User): AdminUserView {
  // Project explicitly — never spread a raw User, it carries password_hash.
  return { username: u.username, email: u.email, role: u.role ?? 'user', createdAt: u.created_at };
}

export function isAdmin(username: string): boolean {
  return getUser(username)?.role === 'admin';
}

export function countAdmins(): number {
  return readUsers().filter((u) => u.role === 'admin').length;
}

export function listUsers(): AdminUserView[] {
  return readUsers().map(toAdminView);
}

export function setUserRole(username: string, role: UserRole): void {
  const users = readUsers();
  const idx = users.findIndex((u) => sameUsername(u.username, username));
  if (idx < 0) return;
  users[idx] = { ...users[idx], role };
  writeUsers(users);
}

/**
 * Removes a user's login. The user's collection file is renamed (not
 * deleted) — same "rename, never destroy" pattern as
 * migrateGlobalDataToFirstUser() above — to `data.json.deleted-<now>`; the
 * leftover is purged 30 days later by retention.ts (#463), which is also where
 * the admin route's adminDeleteAccount() records it. Returns the new file name
 * (null when there was no collection file).
 * Does not touch schedule.json or ai_jobs.json; callers (index.ts) handle the
 * schedule-orphan cleanup, since that also has to talk to the report
 * scheduler's config shape.
 */
export function deleteUser(username: string, now: number = Date.now()): string | null {
  const users = readUsers().filter((u) => !sameUsername(u.username, username));
  writeUsers(users);
  const dataFile = userDataFile(username);
  const renamed = fs.existsSync(dataFile) ? `${path.basename(dataFile)}.deleted-${now}` : null;
  if (renamed) {
    fs.renameSync(dataFile, path.join(path.dirname(dataFile), renamed));
  }
  // Otherwise a later account registered under the same name would inherit
  // this one's photos (#352).
  const owners = photoOwners();
  if ([...owners.values()].some((o) => sameUsername(o, username))) {
    writePhotoOwners(new Map([...owners].filter(([, u]) => !sameUsername(u, username))));
  }
  return renamed;
}

/**
 * Self-service account deletion (#324 S21). Unlike deleteUser() on its own, which an
 * admin uses and which keeps the collection recoverable by hand, this erases: someone
 * deleting their own account is asking for their data to be gone, not archived.
 *
 * Photos go too, but only those this account uploaded *and* no other account's records
 * reference — a photo someone else still shows is theirs to keep. Photos with no
 * recorded uploader (X-Api-Key uploads, or from before #352) are left alone, since
 * nothing says whose they are. Schedule and AI jobs are removed by the caller-free
 * helpers here so nothing keyed on the name survives.
 */
export function eraseAccount(username: string): { photosDeleted: number; photosKept: number } {
  // Photos first, while the owner table still names this account.
  const others = readUsers().map((u) => u.username).filter((u) => !sameUsername(u, username));
  const owned = [...photoOwners()].filter(([, owner]) => sameUsername(owner, username)).map(([f]) => f);
  const photosRoot = path.resolve(PHOTOS_DIR);
  let photosDeleted = 0;
  let photosKept = 0;
  for (const filename of owned) {
    // Kept for the accounts that still show it. deleteUser() below drops this account's
    // ownership records, so access to a kept photo falls back to those references.
    if (others.some((o) => userOwnsPhoto(o, filename))) { photosKept++; continue; }
    const file = path.resolve(photosRoot, filename);
    if (!file.startsWith(photosRoot + path.sep)) continue;
    fs.rmSync(file, { force: true });
    photosDeleted++;
  }
  deleteUser(username);
  // The whole directory, including the data.json.deleted-* deleteUser just renamed.
  const dir = path.resolve(USER_DATA_DIR, userDirName(username));
  if (dir.startsWith(path.resolve(USER_DATA_DIR) + path.sep)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  deleteScheduleConfig(username);
  deleteAiJobsOf(username);
  return { photosDeleted, photosKept };
}

// ── Audit log (#173) ──────────────────────────────────────────────────────────

export interface AuditEntry {
  ts: number;
  actor: string;
  action: string;
  target?: string;
  meta?: Record<string, unknown>;
}

const AUDIT_FILE = path.join(DATA_DIR, 'audit.json');
const MAX_AUDIT_ENTRIES = 500;

function readAudit(): AuditEntry[] {
  try {
    if (!fs.existsSync(AUDIT_FILE)) return [];
    return JSON.parse(fs.readFileSync(AUDIT_FILE, 'utf-8')) as AuditEntry[];
  } catch {
    return [];
  }
}

function writeAudit(entries: AuditEntry[]): void {
  const tmp = `${AUDIT_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(entries), { mode: 0o600 });
  fs.renameSync(tmp, AUDIT_FILE);
}

/**
 * Records one admin action. Never pass a secret value in `meta` — log that a
 * field changed ("smtp.pass changed"), not what it changed to.
 */
export function logAdminAction(actor: string, action: string, target?: string, meta?: Record<string, unknown>): void {
  const entries = readAudit();
  entries.push({ ts: Date.now(), actor, action, target, meta });
  writeAudit(entries.slice(-MAX_AUDIT_ENTRIES));
}

export function getAuditLog(): AuditEntry[] {
  // Newest first.
  return [...readAudit()].reverse();
}

/**
 * One-time migration promoting the earliest-registered user to admin.
 * Idempotent (no-op once any admin exists) and safe to call on every
 * startup, in the same slot as migrateGlobalDataToFirstUser() — before any
 * request is served.
 *
 * Covers the "existing install being upgraded" case from #173: an operator
 * who never opens the panel gets exactly one admin (the account that
 * bootstrapped the server) with zero action required. The "fresh install"
 * case is a no-op here (no users yet) and handled instead at
 * POST /api/auth/register, which promotes the very first registered user
 * directly so there's no window where that user isn't yet admin.
 */
export function migrateFirstUserToAdmin(): void {
  const users = readUsers();
  if (users.length === 0) return;
  if (users.some((u) => u.role === 'admin')) return;
  const owner = users.reduce((a, b) => (a.created_at <= b.created_at ? a : b));
  const idx = users.findIndex((u) => sameUsername(u.username, owner.username));
  users[idx] = { ...users[idx], role: 'admin' };
  writeUsers(users);
  console.log(`[migration] "${owner.username}" (first-registered user) promoted to admin (#173).`);
}

// ── Server settings (registration / SMTP / app URL) (#173) ───────────────────
//
// PRECEDENCE RULE — the opposite of loadOrCreateSecret()'s env-then-file order
// in index.ts: a value saved here WINS over the corresponding environment
// variable when present; the env var is only the fallback for a field never
// touched in the admin panel. loadOrCreateSecret() protects JWT_SECRET, which
// must never silently change under an operator who deliberately pinned it via
// env — there is no such constraint on SMTP/registration/appUrl, and the
// issue's requirement ("every setting reachable through the web app") only
// holds if a value saved in the panel actually takes effect over a stale env
// var left set on the host.

export interface ServerSettings {
  /** Shadows ALLOW_REGISTRATION when set; env var is the fallback. */
  allowRegistration?: boolean;
  smtp?: { host: string; port: number; user: string; pass: string; from: string; secure?: boolean };
  /** Shadows APP_URL when set; env var is the fallback. */
  appUrl?: string;
  // The next three have no env-var fallback: undefined simply means the default.
  // Photos and AI sit at the top level rather than under publicInstance because
  // they make sense on a LAN install too, and nested it would be unclear whether
  // they still apply with the public mode off (#324).
  /** Server-wide switch for new photo uploads. undefined = allowed. */
  photoUploadsEnabled?: boolean;
  /** Server-wide switch for AI jobs, on top of ai_config.json. undefined = allowed. */
  aiEnabled?: boolean;
  /** Cloud operation: an instance open to strangers rather than a household LAN. */
  publicInstance?: { enabled?: boolean };
  /** Require a proof of work on POST /api/auth/register (#324 S13). undefined = off. */
  registrationPow?: boolean;
  /**
   * Narrows the passkey relying party to a parent domain of the App-URL's host (#228),
   * e.g. `example.de` for `app.example.de`. Unset = the App-URL's host itself.
   */
  webauthnRpId?: string;
  /** Announces that this instance moves to another address (movingNotice.ts). Unset = no notice. */
  movingNotice?: MovingNotice;
}

/** Whether new photos may be uploaded (#324). Deleting and reading are never affected. */
export function photoUploadsAllowed(): boolean {
  return getServerSettings().photoUploadsEnabled ?? true;
}

/** Whether AI jobs may be started or run (#324), independent of whether a provider is configured. */
export function aiAllowed(): boolean {
  return getServerSettings().aiEnabled ?? true;
}

export function publicInstanceEnabled(): boolean {
  return getServerSettings().publicInstance?.enabled ?? false;
}

/** Whether registration requires a proof of work (#324 S13). Off unless switched on in the panel. */
export function registrationPowEnabled(): boolean {
  return getServerSettings().registrationPow ?? false;
}

const SERVER_SETTINGS_FILE = path.join(DATA_DIR, 'server_settings.json');

export function getServerSettings(): ServerSettings {
  try {
    if (!fs.existsSync(SERVER_SETTINGS_FILE)) return {};
    return JSON.parse(fs.readFileSync(SERVER_SETTINGS_FILE, 'utf-8')) as ServerSettings;
  } catch {
    return {};
  }
}

export function setServerSettings(settings: ServerSettings): void {
  const tmp = `${SERVER_SETTINGS_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(settings), { mode: 0o600 });
  fs.renameSync(tmp, SERVER_SETTINGS_FILE);
}

// ── Branding (#324 S6) ─────────────────────────────────────────────────────────
//
// Its own file rather than a field in server_settings.json: that one carries the SMTP
// password, while branding is served publicly. Keeping them apart means the public
// endpoint never reads a file that holds a secret.

const BRANDING_FILE = path.join(DATA_DIR, 'branding.json');
export const BRANDING_DIR = path.join(DATA_DIR, 'branding');

export function getBranding(): BrandingSettings {
  try {
    if (!fs.existsSync(BRANDING_FILE)) return { ...DEFAULT_BRANDING_SETTINGS };
    const raw = JSON.parse(fs.readFileSync(BRANDING_FILE, 'utf-8')) as Partial<BrandingSettings>;
    return {
      preset: BRANDING_PRESETS.includes(raw.preset as BrandingPreset) ? raw.preset as BrandingPreset : 'nagellacke',
      custom: raw.custom && typeof raw.custom === 'object' ? raw.custom : undefined,
    };
  } catch {
    return { ...DEFAULT_BRANDING_SETTINGS };
  }
}

export function setBranding(settings: BrandingSettings): void {
  const tmp = `${BRANDING_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(settings), { mode: 0o600 });
  fs.renameSync(tmp, BRANDING_FILE);
}

// ── Legal pages (#324 S11) ────────────────────────────────────────────────────
//
// Impressum and Datenschutz, maintained in the admin panel, never compiled in: install.sh
// and the container image run the same code, and each instance needs its own text.
// Plain text only. Like branding, kept out of server_settings.json because it is served
// publicly while that file holds the SMTP password.

export type LegalPageKey = 'impressum' | 'datenschutz';
export const LEGAL_PAGE_KEYS: readonly LegalPageKey[] = ['impressum', 'datenschutz'];
export interface LegalPage { title: string; body: string; updatedAt: number }
export type LegalPages = Partial<Record<LegalPageKey, LegalPage>>;

const LEGAL_FILE = path.join(DATA_DIR, 'legal.json');

export function getLegalPages(): LegalPages {
  try {
    if (!fs.existsSync(LEGAL_FILE)) return {};
    const raw = JSON.parse(fs.readFileSync(LEGAL_FILE, 'utf-8')) as Record<string, unknown>;
    const pages: LegalPages = {};
    for (const key of LEGAL_PAGE_KEYS) {
      const p = raw[key] as Partial<LegalPage> | undefined;
      if (p && typeof p.title === 'string' && typeof p.body === 'string' && typeof p.updatedAt === 'number') {
        pages[key] = { title: p.title, body: p.body, updatedAt: p.updatedAt };
      }
    }
    return pages;
  } catch {
    return {};
  }
}

export function setLegalPages(pages: LegalPages): void {
  const tmp = `${LEGAL_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(pages), { mode: 0o600 });
  fs.renameSync(tmp, LEGAL_FILE);
}

// ── Report schedule config ────────────────────────────────────────────────────
//
// One schedule per user since #353. Before that, schedule.json held a single
// record shared by every account, so any logged-in user could read another
// account's report email via GET /api/reports/schedule and take the schedule
// over with a POST.

export interface ScheduleConfig {
  enabled: boolean;
  frequency: 'weekly' | 'monthly';
  toEmail: string;
  lastSentAt?: number;
  /**
   * Whose collection the scheduled report renders. Since #353 this always
   * equals the key the config is stored under, and the scheduler goes by the
   * key; the field stays because the API has always returned it.
   */
  username?: string;
  /*
   * Double opt-in for the recipient (#449). Reports go out only to an address the
   * account has proven or its owner has confirmed (see reportRecipient.ts), so these
   * are what the confirmation needs to remember. Absent on schedules written before
   * #449: they read as "not confirmed" until migrateScheduleRecipients() or the
   * confirmation link says otherwise.
   */
  /** The address (lowercased) whose owner clicked the confirmation link. */
  confirmedEmail?: string;
  confirmedAt?: number;
  /** Bumped on every recipient change and every confirmation mail; the token carries it. */
  confirmSeq?: number;
  /** When the last confirmation mail was issued. */
  confirmSentAt?: number;
  /** Timestamps feeding the 24 h rate limits (reportRecipient.ts); old entries are pruned on write. */
  recipientChangesAt?: number[];
  confirmMailsAt?: number[];
  /*
   * Unsubscribe (#457, reportUnsubscribe.ts). A recipient who used the link in a report mail
   * is paused and remembered here (lowercased, newest last, bounded), so the owner cannot ask
   * the same address again or confirm it with a stale link. Never holds the account's own
   * verified address.
   */
  unsubscribedEmails?: string[];
  /** The latest unsubscribe that hit the current recipient; Settings shows it as a notice to the owner. */
  lastUnsubscribe?: { email: string; at: number };
  /**
   * When the retention job removed a recipient that was never confirmed (#470, retention.ts
   * purgeUnconfirmedRecipients); Settings tells the owner why the field is empty. Cleared as
   * soon as a recipient is saved again.
   */
  recipientExpiredAt?: number;
}

/**
 * On-disk shape since #353. Wrapped and versioned rather than a bare
 * username-keyed object, because usernames are free-form (usernameError() in
 * index.ts only rejects control characters and length): a bare map could not
 * be told apart from the legacy single record for an account named `enabled`,
 * and a key like `__proto__` must not be looked up through a plain object.
 * In memory the schedules are therefore always a Map.
 */
interface ScheduleFile {
  v: 2;
  schedules: Record<string, ScheduleConfig>;
}

const SCHEDULE_FILE = path.join(DATA_DIR, 'schedule.json');

function isScheduleFile(raw: unknown): raw is ScheduleFile {
  return !!raw && typeof raw === 'object' && (raw as { v?: unknown }).v === 2
    && !!(raw as { schedules?: unknown }).schedules
    && typeof (raw as { schedules?: unknown }).schedules === 'object';
}

function readScheduleStore(): Map<string, ScheduleConfig> {
  try {
    if (!fs.existsSync(SCHEDULE_FILE)) return new Map();
    const raw: unknown = JSON.parse(fs.readFileSync(SCHEDULE_FILE, 'utf-8'));
    // A pre-#353 file is converted by migrateScheduleToPerUser() at startup;
    // anything else unreadable counts as "no schedules" rather than being
    // attributed to whoever happens to ask.
    if (!isScheduleFile(raw)) return new Map();
    return new Map(Object.entries(raw.schedules));
  } catch {
    return new Map();
  }
}

function writeScheduleStore(store: Map<string, ScheduleConfig>): void {
  // Object.fromEntries defines own properties, so even `__proto__` survives as
  // an ordinary key.
  const file: ScheduleFile = { v: 2, schedules: Object.fromEntries(store) };
  const tmp = `${SCHEDULE_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(file), { mode: 0o600 });
  fs.renameSync(tmp, SCHEDULE_FILE);
}

export function getScheduleConfig(username: string): ScheduleConfig | null {
  return readScheduleStore().get(canonicalUsername(username)) ?? null;
}

export function setScheduleConfig(username: string, config: ScheduleConfig): void {
  const store = readScheduleStore();
  const key = canonicalUsername(username);
  store.set(key, { ...config, username: key });
  writeScheduleStore(store);
}

/**
 * Records a sent report on a fresh read, touching nothing but lastSentAt: the
 * scheduler awaits the SMTP send in between, and writing back the copy it read
 * before that would undo a change the user saved in the meantime.
 */
export function markScheduleSent(username: string, at: number): void {
  const store = readScheduleStore();
  const key = canonicalUsername(username);
  const current = store.get(key);
  if (!current) return;
  store.set(key, { ...current, lastSentAt: at });
  writeScheduleStore(store);
}

/** Drops a user's schedule; DELETE /api/admin/users/:username calls this. */
export function deleteScheduleConfig(username: string): void {
  const store = readScheduleStore();
  if (!store.delete(canonicalUsername(username))) return;
  writeScheduleStore(store);
}

/**
 * The schedules for a job that rewrites them (#470): null when schedule.json exists but
 * cannot be parsed or is not the v2 shape. readScheduleStore() reads such a file as "no
 * schedules", which is right for a lookup but would wipe every schedule if a job wrote its
 * result back.
 */
export function readScheduleStoreStrict(): Map<string, ScheduleConfig> | null {
  try {
    if (!fs.existsSync(SCHEDULE_FILE)) return new Map();
    const raw: unknown = JSON.parse(fs.readFileSync(SCHEDULE_FILE, 'utf-8'));
    return isScheduleFile(raw) ? new Map(Object.entries(raw.schedules)) : null;
  } catch {
    return null;
  }
}

/** Writes a store read with readScheduleStoreStrict() back (temp file + rename). */
export function writeScheduleStoreStrict(store: Map<string, ScheduleConfig>): void {
  writeScheduleStore(store);
}

/** Every user's schedule, keyed by username; the hourly report job iterates this. */
export function getAllScheduleConfigs(): Map<string, ScheduleConfig> {
  return readScheduleStore();
}

/**
 * Startup migration for #449 (double opt-in). Existing schedules were never
 * confirmed by anyone, so the safe default is that they stop sending until they are:
 * the only schedules kept running are those whose recipient is the account's own
 * verified address (the owner has already proven that mailbox), and for those the
 * confirmation is recorded (`confirmedEmail`) so it stays put should the account
 * address change later. Every other recipient stays pending and the owner has to
 * confirm it in Settings; the server does NOT mail them on its own at startup, since
 * that would itself be an unsolicited mail to whoever the old setting named.
 *
 * Idempotent: a schedule already confirmed for its current recipient is left alone,
 * and running it again changes nothing. Returns the counts for the log and the tests.
 */
export function migrateScheduleRecipients(): { confirmed: number; pending: number } {
  const store = readScheduleStore();
  let confirmed = 0;
  let pending = 0;
  let changed = false;
  for (const [key, cfg] of store) {
    const to = (cfg.toEmail ?? '').trim().toLowerCase();
    if (!to) continue;
    if (cfg.confirmedEmail === to) continue;
    const user = getUser(key);
    if (user?.email_verified && user.email && user.email.trim().toLowerCase() === to) {
      store.set(key, { ...cfg, confirmedEmail: to, confirmedAt: Date.now() });
      confirmed += 1;
      changed = true;
    } else if (cfg.enabled) {
      pending += 1;
    }
  }
  if (changed) writeScheduleStore(store);
  if (confirmed || pending) {
    console.log(`[migration] Report recipients (#449): ${confirmed} confirmed as the account's own verified address, `
      + `${pending} enabled schedule(s) paused until the recipient is confirmed in Settings.`);
  }
  return { confirmed, pending };
}

/**
 * One-time migration of the pre-#353 single schedule.json into the per-user
 * store. Runs at startup, before any request is served, next to the other
 * migrate*() functions. The old record goes to the account that last saved it
 * (its `username`, recorded since #87), else to the first-registered user,
 * which is who the scheduler already fell back to for such a record.
 */
export function migrateScheduleToPerUser(): void {
  if (!fs.existsSync(SCHEDULE_FILE)) return;
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(SCHEDULE_FILE, 'utf-8'));
  } catch (e) {
    console.error('[migration] schedule.json is not valid JSON — leaving it in place:', e);
    return;
  }
  if (isScheduleFile(raw)) return;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const old = raw as Partial<ScheduleConfig>;
  const owner = old.username ?? getFirstUsername();
  if (!owner) {
    console.warn('[migration] schedule.json exists but no user is registered — leaving it in place.');
    return;
  }
  const store = new Map<string, ScheduleConfig>();
  // A schedule whose owner no longer exists is dropped rather than migrated:
  // the report would render an empty collection to a stale address.
  if (getUser(owner)) {
    store.set(canonicalUsername(owner), {
      enabled: !!old.enabled,
      frequency: old.frequency === 'monthly' ? 'monthly' : 'weekly',
      toEmail: typeof old.toEmail === 'string' ? old.toEmail : '',
      lastSentAt: typeof old.lastSentAt === 'number' ? old.lastSentAt : undefined,
      username: canonicalUsername(owner),
    });
  }
  writeScheduleStore(store);
  console.log(store.size
    ? `[migration] Report schedule assigned to "${owner}" (#353). Every other account starts without one.`
    : `[migration] Report schedule belonged to "${owner}", who no longer exists — dropped (#353).`);
}

// ── AI config (KI-Assistenz) ──────────────────────────────────────────────────

export type AiProvider = 'openrouter' | 'gemini';

export interface AiConfig {
  provider: AiProvider;
  openrouter: { apiKey: string; model: string; freeOnly: boolean };
  gemini: { apiKey: string; model: string };
  /** Server-side web search offered to the model as a tool (see websearch.ts). */
  webSearch: WebSearchConfig;
}

const AI_CONFIG_FILE = path.join(DATA_DIR, 'ai_config.json');

const DEFAULT_AI_CONFIG: AiConfig = {
  provider: 'openrouter',
  openrouter: { apiKey: '', model: 'openrouter/auto', freeOnly: false },
  gemini: { apiKey: '', model: 'gemini-flash-latest' },
  webSearch: DEFAULT_WEB_SEARCH,
};

export function getAiConfig(): AiConfig {
  try {
    if (!fs.existsSync(AI_CONFIG_FILE)) return DEFAULT_AI_CONFIG;
    const raw = JSON.parse(fs.readFileSync(AI_CONFIG_FILE, 'utf-8')) as Partial<AiConfig>;
    return {
      provider: raw.provider === 'gemini' ? 'gemini' : 'openrouter',
      openrouter: { ...DEFAULT_AI_CONFIG.openrouter, ...raw.openrouter },
      gemini: { ...DEFAULT_AI_CONFIG.gemini, ...raw.gemini },
      webSearch: { ...DEFAULT_WEB_SEARCH, ...raw.webSearch },
    };
  } catch {
    return DEFAULT_AI_CONFIG;
  }
}

export function setAiConfig(config: AiConfig): void {
  const tmp = `${AI_CONFIG_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(config), { mode: 0o600 });
  fs.renameSync(tmp, AI_CONFIG_FILE);
}

// ── AI background jobs (Auto-Fill / Smart-Cart) ───────────────────────────────

export type AiJobType = 'autofill' | 'smart-cart';
export type AiJobStatus = 'pending' | 'running' | 'done' | 'error';

export interface AiJobTraceStep {
  round: number;
  toolCalls: { name: string; query: string }[];
}

export interface AiJob {
  id: string;
  type: AiJobType;
  status: AiJobStatus;
  /**
   * Whose collection this job reads and writes. Collections are per-user since
   * #87, and jobs run detached from the request that created them, so the owner
   * has to be captured up front — there is no ambient "current user" later.
   */
  username: string;
  input: {
    // Auto-Fill only needs name/brand/num to research — no dependency on the
    // polish already existing server-side, so the client doesn't need to sync
    // before kicking off the job.
    polish?: { name: string; brand: string; num: string };
    prompt?: string;
  };
  result?: unknown;
  trace?: AiJobTraceStep[];
  error?: string;
  createdAt: number;
  updatedAt: number;
}

const AI_JOBS_FILE = path.join(DATA_DIR, 'ai_jobs.json');
const MAX_STORED_AI_JOBS = 200;

function readAiJobs(): AiJob[] {
  try {
    if (!fs.existsSync(AI_JOBS_FILE)) return [];
    return JSON.parse(fs.readFileSync(AI_JOBS_FILE, 'utf-8')) as AiJob[];
  } catch {
    return [];
  }
}

function writeAiJobs(jobs: AiJob[]): void {
  const tmp = `${AI_JOBS_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(jobs), { mode: 0o600 });
  fs.renameSync(tmp, AI_JOBS_FILE);
}

export function getAiJob(id: string): AiJob | undefined {
  return readAiJobs().find((j) => j.id === id);
}

export function getNextPendingAiJob(): AiJob | undefined {
  return readAiJobs().find((j) => j.status === 'pending');
}

export function addAiJob(job: AiJob): void {
  const jobs = readAiJobs();
  jobs.push(job);
  // Keep the job log bounded — it's a processing queue/history, not primary data.
  writeAiJobs(jobs.slice(-MAX_STORED_AI_JOBS));
}

/**
 * Ends jobs a previous process left on 'running' and returns how many there were.
 * Only for the start of the server: jobs run inside the process, so at that moment
 * none can really be running, and nothing else ever picks such a job up again.
 *
 * They are not queued again on purpose: a Smart-Cart job may have added its
 * suggestions just before the process ended, and a second run would add them twice.
 */
export function failInterruptedAiJobs(): number {
  const jobs = readAiJobs();
  const interrupted = jobs.filter((j) => j.status === 'running');
  for (const job of interrupted) {
    job.status = 'error';
    job.error = 'Der Server wurde während der Anfrage neu gestartet. Bitte erneut versuchen.';
    job.updatedAt = Date.now();
  }
  if (interrupted.length > 0) writeAiJobs(jobs);
  return interrupted.length;
}

/** Drops every job of one account; they carry its inputs and results (#324 S21). */
export function deleteAiJobsOf(username: string): void {
  const jobs = readAiJobs();
  const kept = jobs.filter((j) => !sameUsername(j.username, username));
  if (kept.length !== jobs.length) writeAiJobs(kept);
}

export function updateAiJob(id: string, changes: Partial<Omit<AiJob, 'id'>>): void {
  const jobs = readAiJobs();
  const idx = jobs.findIndex((j) => j.id === id);
  if (idx >= 0) {
    jobs[idx] = { ...jobs[idx], ...changes, updatedAt: Date.now() };
    writeAiJobs(jobs);
  }
}
