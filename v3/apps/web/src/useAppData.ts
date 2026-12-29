import { useState, useCallback, useEffect, useRef } from 'react';
import type { AppData, Polish, Manicure, Sticker, Category } from '@nagellacke/core';
import { generateId, now, mergeData, normalizeFinish, purgeExpiredTombstones } from '@nagellacke/core';
import type { SyncConfig } from '@nagellacke/sync';
import { createAdapter } from '@nagellacke/sync';

async function deletePhotoFromServer(filename: string): Promise<void> {
  const config = loadSyncConfig();
  if (!config) return;
  try {
    const adapter = createAdapter(config, persistRefreshedTokens);
    await adapter.deletePhoto(filename);
  } catch (e) {
    // Best-effort: the local deletion stands either way. Logged rather than
    // swallowed, because a silent failure here is how #344 went unnoticed.
    console.warn(`[photos] Could not delete ${filename} on the sync target:`, e);
  }
}

export const STORAGE_KEY = 'nagellacke_v3_data';
const SYNC_CONFIG_KEY = 'nagellacke_v3_sync';

const FINISH_MIGRATION_BACKUP_KEY = 'nagellacke_v3_backup_pre_finish_migration';
const FINISH_MIGRATION_SEEN_KEY = 'nagellacke_v3_finish_migration_seen';

function hasLegacyFinish(data: AppData): boolean {
  return Array.isArray(data.polishes) && data.polishes.some((p) => !Array.isArray((p as { finish: unknown }).finish));
}

function migrateFinish(data: AppData): AppData {
  return { ...data, polishes: data.polishes.map((p) => ({ ...p, finish: normalizeFinish(p.finish) })) };
}

// Pure merge step behind `importMerge()`, split out so it's testable without
// mounting the hook. Runs the incoming payload through `migrateFinish` before
// merging, since callers (e.g. SettingsPage's backup/ZIP import) only
// validate that `polishes` is an array, not the shape of each polish's
// `finish` — a backup exported before the finish migration can still contain
// bare-string `finish` values.
export function mergeImport(prev: AppData, imported: AppData): AppData {
  return purgeExpiredTombstones(mergeData(prev, migrateFinish(imported)));
}

const EMPTY_DATA: AppData = { polishes: [], customCats: [], manicures: [], stickers: [] };

/**
 * Drops deletion markers older than the retention (#464) from what was just read, and
 * writes the smaller copy back so they are gone from localStorage too, not just from
 * memory. A failed write only means the next load does it again.
 */
function purgeLoaded(raw: string, parsed: AppData): AppData {
  const purged = purgeExpiredTombstones(parsed);
  if (purged !== parsed && raw === localStorage.getItem(STORAGE_KEY)) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(purged)); } catch { /* storage full or blocked */ }
  }
  return purged;
}

/**
 * `corrupted` is only ever true when `raw` existed but couldn't be turned
 * into usable data (bad JSON, or a `polishes` entry so malformed that
 * `hasLegacyFinish`/`migrateFinish` themselves throw, e.g. a non-object
 * array element — see #258). A missing key entirely (first-ever launch) is
 * not an error and returns `corrupted: false`, same as a clean parse.
 */
export function loadLocal(): { data: AppData; corrupted: boolean } {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return { data: EMPTY_DATA, corrupted: false };
  try {
    const parsed = purgeLoaded(raw, JSON.parse(raw) as AppData);
    if (hasLegacyFinish(parsed)) {
      // Keep the very first pre-migration snapshot untouched, forever, until
      // an explicit rollback consumes it — never overwritten by a later
      // load, so nothing from before this change can ever be lost even if
      // the migration itself turns out to be wrong.
      if (!localStorage.getItem(FINISH_MIGRATION_BACKUP_KEY)) {
        localStorage.setItem(FINISH_MIGRATION_BACKUP_KEY, raw);
        localStorage.removeItem(FINISH_MIGRATION_SEEN_KEY);
      }
      return { data: migrateFinish(parsed), corrupted: false };
    }
    return { data: parsed, corrupted: false };
  } catch (e) {
    // Previously swallowed silently, resetting the in-memory collection to
    // empty with no signal at all that anything went wrong (#258) — this is
    // the difference between "I have no polishes" and "something broke".
    console.error('loadLocal(): stored collection data is corrupted, resetting to empty', e);
    return { data: EMPTY_DATA, corrupted: true };
  }
}

function saveLocal(data: AppData): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

// ── Public instance: working without an account, then adopting that work (#324 S16) ──

const LOCAL_ONLY_ACK_KEY = 'nagellacke_v3_local_only_ack';
const ADOPTION_PENDING_KEY = 'nagellacke_v3_adoption_pending';

function readFlag(key: string): boolean {
  try { return localStorage.getItem(key) === '1'; } catch { return false; }
}

function writeFlag(key: string, value: boolean): void {
  try {
    if (value) localStorage.setItem(key, '1');
    else localStorage.removeItem(key);
  } catch { /* storage blocked: the choice simply isn't remembered */ }
}

/** Whether the visitor chose to keep working in this browser without an account. */
export function hasLocalOnlyAck(): boolean {
  return readFlag(LOCAL_ONLY_ACK_KEY);
}

export function setLocalOnlyAck(value: boolean): void {
  writeFlag(LOCAL_ONLY_ACK_KEY, value);
}

/** Records that are not deleted — what "N Einträge" in the adoption question counts. */
export function countLiveRecords(data: AppData): number {
  const live = (list: unknown) => (Array.isArray(list) ? list.filter((r) => !(r as { deletedAt?: number }).deletedAt).length : 0);
  return live(data.polishes) + live(data.stickers) + live(data.manicures);
}

export function hasFinishMigrationBackup(): boolean {
  return localStorage.getItem(FINISH_MIGRATION_BACKUP_KEY) !== null;
}

export function shouldShowFinishMigrationNotice(): boolean {
  return hasFinishMigrationBackup() && localStorage.getItem(FINISH_MIGRATION_SEEN_KEY) !== 'true';
}

export function dismissFinishMigrationNotice(): void {
  localStorage.setItem(FINISH_MIGRATION_SEEN_KEY, 'true');
}

const PHOTO_DEFAULT_KEY = 'nagellacke_v3_photo_default';

export function loadPhotoDefault(): boolean {
  return localStorage.getItem(PHOTO_DEFAULT_KEY) !== 'false';
}

export function savePhotoDefault(value: boolean): void {
  localStorage.setItem(PHOTO_DEFAULT_KEY, String(value));
}

const AI_ENABLED_KEY = 'nagellacke_v3_ai_enabled';

/**
 * Master switch for every AI/KI feature (#99). When off, all AI UI — the
 * Auto-Fill toggle, the Smart-Cart prompt, and the KI-Assistenz settings
 * section — is not rendered at all rather than disabled, so the app reads as
 * if the features had never been built.
 *
 * Defaults to on: the AI surfaces already hide themselves when no server sync
 * or provider is configured, so a default of off would hide the feature from
 * everyone who never finds this setting.
 */
export function loadAiEnabled(): boolean {
  return localStorage.getItem(AI_ENABLED_KEY) !== 'false';
}

export function saveAiEnabled(value: boolean): void {
  localStorage.setItem(AI_ENABLED_KEY, String(value));
}

/**
 * The sync JWTs live here, in module state, and never in localStorage (#299).
 *
 * They used to be persisted along with the rest of the sync config, which put a
 * 30-day refresh token somewhere any injected script could read at leisure — and
 * since a refresh token silently re-mints access tokens, the shorter access TTL
 * bounded nothing. This mirrors the deliberate handling in utils/photoToken.ts.
 *
 * Staying logged in across a reload is now the httpOnly refresh cookie's job (the
 * server sets it on login; see #299): on startup the app trades that cookie for a
 * fresh access token via restoreSession(). A script can trigger that call but
 * cannot read the cookie, and the cookie path deliberately returns no refresh
 * token in its body.
 */
let sessionTokens: { serverToken?: string; serverRefreshToken?: string } = {};

const sessionListeners = new Set<() => void>();

/**
 * Registers `fn` to run whenever an access token becomes available where there was
 * none: after a sign-in, and after a reload once restoreSession() has traded the
 * cookie. Anything the first page asks for with a credential needs this, because it
 * is on screen before that exchange is done.
 */
export function onServerSession(fn: () => void): void {
  sessionListeners.add(fn);
}

/** Everything except the credentials — this is the part that is safe to persist. */
type PersistedSyncConfig = Omit<SyncConfig, 'serverToken' | 'serverRefreshToken'>;

export function loadSyncConfig(): SyncConfig | null {
  try {
    const raw = localStorage.getItem(SYNC_CONFIG_KEY);
    if (!raw) return null;
    const stored = JSON.parse(raw) as SyncConfig;
    // Older installs have tokens sitting in localStorage from before #299. Take them
    // once so the user is not logged out by upgrading, then scrub them from disk on
    // the next save below.
    if (stored.serverToken && !sessionTokens.serverToken) {
      sessionTokens = { serverToken: stored.serverToken, serverRefreshToken: stored.serverRefreshToken };
      saveSyncConfig({ ...stored, ...sessionTokens });
    }
    return { ...stored, ...sessionTokens };
  } catch { /* empty */ }
  return null;
}

export function saveSyncConfig(config: SyncConfig | null): void {
  if (!config) {
    sessionTokens = {};
    localStorage.removeItem(SYNC_CONFIG_KEY);
    return;
  }
  const isNewSession = !sessionTokens.serverToken && !!config.serverToken;
  sessionTokens = { serverToken: config.serverToken, serverRefreshToken: config.serverRefreshToken };
  const persisted: PersistedSyncConfig & Partial<Pick<SyncConfig, 'serverToken' | 'serverRefreshToken'>> = { ...config };
  delete persisted.serverToken;
  delete persisted.serverRefreshToken;
  localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(persisted));
  if (isNewSession) for (const fn of sessionListeners) fn();
}

/**
 * Writes a renewed access/refresh pair into the in-memory session, so a silent
 * refresh is visible to every later caller (#109). Re-reads the config rather than
 * closing over one, since a refresh can land long after the adapter was built.
 *
 * refreshToken is optional because the cookie path deliberately does not return one
 * — there is nothing to store, and the cookie the browser just updated is what
 * carries the renewal.
 */
export function persistRefreshedTokens(token: string, refreshToken?: string): void {
  const current = loadSyncConfig();
  if (!current || current.provider !== 'server') return;
  saveSyncConfig({
    ...current,
    serverToken: token,
    serverRefreshToken: refreshToken ?? current.serverRefreshToken,
  });
}

/**
 * Trades the httpOnly refresh cookie for an access token on startup. Without this a
 * reload would land on a config that has a server URL but no credential, i.e. an
 * apparent logout — the price the issue's "keep it in memory" suggestion would have
 * charged on every reload and every new tab.
 *
 * Returns false when there is no usable cookie (never logged in, logged out
 * elsewhere, cookie expired), which the caller surfaces as "please log in again".
 */
export async function restoreSession(): Promise<boolean> {
  const cfg = loadSyncConfig();
  if (!cfg || cfg.provider !== 'server' || cfg.serverToken) return !!cfg?.serverToken;
  try {
    const res = await fetch(`${(cfg.serverUrl ?? '').replace(/\/$/, '')}/api/auth/refresh`, {
      method: 'POST',
      // The cookie is httpOnly and, cross-origin, SameSite=None — it only rides along
      // when the request explicitly asks for credentials.
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'X-Nagellacke-Refresh': '1' },
      body: JSON.stringify({}),
    });
    if (!res.ok) return false;
    const { token } = await res.json() as { token?: string };
    if (!token) return false;
    persistRefreshedTokens(token);
    return true;
  } catch {
    return false;
  }
}

/**
 * "Abmelden" for the server provider (#345). Drops the in-memory tokens and the
 * persisted config, then asks the server to clear the httpOnly refresh cookie —
 * the one credential script cannot delete, which would otherwise keep trading
 * itself for fresh access tokens (restoreSession, or any injected script) for
 * the rest of its 30 days. Best effort: an older server answers 404 and an
 * unreachable one nothing, and the local logout has happened either way.
 */
export async function endServerSession(): Promise<void> {
  const cfg = loadSyncConfig();
  saveSyncConfig(null);
  if (!cfg || cfg.provider !== 'server') return;
  try {
    await fetch(`${(cfg.serverUrl ?? '').replace(/\/$/, '')}/api/auth/logout`, {
      method: 'POST',
      credentials: 'include',
    });
  } catch { /* offline — nothing more to do */ }
}

/**
 * "Von allen Geräten abmelden" (#347): POST /api/auth/logout-all bumps the account's
 * token_version, which invalidates every access and refresh token and every signed
 * photo link issued so far, on every device, and clears this browser's refresh cookie.
 * Unlike endServerSession() this must reach the server to mean anything, so a failure
 * throws and leaves the local session in place for the caller to report.
 */
export async function logoutEverywhere(): Promise<void> {
  const cfg = loadSyncConfig();
  if (!cfg || cfg.provider !== 'server' || !cfg.serverToken) throw new Error('Nicht angemeldet');
  const res = await fetch(`${(cfg.serverUrl ?? '').replace(/\/$/, '')}/api/auth/logout-all`, {
    method: 'POST',
    credentials: 'include',
    headers: { Authorization: `Bearer ${cfg.serverToken}` },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({})) as { error?: string };
    throw new Error(data.error ?? `Fehler ${res.status}`);
  }
  saveSyncConfig(null);
}

export function useAppData() {
  // Lazy-initialized once and reused for both useState initializers below, so
  // loadLocal() (which has localStorage side effects — the migration-backup
  // write) only runs a single time per mount instead of once per initializer.
  const initialLoadRef = useRef<{ data: AppData; corrupted: boolean } | null>(null);
  if (initialLoadRef.current === null) initialLoadRef.current = loadLocal();

  const [data, setDataState] = useState<AppData>(initialLoadRef.current.data);
  const [localLoadError] = useState<boolean>(initialLoadRef.current.corrupted);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null);

  // Authoritative latest value, updated synchronously by every commit()
  // (setDataState only applies on the next render, so relying on the `data`
  // state variable here would race whenever sync() runs in the same tick as
  // the commit that triggered it - see commit() below). Every mutator calls
  // sync() right after commit() (#206), so sync() reads dataRef, not `data`.
  const dataRef = useRef(data);

  // Takes an updater rather than a plain value so long-running async callers
  // (e.g. an AI background job that resolves a minute later) always apply
  // their change on top of the latest state instead of clobbering whatever
  // else happened in the meantime with a stale snapshot. Computed against
  // dataRef.current (not via the setDataState updater) so dataRef is
  // guaranteed current before this function returns, even across multiple
  // commits in the same tick - setDataState's updater form only eagerly
  // re-runs when React's queue happens to be empty, which isn't guaranteed.
  const commit = useCallback((updater: (prev: AppData) => AppData) => {
    const next = updater(dataRef.current);
    dataRef.current = next;
    saveLocal(next);
    setDataState(next);
  }, []);

  // Sync - defined ahead of the mutators below so each of them can trigger a
  // push right after committing locally (#206). Uses `commit` directly for
  // its own merge-back rather than going through the mutators, so it doesn't
  // re-trigger itself. Coalesces overlapping calls: a sync already in flight
  // finishes with dataRef's *current* value, but a mutator committing while
  // that request is on the wire wouldn't otherwise get pushed until the next
  // unrelated sync - syncPendingRef ensures one more run happens right after.
  const syncingRef = useRef(false);
  const syncPendingRef = useRef(false);
  // While the adoption question is open, nothing may sync (#324 S16): the first sync
  // merges the local collection into the account, which is exactly the decision the
  // dialog is asking for — and every mutator syncs right after its commit. Persisted,
  // so a reload with the dialog open asks again instead of silently choosing "keep".
  const adoptionHoldRef = useRef(readFlag(ADOPTION_PENDING_KEY));
  const [pendingAdoption, setPendingAdoption] = useState<number | null>(
    () => (adoptionHoldRef.current ? countLiveRecords(dataRef.current) : null),
  );
  const sync = useCallback(async () => {
    if (adoptionHoldRef.current) return;
    const config = loadSyncConfig();
    if (!config) return;
    if (syncingRef.current) { syncPendingRef.current = true; return; }
    syncingRef.current = true;
    setSyncing(true);
    setSyncError(null);
    try {
      const adapter = createAdapter(config, persistRefreshedTokens);
      const result = await adapter.sync(dataRef.current);
      if (result.success) {
        // Merge against whatever's latest (not the snapshot sync started
        // with) so edits made while this sync was in flight aren't discarded.
        commit((prev) => purgeExpiredTombstones(mergeData(prev, result.merged)));
        setLastSyncAt(result.lastSyncAt);
      } else {
        setSyncError(result.error ?? 'Sync fehlgeschlagen');
      }
    } catch (err) {
      console.error('sync(): failed to merge server data into local collection', err);
      setSyncError(err instanceof Error ? err.message : 'Unbekannter Fehler');
    } finally {
      syncingRef.current = false;
      setSyncing(false);
      if (syncPendingRef.current) {
        syncPendingRef.current = false;
        void sync();
      }
    }
  }, [commit]);

  /**
   * Stores a fresh server session and starts syncing, the part every login path shares
   * (Settings → Sync, the intro gate). With `askAdoption` and a non-empty local
   * collection, it holds the first sync back and raises the adoption question instead;
   * resolveAdoption() answers it.
   */
  const signIn = useCallback((serverUrl: string, token: string, refreshToken: string | undefined, askAdoption: boolean) => {
    saveSyncConfig({ provider: 'server', serverUrl, serverToken: token, serverRefreshToken: refreshToken });
    // Signed in, so the "without an account" choice no longer applies — and after a
    // later logout the visitor should be asked again rather than dropped into it.
    setLocalOnlyAck(false);
    const count = countLiveRecords(dataRef.current);
    if (askAdoption && count > 0) {
      adoptionHoldRef.current = true;
      writeFlag(ADOPTION_PENDING_KEY, true);
      setPendingAdoption(count);
      return;
    }
    void sync();
  }, [sync]);

  /** keep: merge the local collection into the account (the old behaviour); otherwise drop it first. */
  const resolveAdoption = useCallback((keep: boolean) => {
    // Empty, not tombstoned: tombstones would sync into the account and mean nothing
    // there. "Verwerfen" is about this browser's copy only.
    if (!keep) commit(() => EMPTY_DATA);
    adoptionHoldRef.current = false;
    writeFlag(ADOPTION_PENDING_KEY, false);
    setPendingAdoption(null);
    void sync();
  }, [commit, sync]);

  /** Empties this browser's copy of the collection, e.g. after deleting the account (#324 S21). */
  const clearLocalCollection = useCallback(() => { commit(() => EMPTY_DATA); }, [commit]);

  // Polishes
  const addPolish = useCallback((p: Omit<Polish, 'id' | 'createdAt' | 'updatedAt'>): Polish => {
    const item: Polish = { ...p, id: generateId(), createdAt: now(), updatedAt: now() };
    commit((prev) => ({ ...prev, polishes: [...prev.polishes, item] }));
    void sync();
    return item;
  }, [commit, sync]);

  const updatePolish = useCallback((id: string, changes: Partial<Polish>) => {
    commit((prev) => ({
      ...prev,
      polishes: prev.polishes.map((p) => p.id === id ? { ...p, ...changes, updatedAt: now() } : p),
    }));
    void sync();
  }, [commit, sync]);

  const deletePolish = useCallback((id: string): (() => void) => {
    const p = data.polishes.find((p) => p.id === id);
    commit((prev) => ({
      ...prev,
      polishes: prev.polishes.map((p) => p.id === id ? { ...p, deletedAt: now(), updatedAt: now() } : p),
    }));
    void sync();
    return () => { if (p?.photo) void deletePhotoFromServer(p.photo); };
  }, [data, commit, sync]);

  const restorePolish = useCallback((id: string) => {
    commit((prev) => ({
      ...prev,
      polishes: prev.polishes.map((p) => p.id === id ? { ...p, deletedAt: undefined, updatedAt: now() } : p),
    }));
    void sync();
  }, [commit, sync]);

  // Stickers
  const addSticker = useCallback((s: Omit<Sticker, 'id' | 'createdAt' | 'updatedAt'>) => {
    const item: Sticker = { ...s, id: generateId(), createdAt: now(), updatedAt: now() };
    commit((prev) => ({ ...prev, stickers: [...prev.stickers, item] }));
    void sync();
  }, [commit, sync]);

  const updateSticker = useCallback((id: string, changes: Partial<Sticker>) => {
    commit((prev) => ({
      ...prev,
      stickers: prev.stickers.map((s) => s.id === id ? { ...s, ...changes, updatedAt: now() } : s),
    }));
    void sync();
  }, [commit, sync]);

  const deleteSticker = useCallback((id: string): (() => void) => {
    const s = data.stickers.find((s) => s.id === id);
    commit((prev) => ({
      ...prev,
      stickers: prev.stickers.map((s) => s.id === id ? { ...s, deletedAt: now(), updatedAt: now() } : s),
    }));
    void sync();
    return () => { if (s?.photo) void deletePhotoFromServer(s.photo); };
  }, [data, commit, sync]);

  const restoreSticker = useCallback((id: string) => {
    commit((prev) => ({
      ...prev,
      stickers: prev.stickers.map((s) => s.id === id ? { ...s, deletedAt: undefined, updatedAt: now() } : s),
    }));
    void sync();
  }, [commit, sync]);

  // Manicures
  const addManicure = useCallback((m: Omit<Manicure, 'id' | 'createdAt' | 'updatedAt'>) => {
    const item: Manicure = { ...m, id: generateId(), createdAt: now(), updatedAt: now() };
    commit((prev) => ({ ...prev, manicures: [...prev.manicures, item] }));
    void sync();
  }, [commit, sync]);

  const updateManicure = useCallback((id: string, changes: Partial<Manicure>) => {
    commit((prev) => ({
      ...prev,
      manicures: prev.manicures.map((m) => m.id === id ? { ...m, ...changes, updatedAt: now() } : m),
    }));
    void sync();
  }, [commit, sync]);

  const deleteManicure = useCallback((id: string): (() => void) => {
    const m = data.manicures.find((m) => m.id === id);
    commit((prev) => ({
      ...prev,
      manicures: prev.manicures.map((m) => m.id === id ? { ...m, deletedAt: now(), updatedAt: now() } : m),
    }));
    void sync();
    return () => {
      if (m?.photo) void deletePhotoFromServer(m.photo);
      if (m?.photos) void Promise.all(Object.values(m.photos).filter((f): f is string => !!f).map(deletePhotoFromServer));
    };
  }, [data, commit, sync]);

  const restoreManicure = useCallback((id: string) => {
    commit((prev) => ({
      ...prev,
      manicures: prev.manicures.map((m) => m.id === id ? { ...m, deletedAt: undefined, updatedAt: now() } : m),
    }));
    void sync();
  }, [commit, sync]);

  // Categories
  const addCategory = useCallback((label: string) => {
    const item: Category = { id: generateId(), label, updatedAt: now() };
    commit((prev) => ({ ...prev, customCats: [...prev.customCats, item] }));
    void sync();
  }, [commit, sync]);

  const deleteCategory = useCallback((id: string) => {
    commit((prev) => ({
      ...prev,
      customCats: prev.customCats.map((c) => c.id === id ? { ...c, deletedAt: now(), updatedAt: now() } : c),
    }));
    void sync();
  }, [commit, sync]);

  // Direct import (merge imported JSON into local data). Goes through
  // `mergeImport` rather than a bare `mergeData` since the imported payload
  // (e.g. SettingsPage's backup/ZIP import) can still carry pre-migration
  // bare-string `finish` values - see `mergeImport` above.
  const importMerge = useCallback((merged: AppData) => {
    commit((prev) => mergeImport(prev, merged));
    void sync();
  }, [commit, sync]);

  // Restores the pre-migration snapshot and pushes it to the server directly,
  // rather than going through the shared `sync()` — that one coalesces
  // overlapping calls via syncingRef/syncPendingRef, so if a sync happens to
  // already be in flight, calling it here could just mark a pending run and
  // return immediately instead of actually awaiting *this* push, which the
  // caller (FinishMigrationNotice) needs to know completed before it drops
  // its "rolling back..." spinner.
  //
  // The restored snapshot is run back through `migrateFinish` before it ever
  // reaches live state: every other component in the app (NailBottle,
  // CollectionPage, StatsPage, ...) now assumes `finish` is an array, so
  // putting the raw pre-migration (bare-string) shape into `commit` would
  // crash on the very next render. This still restores the actual pre-
  // migration field values byte-for-byte — only `finish`'s shape is
  // normalized to match what the current code expects, which is exactly the
  // form the automatic migration would have produced from that same data.
  const rollbackFinishMigration = useCallback(async () => {
    const backup = localStorage.getItem(FINISH_MIGRATION_BACKUP_KEY);
    if (!backup) return;
    let restored: AppData;
    try {
      restored = migrateFinish(JSON.parse(backup) as AppData);
    } catch (e) {
      // Previously returned silently, leaving the user staring at a "rolling
      // back..." spinner (or nothing at all) with no indication the restore
      // never happened (#258) — the backup snapshot itself is corrupted.
      console.error('rollbackFinishMigration(): pre-migration backup is corrupted, restore aborted', e);
      setSyncError('Wiederherstellung fehlgeschlagen — Sicherung beschädigt');
      return;
    }
    localStorage.removeItem(FINISH_MIGRATION_BACKUP_KEY);
    commit(() => restored);
    const config = loadSyncConfig();
    if (!config) return;
    setSyncing(true);
    setSyncError(null);
    try {
      const adapter = createAdapter(config, persistRefreshedTokens);
      const result = await adapter.sync(restored);
      if (result.success) {
        commit((prev) => purgeExpiredTombstones(mergeData(prev, result.merged)));
        setLastSyncAt(result.lastSyncAt);
      } else {
        setSyncError(result.error ?? 'Sync fehlgeschlagen');
      }
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Unbekannter Fehler');
    } finally {
      setSyncing(false);
    }
  }, [commit]);

  // Auto-sync on load. restoreSession() has to win the race: since #299 the access
  // token is gone after a reload and only the httpOnly cookie can produce a new one,
  // so syncing first would build an adapter with no credential and report a spurious
  // "Sitzung abgelaufen" on every refresh of the page.
  // sessionRestored flips once that exchange has succeeded. App.tsx probes the role on
  // mount, which is before the cookie has been traded for a token; without a second
  // probe an admin's Admin tab vanished on every reload even though the session itself
  // survived it.
  const [sessionRestored, setSessionRestored] = useState(false);
  useEffect(() => {
    void (async () => {
      if (await restoreSession()) setSessionRestored(true);
      await sync();
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    data,
    localLoadError,
    sessionRestored,
    pendingAdoption,
    signIn,
    resolveAdoption,
    clearLocalCollection,
    syncing,
    syncError,
    lastSyncAt,
    sync,
    rollbackFinishMigration,
    importMerge,
    addPolish, updatePolish, deletePolish, restorePolish,
    addSticker, updateSticker, deleteSticker, restoreSticker,
    addManicure, updateManicure, deleteManicure, restoreManicure,
    addCategory, deleteCategory,
  };
}
