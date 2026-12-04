import { afterEach, beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { plainPng } from './testImages';
import type { FastifyInstance } from 'fastify';

// Same reason as index.test.ts: DATA_DIR and everything derived from it resolves
// at module scope, so the env has to be set before the module is imported.
const JWT_SECRET = 'test-jwt-secret-do-not-use-in-prod';
let buildApp: typeof import('./index').buildApp;
let signPhotoToken: typeof import('./photoToken').signPhotoToken;
let verifyPhotoToken: typeof import('./photoToken').verifyPhotoToken;

beforeAll(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nagellacke-photos-test-'));
  process.env.DATA_DIR = tmpDir;
  process.env.JWT_SECRET = JWT_SECRET;
  process.env.ALLOWED_ORIGIN = 'http://localhost';
  process.env.ALLOW_REGISTRATION = 'true';
  ({ buildApp } = await import('./index'));
  ({ signPhotoToken, verifyPhotoToken } = await import('./photoToken'));
});

let app: FastifyInstance;
beforeEach(async () => {
  app = await buildApp();
});

let userCounter = 0;
function freshUsername(): string {
  userCounter += 1;
  return `photo-test-user-${userCounter}`;
}

const PASSWORD = 'correct-horse-battery';

async function register(username: string): Promise<{ token: string; refreshToken: string }> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username, password: PASSWORD } });
  expect(res.statusCode).toBe(200);
  return res.json();
}

/** A minimal but magic-byte-valid PNG payload; the server only checks the header. */
const PNG_BYTES = plainPng();

async function uploadPhoto(token: string): Promise<string> {
  const res = await app.inject({
    method: 'POST', url: '/api/photos',
    headers: { authorization: `Bearer ${token}` },
    payload: { data: PNG_BYTES.toString('base64'), mimeType: 'image/png' },
  });
  expect(res.statusCode).toBe(200);
  return (res.json() as { filename: string }).filename;
}

async function mintSessionToken(token: string): Promise<string> {
  const res = await app.inject({
    method: 'GET', url: '/api/photos/token',
    headers: { authorization: `Bearer ${token}` },
  });
  expect(res.statusCode).toBe(200);
  const body = res.json() as { token: string; expiresAt: number };
  expect(body.expiresAt).toBeGreaterThan(Date.now());
  return body.token;
}

/**
 * #269: /photos/* used to be served with no authentication at all — the
 * unguessable UUID filename was the only protection and a leaked URL granted
 * permanent, unrevocable anonymous access.
 */
describe('GET /photos/* access control (#269)', () => {
  it('rejects a request with no credential at all', async () => {
    const { token } = await register(freshUsername());
    const filename = await uploadPhoto(token);

    const res = await app.inject({ method: 'GET', url: `/photos/${filename}` });
    expect(res.statusCode).toBe(401);
  });

  it('serves the photo for a bearer access token', async () => {
    const { token } = await register(freshUsername());
    const filename = await uploadPhoto(token);

    const res = await app.inject({
      method: 'GET', url: `/photos/${filename}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.subarray(0, 4)).toEqual(PNG_BYTES.subarray(0, 4));
  });

  it('rejects a refresh token used as a bearer credential', async () => {
    const { token, refreshToken } = await register(freshUsername());
    const filename = await uploadPhoto(token);

    const res = await app.inject({
      method: 'GET', url: `/photos/${filename}`,
      headers: { authorization: `Bearer ${refreshToken}` },
    });
    expect(res.statusCode).toBe(401);
  });

  it('serves the photo for a session token minted via /api/photos/token', async () => {
    const { token } = await register(freshUsername());
    const filename = await uploadPhoto(token);
    const photoToken = await mintSessionToken(token);

    const res = await app.inject({ method: 'GET', url: `/photos/${filename}?t=${encodeURIComponent(photoToken)}` });
    expect(res.statusCode).toBe(200);
  });

  it('rejects a token whose signature has been tampered with', async () => {
    const { token } = await register(freshUsername());
    const filename = await uploadPhoto(token);
    const photoToken = await mintSessionToken(token);

    // Flip the last character of the signature.
    const last = photoToken.slice(-1);
    const forged = photoToken.slice(0, -1) + (last === 'A' ? 'B' : 'A');

    const res = await app.inject({ method: 'GET', url: `/photos/${filename}?t=${encodeURIComponent(forged)}` });
    expect(res.statusCode).toBe(401);
  });

  it('rejects an expired token', async () => {
    const username = freshUsername();
    const { token } = await register(username);
    const filename = await uploadPhoto(token);

    const expired = signPhotoToken(
      { exp: Math.floor(Date.now() / 1000) - 1, u: username, tv: 0 },
      JWT_SECRET,
    );
    const res = await app.inject({ method: 'GET', url: `/photos/${filename}?t=${encodeURIComponent(expired)}` });
    expect(res.statusCode).toBe(401);
  });

  it('rejects a token minted for a user that no longer exists', async () => {
    const { token } = await register(freshUsername());
    const filename = await uploadPhoto(token);

    const ghost = signPhotoToken(
      { exp: Math.floor(Date.now() / 1000) + 600, u: 'never-registered', tv: 0 },
      JWT_SECRET,
    );
    const res = await app.inject({ method: 'GET', url: `/photos/${filename}?t=${encodeURIComponent(ghost)}` });
    expect(res.statusCode).toBe(401);
  });

  it('binds a file-scoped token (as embedded in report emails) to its one filename', async () => {
    const username = freshUsername();
    const { token } = await register(username);
    const mine = await uploadPhoto(token);
    const other = await uploadPhoto(token);

    const scoped = signPhotoToken(
      { exp: Math.floor(Date.now() / 1000) + 600, u: username, tv: 0, f: mine },
      JWT_SECRET,
    );

    const okRes = await app.inject({ method: 'GET', url: `/photos/${mine}?t=${encodeURIComponent(scoped)}` });
    expect(okRes.statusCode).toBe(200);

    const wrongRes = await app.inject({ method: 'GET', url: `/photos/${other}?t=${encodeURIComponent(scoped)}` });
    expect(wrongRes.statusCode).toBe(403);
  });

  it('mints a working token from X-Api-Key and rejects a forged k-token', async () => {
    const { token } = await register(freshUsername());
    const filename = await uploadPhoto(token);

    // The API key is generated at first boot and stored under DATA_DIR.
    const apiKey = fs.readFileSync(path.join(process.env.DATA_DIR as string, '.api_key'), 'utf-8').trim();

    const minted = await app.inject({
      method: 'GET', url: '/api/photos/token', headers: { 'x-api-key': apiKey },
    });
    expect(minted.statusCode).toBe(200);
    const { token: photoToken } = minted.json() as { token: string };

    const ok = await app.inject({ method: 'GET', url: `/photos/${filename}?t=${encodeURIComponent(photoToken)}` });
    expect(ok.statusCode).toBe(200);

    // The k flag selects a signing secret derived from the API key, so the same
    // token must not verify under the plain user secret - which is what makes a
    // key rotation revoke it.
    expect(verifyPhotoToken(photoToken, JWT_SECRET)).toBeNull();
    expect(verifyPhotoToken(photoToken, JWT_SECRET, { apiKey })).not.toBeNull();
    expect(verifyPhotoToken(photoToken, JWT_SECRET, { apiKey: 'a-rotated-key' })).toBeNull();
  });

  it('revokes outstanding photo tokens on logout-all — the revocation path #269 asked for', async () => {
    const { token } = await register(freshUsername());
    const filename = await uploadPhoto(token);
    const photoToken = await mintSessionToken(token);

    const before = await app.inject({ method: 'GET', url: `/photos/${filename}?t=${encodeURIComponent(photoToken)}` });
    expect(before.statusCode).toBe(200);

    const logout = await app.inject({
      method: 'POST', url: '/api/auth/logout-all',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(logout.statusCode).toBe(200);

    const after = await app.inject({ method: 'GET', url: `/photos/${filename}?t=${encodeURIComponent(photoToken)}` });
    expect(after.statusCode).toBe(401);
  });

  /**
   * #332: the route used to be registered above `register(rateLimitPlugin, ...)`,
   * where @fastify/rate-limit never saw its `config.rateLimit` — the plugin reads
   * that in an onRoute hook, which only fires for routes registered after it. The
   * declaration was there and did nothing, and nothing in the suite would have
   * noticed. This asserts the limiter actually engages, so re-introducing the
   * ordering mistake fails instead of silently removing the protection.
   */
  it('rate-limits GET /api/photos/token at its declared maximum (#332)', async () => {
    const { token } = await register(freshUsername());
    const MAX = 60;   // must match the route's config.rateLimit.max

    let limitedAt: number | null = null;
    for (let i = 1; i <= MAX + 5; i++) {
      const res = await app.inject({
        method: 'GET', url: '/api/photos/token',
        headers: { authorization: `Bearer ${token}` },
      });
      if (res.statusCode === 429) { limitedAt = i; break; }
      expect(res.statusCode).toBe(200);
    }

    expect(limitedAt).toBe(MAX + 1);
  });
});

/**
 * #514: photos sit behind requirePhotoAccess, so a shared cache must never store
 * them. The static handler's default (`public, max-age=0`) allowed exactly that.
 */
describe('GET /photos/* Cache-Control (#514)', () => {
  it('serves photos as private, no-cache for every credential type', async () => {
    const { token } = await register(freshUsername());
    const filename = await uploadPhoto(token);
    const t = await mintSessionToken(token);

    for (const res of [
      await app.inject({ method: 'GET', url: `/photos/${filename}`, headers: { authorization: `Bearer ${token}` } }),
      await app.inject({ method: 'GET', url: `/photos/${filename}?t=${encodeURIComponent(t)}` }),
      await app.inject({ method: 'HEAD', url: `/photos/${filename}?t=${encodeURIComponent(t)}` }),
    ]) {
      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toBe('private, no-cache');
      expect(res.headers['etag']).toBeTruthy();
    }
  });

  it('keeps the header on a 304 revalidation, which still has to pass the auth hook', async () => {
    const { token } = await register(freshUsername());
    const filename = await uploadPhoto(token);
    const headers = { authorization: `Bearer ${token}` };
    const first = await app.inject({ method: 'GET', url: `/photos/${filename}`, headers });
    const etag = first.headers['etag'] as string;
    expect(etag).toBeTruthy();

    const revalidated = await app.inject({ method: 'GET', url: `/photos/${filename}`, headers: { ...headers, 'if-none-match': etag } });
    expect(revalidated.statusCode).toBe(304);
    expect(revalidated.headers['cache-control']).toBe('private, no-cache');

    // Without a credential the same conditional request must not get a 304.
    const anonymous = await app.inject({ method: 'GET', url: `/photos/${filename}`, headers: { 'if-none-match': etag } });
    expect(anonymous.statusCode).toBe(401);
  });
});

/**
 * #515: the auth hook only accepts a flat `<name>.<ext>` on the raw path. It used
 * to decode with decodeURIComponent while @fastify/static decodes with decodeURI,
 * so the name that was authorised and the file that was served could differ.
 */
describe('GET /photos/* accepts only a flat <name>.<ext> (#515)', () => {
  const apiKey = () => fs.readFileSync(path.join(process.env.DATA_DIR as string, '.api_key'), 'utf-8').trim();

  async function uploaded(): Promise<{ token: string; filename: string; stem: string; ext: string }> {
    const { token } = await register(freshUsername());
    const filename = await uploadPhoto(token);
    const dot = filename.lastIndexOf('.');
    return { token, filename, stem: filename.slice(0, dot), ext: filename.slice(dot + 1) };
  }

  it('still serves the plain upload name', async () => {
    const { token, filename } = await uploaded();
    const res = await app.inject({ method: 'GET', url: `/photos/${filename}`, headers: { authorization: `Bearer ${token}` } });
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(PNG_BYTES)).toBe(true);
  });

  it('answers 404 for subdirectories and encoded slashes, even with a valid credential for the real file', async () => {
    const { token, filename } = await uploaded();
    const sess = await mintSessionToken(token);
    const variants = [
      `/photos/sub/${filename}`,
      `/photos//${filename}`,
      `/photos/sub%2F${filename}`,
      `/photos/sub%2f${filename}`,
      `/photos/%2F${filename}`,
      `/photos/..%2F${filename}`,
      `/photos/%2e%2e%2f${filename}`,
      `/photos/.%2F${filename}`,
      `/photos/..%5C${filename}`,
      `/photos/sub%5C${filename}`,
      `/photos/sub/../${filename}x`,
      `/photos/%252F${filename}`,
      `/photos/${filename}/`,
      `/photos/${filename}/extra.png`,
      `/photos/${filename}%2F`,
    ];
    for (const url of variants) {
      for (const headers of [{ authorization: `Bearer ${token}` }, { 'x-api-key': apiKey() }, {}]) {
        const res = await app.inject({ method: 'GET', url: url + (Object.keys(headers).length ? '' : `?t=${encodeURIComponent(sess)}`), headers });
        expect(res.statusCode, `${url} ${JSON.stringify(Object.keys(headers))}`).toBe(404);
        expect(JSON.parse(res.body), url).toEqual({ error: 'Not found' });
        expect(res.rawPayload.equals(PNG_BYTES), url).toBe(false);
      }
    }
  });

  it('answers 404 for a percent-encoded spelling of a real name (decodeURI vs decodeURIComponent)', async () => {
    const { token, filename, stem, ext } = await uploaded();
    const variants = [
      `/photos/${stem}%2E${ext}`,            // dot
      `/photos/${stem}.%70ng`,               // letter in the extension
      `/photos/%${stem.charCodeAt(0).toString(16).toUpperCase()}${stem.slice(1)}.${ext}`, // first char
      `/photos/${filename}%00`,
      `/photos/${filename}%20`,
    ];
    for (const url of variants) {
      for (const headers of [{ authorization: `Bearer ${token}` }, { 'x-api-key': apiKey() }]) {
        const res = await app.inject({ method: 'GET', url, headers });
        expect(res.statusCode, url).toBe(404);
        expect(res.rawPayload.equals(PNG_BYTES), url).toBe(false);
      }
    }
  });

  it('never serves a name with malformed percent-encoding (Fastify itself answers 400)', async () => {
    const { token, filename } = await uploaded();
    for (const url of [`/photos/${filename}%`, `/photos/%zz${filename}`]) {
      const res = await app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } });
      expect([400, 404], url).toContain(res.statusCode);
      expect(res.rawPayload.equals(PNG_BYTES), url).toBe(false);
    }
  });

  it('answers 404 for dotfiles, non-image extensions, a missing extension and temp files', async () => {
    const { token, filename, stem } = await uploaded();
    const variants = [
      '/photos/.api_key', '/photos/.hidden.png', '/photos/..png', '/photos/..',
      `/photos/${stem}`, `/photos/${stem}.`, `/photos/${stem}.txt`, `/photos/${stem}.PNG`, `/photos/${stem}.json`,
      `/photos/${filename}.tmp`, '/photos/photo_owners.json', '/photos/photo_metadata.json',
      `/photos/${filename};x`, `/photos/${filename}\\x`,
    ];
    for (const url of variants) {
      for (const headers of [{ authorization: `Bearer ${token}` }, { 'x-api-key': apiKey() }]) {
        const res = await app.inject({ method: 'GET', url, headers });
        expect(res.statusCode, url).toBe(404);
      }
    }
  });

  it('answers 404 before looking at credentials, but keeps 401/403 for a well-formed name', async () => {
    const { filename } = await uploaded();
    expect((await app.inject({ method: 'GET', url: '/photos/a%2Fb.png' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/photos/a%2Fb.png', headers: { 'x-api-key': 'wrong' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/photos/${filename}` })).statusCode).toBe(401);

    const { token: stranger } = await register(freshUsername());
    const res = await app.inject({ method: 'GET', url: `/photos/${filename}`, headers: { authorization: `Bearer ${stranger}` } });
    expect(res.statusCode).toBe(403);
  });

  it('does not let a per-file token for one photo pass through an encoded variant of another', async () => {
    const { token, filename } = await uploaded();
    const sess = await mintSessionToken(token);
    const res = await app.inject({ method: 'GET', url: `/photos/x%2F..%2F${filename}?t=${encodeURIComponent(sess)}` });
    expect(res.statusCode).toBe(404);
  });
});

/**
 * #343: DELETE /api/photos/:filename had no ownership check at all — any
 * authenticated user could delete any other user's photo just by knowing its
 * (randomly generated, but not otherwise validated) filename.
 */
describe('DELETE /api/photos/:filename ownership (#343)', () => {
  async function attachPhotoToPolish(token: string, filename: string): Promise<void> {
    const polish = {
      id: 'p1', name: 'Test', brand: 'Brand', num: '001', color: '#ffffff',
      finish: 'Classic', status: 'ok', photo: filename, createdAt: 1, updatedAt: 1,
    };
    const res = await app.inject({
      method: 'POST', url: '/api/sync/push',
      headers: { authorization: `Bearer ${token}` },
      payload: { data: { polishes: [polish], customCats: [], manicures: [], stickers: [] } },
    });
    expect(res.statusCode).toBe(200);
  }

  it('rejects deleting another user\'s photo', async () => {
    const { token: aliceToken } = await register(freshUsername());
    const filename = await uploadPhoto(aliceToken);
    await attachPhotoToPolish(aliceToken, filename);

    const { token: bobToken } = await register(freshUsername());
    const res = await app.inject({
      method: 'DELETE', url: `/api/photos/${filename}`,
      headers: { authorization: `Bearer ${bobToken}` },
    });
    expect(res.statusCode).toBe(403);
    expect(fs.existsSync(path.join(process.env.DATA_DIR as string, 'photos', filename))).toBe(true);
  });

  it('allows deleting a photo referenced by the caller\'s own data', async () => {
    const { token } = await register(freshUsername());
    const filename = await uploadPhoto(token);
    await attachPhotoToPolish(token, filename);

    const res = await app.inject({
      method: 'DELETE', url: `/api/photos/${filename}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    expect(fs.existsSync(path.join(process.env.DATA_DIR as string, 'photos', filename))).toBe(false);
  });

  it('lets the uploader delete a photo no record references yet, and nobody else (#352)', async () => {
    const { token } = await register(freshUsername());
    const filename = await uploadPhoto(token);
    // Never attached to any polish/sticker/manicure. Before #352 nobody but an
    // admin could remove such a file, because references were the only notion
    // of ownership; the recorded uploader now is one.
    const { token: bobToken } = await register(freshUsername());
    const bobRes = await app.inject({
      method: 'DELETE', url: `/api/photos/${filename}`,
      headers: { authorization: `Bearer ${bobToken}` },
    });
    expect(bobRes.statusCode).toBe(403);

    const res = await app.inject({
      method: 'DELETE', url: `/api/photos/${filename}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
  });

  it('rejects deleting another user\'s photo even after referencing it from one\'s own records (#352)', async () => {
    const { token: aliceToken } = await register(freshUsername());
    const filename = await uploadPhoto(aliceToken);
    const { token: bobToken } = await register(freshUsername());
    await attachPhotoToPolish(bobToken, filename);

    const res = await app.inject({
      method: 'DELETE', url: `/api/photos/${filename}`,
      headers: { authorization: `Bearer ${bobToken}` },
    });
    expect(res.statusCode).toBe(403);
  });

  it('lets an admin delete a photo they do not own', async () => {
    const adminUsername = freshUsername();
    const { token: adminToken } = await register(adminUsername);
    // freshUsername() is a running counter across the whole file, so this
    // isn't necessarily the first-ever registered user; promote explicitly
    // instead of relying on first-user auto-admin.
    const db = await import('./db');
    db.setUserRole(adminUsername, 'admin');

    const { token: userToken } = await register(freshUsername());
    const filename = await uploadPhoto(userToken);
    await attachPhotoToPolish(userToken, filename);

    const res = await app.inject({
      method: 'DELETE', url: `/api/photos/${filename}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(res.statusCode).toBe(200);
  });

  it('still lets X-Api-Key delete any photo, unchanged, since it is already a root-level credential', async () => {
    const { token } = await register(freshUsername());
    const filename = await uploadPhoto(token);
    await attachPhotoToPolish(token, filename);

    const apiKey = fs.readFileSync(path.join(process.env.DATA_DIR as string, '.api_key'), 'utf-8').trim();
    const res = await app.inject({
      method: 'DELETE', url: `/api/photos/${filename}`,
      headers: { 'x-api-key': apiKey },
    });
    expect(res.statusCode).toBe(200);
  });
});

/**
 * #352: every credential that names an account used to reach every photo -
 * a bearer JWT for any account, or a session token any account could mint.
 */
describe('GET /photos/* ownership (#352)', () => {
  async function pushPolish(token: string, filename: string, createdAt = 1): Promise<void> {
    const polish = {
      id: `p-${filename}`, name: 'Test', brand: 'Brand', num: '001', color: '#ffffff',
      finish: 'Classic', status: 'ok', photo: filename, createdAt, updatedAt: createdAt,
    };
    const res = await app.inject({
      method: 'POST', url: '/api/sync/push',
      headers: { authorization: `Bearer ${token}` },
      payload: { data: { polishes: [polish], customCats: [], manicures: [], stickers: [] } },
    });
    expect(res.statusCode).toBe(200);
  }

  async function get(filename: string, opts: { bearer?: string; t?: string; apiKey?: string }) {
    return app.inject({
      method: 'GET',
      url: `/photos/${filename}${opts.t ? `?t=${encodeURIComponent(opts.t)}` : ''}`,
      headers: {
        ...(opts.bearer ? { authorization: `Bearer ${opts.bearer}` } : {}),
        ...(opts.apiKey ? { 'x-api-key': opts.apiKey } : {}),
      },
    });
  }

  const apiKey = () => fs.readFileSync(path.join(process.env.DATA_DIR as string, '.api_key'), 'utf-8').trim();

  it('rejects another account\'s bearer token', async () => {
    const { token: aliceToken } = await register(freshUsername());
    const filename = await uploadPhoto(aliceToken);
    await pushPolish(aliceToken, filename);
    const { token: bobToken } = await register(freshUsername());

    expect((await get(filename, { bearer: bobToken })).statusCode).toBe(403);
    expect((await get(filename, { bearer: aliceToken })).statusCode).toBe(200);
  });

  it('rejects another account\'s session token', async () => {
    const { token: aliceToken } = await register(freshUsername());
    const filename = await uploadPhoto(aliceToken);
    const { token: bobToken } = await register(freshUsername());
    const bobPhotoToken = await mintSessionToken(bobToken);

    expect((await get(filename, { t: bobPhotoToken })).statusCode).toBe(403);
  });

  it('serves the uploader\'s own photo before any record references it', async () => {
    // The preview right after picking a photo, in both apps.
    const { token } = await register(freshUsername());
    const filename = await uploadPhoto(token);
    expect((await get(filename, { t: await mintSessionToken(token) })).statusCode).toBe(200);
    expect((await get(filename, { bearer: token })).statusCode).toBe(200);
  });

  it('does not let a planted reference claim another account\'s photo', async () => {
    const { token: aliceToken } = await register(freshUsername());
    const filename = await uploadPhoto(aliceToken);
    const { token: bobToken } = await register(freshUsername());
    await pushPolish(bobToken, filename);

    expect((await get(filename, { bearer: bobToken })).statusCode).toBe(403);
    expect((await get(filename, { t: await mintSessionToken(bobToken) })).statusCode).toBe(403);
  });

  it('does not sign another account\'s photo into a report', async () => {
    const { token: aliceToken } = await register(freshUsername());
    const alicePhoto = await uploadPhoto(aliceToken);
    const bobName = freshUsername();
    const { token: bobToken } = await register(bobName);
    const bobPhoto = await uploadPhoto(bobToken);
    await pushPolish(bobToken, alicePhoto, Date.now());
    await pushPolish(bobToken, bobPhoto, Date.now());

    const res = await app.inject({
      method: 'GET', url: '/api/reports/preview?period=week',
      headers: { authorization: `Bearer ${bobToken}` },
    });
    expect(res.statusCode).toBe(200);
    const html = res.body;
    expect(html).toContain(`/photos/${bobPhoto}?t=`);
    expect(html).toContain(`/photos/${alicePhoto}"`);
    expect(html).not.toContain(`/photos/${alicePhoto}?t=`);
    // And a per-file token forged for it is refused at the gate as well.
    const forged = signPhotoToken({ exp: Math.floor(Date.now() / 1000) + 600, u: bobName, tv: 0, f: alicePhoto }, JWT_SECRET);
    expect((await get(alicePhoto, { t: forged })).statusCode).toBe(403);
  });

  it('keeps the reference rule for a photo uploaded via X-Api-Key, which names no account', async () => {
    const upload = await app.inject({
      method: 'POST', url: '/api/photos',
      headers: { 'x-api-key': apiKey() },
      payload: { data: PNG_BYTES.toString('base64'), mimeType: 'image/png' },
    });
    expect(upload.statusCode).toBe(200);
    const { filename } = upload.json() as { filename: string };

    const { token: aliceToken } = await register(freshUsername());
    await pushPolish(aliceToken, filename);
    const { token: bobToken } = await register(freshUsername());

    expect((await get(filename, { bearer: aliceToken })).statusCode).toBe(200);
    expect((await get(filename, { bearer: bobToken })).statusCode).toBe(403);
    expect((await get(filename, { apiKey: apiKey() })).statusCode).toBe(200);
  });

  it('lets an admin read any photo', async () => {
    const adminName = freshUsername();
    const { token: adminToken } = await register(adminName);
    const db = await import('./db');
    db.setUserRole(adminName, 'admin');
    const { token } = await register(freshUsername());
    const filename = await uploadPhoto(token);

    expect((await get(filename, { bearer: adminToken })).statusCode).toBe(200);
    expect((await get(filename, { t: await mintSessionToken(adminToken) })).statusCode).toBe(200);
  });
});

/**
 * #435: an unknown path under /photos/ fell through to the SPA fallback and
 * answered 200 with index.html for admin and API-key requests - the same class
 * of bug as #67 for /api/*. /photos/* is a server namespace, so an unmatched
 * path there is a 404, while real SPA routes keep getting the shell.
 */
describe('unknown /photos/* paths are 404, not the SPA shell (#435)', () => {
  const SHELL = '<!doctype html><title>spa-shell-435</title>';
  const SECRET = 'sentinel-outside-photos-435';
  let webRoot: string;

  beforeAll(() => {
    // The fallback reads <cwd>/public/index.html. Point cwd at a scratch tree
    // so the test neither depends on nor creates v3/server/public.
    webRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nagellacke-photos-spa-'));
    fs.mkdirSync(path.join(webRoot, 'public', 'assets'), { recursive: true });
    fs.writeFileSync(path.join(webRoot, 'public', 'index.html'), SHELL);
    fs.writeFileSync(path.join(webRoot, 'public', 'assets', 'app.js'), 'console.log("asset-435");');
    fs.writeFileSync(path.join(webRoot, 'secret.txt'), SECRET);
    // Dotfiles that must never be served (@fastify/static 11 default, pinned in index.ts).
    fs.writeFileSync(path.join(webRoot, 'public', '.env'), 'DOTFILE_SECRET=sentinel-dotfile');
    fs.mkdirSync(path.join(webRoot, 'public', '.git'), { recursive: true });
    fs.writeFileSync(path.join(webRoot, 'public', '.git', 'config'), 'sentinel-dotfile');
    fs.mkdirSync(path.join(webRoot, 'public', '.well-known'), { recursive: true });
    fs.writeFileSync(path.join(webRoot, 'public', '.well-known', 'security.txt'), 'sentinel-dotfile');
  });

  // Declared after the file-level beforeEach, which already built `app`; the
  // static handler needs public/ at build time, so rebuild under the spy.
  beforeEach(async () => {
    vi.spyOn(process, 'cwd').mockReturnValue(webRoot);
    app = await buildApp();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const apiKey = () => fs.readFileSync(path.join(process.env.DATA_DIR as string, '.api_key'), 'utf-8').trim();

  async function adminSession(): Promise<string> {
    const name = freshUsername();
    const { token } = await register(name);
    const db = await import('./db');
    db.setUserRole(name, 'admin');
    return token;
  }

  function expectNotFoundJson(res: { statusCode: number; body: string; headers: Record<string, unknown> }): void {
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain('spa-shell-435');
    expect(String(res.headers['content-type'])).toContain('application/json');
    expect(JSON.parse(res.body)).toEqual({ error: 'Not found' });
  }

  it('answers 404 JSON for an unknown photo path to an admin bearer, X-Api-Key and a session token', async () => {
    const adminToken = await adminSession();
    const missing = '/photos/00000000-0000-4000-8000-000000000000.png';

    expectNotFoundJson(await app.inject({ method: 'GET', url: missing, headers: { authorization: `Bearer ${adminToken}` } }));
    expectNotFoundJson(await app.inject({ method: 'GET', url: missing, headers: { 'x-api-key': apiKey() } }));
    const t = await mintSessionToken(adminToken);
    expectNotFoundJson(await app.inject({ method: 'GET', url: `${missing}?t=${encodeURIComponent(t)}` }));
    expectNotFoundJson(await app.inject({ method: 'GET', url: '/photos/some/nested/path.png', headers: { 'x-api-key': apiKey() } }));
  });

  it('answers 404 (not the shell) for HEAD and for the bare /photos and /photos/ paths', async () => {
    const headers = { 'x-api-key': apiKey() };
    expect((await app.inject({ method: 'HEAD', url: '/photos/missing.png', headers })).statusCode).toBe(404);
    for (const url of ['/photos', '/photos/']) {
      const res = await app.inject({ method: 'GET', url, headers });
      expect(res.statusCode, url).toBe(404);
      expect(res.body, url).not.toContain('spa-shell-435');
    }
  });

  it('keeps the auth answers for an unknown photo path: 401 without credentials, 403 for a non-owner', async () => {
    const missing = '/photos/00000000-0000-4000-8000-000000000001.png';
    expect((await app.inject({ method: 'GET', url: missing })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: missing, headers: { 'x-api-key': 'wrong' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: `${missing}?t=garbage` })).statusCode).toBe(401);

    const { token } = await register(freshUsername());
    const res = await app.inject({ method: 'GET', url: missing, headers: { authorization: `Bearer ${token}` } });
    expect(res.statusCode).toBe(403);
    expect(res.body).not.toContain('spa-shell-435');
  });

  it('still serves a real photo with every auth type', async () => {
    const adminToken = await adminSession();
    const { token } = await register(freshUsername());
    const filename = await uploadPhoto(token);
    const url = `/photos/${filename}`;

    for (const headers of [
      { 'x-api-key': apiKey() },
      { authorization: `Bearer ${adminToken}` },
      { authorization: `Bearer ${token}` },
    ]) {
      const res = await app.inject({ method: 'GET', url, headers });
      expect(res.statusCode).toBe(200);
      expect(res.rawPayload.equals(PNG_BYTES)).toBe(true);
    }
    const t = await mintSessionToken(token);
    const viaToken = await app.inject({ method: 'GET', url: `${url}?t=${encodeURIComponent(t)}` });
    expect(viaToken.statusCode).toBe(200);
    expect(viaToken.rawPayload.equals(PNG_BYTES)).toBe(true);
  });

  it('never leaks file contents for traversal and encoding variants', async () => {
    const adminToken = await adminSession();
    const key = apiKey();
    const variants = [
      '/photos/../secret.txt',
      '/photos/%2e%2e/secret.txt',
      '/photos/..%2fsecret.txt',
      '/photos/%2e%2e%2fsecret.txt',
      '/photos/..%5csecret.txt',
      '/photos/%2e%2e%5csecret.txt',
      '/photos/....//secret.txt',
      '/photos/%252e%252e/secret.txt',
      '/photos/..%2f..%2f.api_key',
      '/photos/%00',
      '/photos/%',
      '//photos/secret.txt',
      '/%70hotos/secret.txt',
    ];
    for (const url of variants) {
      for (const headers of [{ 'x-api-key': key }, { authorization: `Bearer ${adminToken}` }]) {
        const res = await app.inject({ method: 'GET', url, headers });
        expect(res.body, url).not.toContain(SECRET);
        expect(res.body, url).not.toContain(key);
        // inject() resolves dot segments like a browser does (`..` and `%2e%2e`),
        // so those variants land outside /photos and are ordinary SPA paths that
        // answer with the public shell. Whatever stays in the namespace is refused.
        if (new URL(url, 'http://localhost').pathname.startsWith('/photos')) {
          expect(res.body, url).not.toContain('spa-shell-435');
          expect(res.statusCode, url).not.toBe(200);
        }
      }
    }
  });

  it('also refuses an unknown photo path written with a doubled slash or percent-encoding', async () => {
    const headers = { 'x-api-key': apiKey() };
    for (const url of ['//photos/x.png', '/%70hotos/x.png', '/photos%2fx.png']) {
      const res = await app.inject({ method: 'GET', url, headers });
      // 404 from the fallback, or 403 where @fastify/static already refuses
      // the doubled slash itself; what matters is that it is never the shell.
      expect([403, 404], url).toContain(res.statusCode);
      expect(res.body, url).not.toContain('spa-shell-435');
    }
  });

  it('keeps the SPA fallback for real SPA routes and still serves static assets', async () => {
    for (const url of ['/', '/index.html', '/collection', '/settings/sync', '/photo', '/photos-archive', '/apiary']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(200);
      expect(res.body, url).toBe(SHELL);
    }
    const asset = await app.inject({ method: 'GET', url: '/assets/app.js' });
    expect(asset.statusCode).toBe(200);
    expect(asset.body).toContain('asset-435');
    // The photo-only Cache-Control (#514) must not leak into the SPA assets.
    expect(asset.headers['cache-control']).not.toContain('private');
  });

  it('does not serve dotfiles or dot-directories from the web root', async () => {
    // inject() normalises `..` before routing, so the traversal URLs here only prove the
    // normalised form is not served; raw traversal is rejected by @fastify/static itself.
    for (const url of ['/.env', '/.git/config', '/.well-known/security.txt', '/assets/../.env', '/%2eenv', '/%2e%2e/secret.txt']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.body, url).not.toContain('sentinel-dotfile');
      expect(res.body, url).not.toContain(SECRET);
      // Either the SPA shell (fallback) or an error; never the file content.
      expect([200, 400, 403, 404], url).toContain(res.statusCode);
      if (res.statusCode === 200) expect(res.body, url).toBe(SHELL);
    }
  });

  it('does not serve a dotfile that sits in the photo directory, even to a valid X-Api-Key', async () => {
    const dir = process.env.DATA_DIR as string;
    const photosDir = path.join(dir, 'photos');
    fs.mkdirSync(photosDir, { recursive: true });
    fs.writeFileSync(path.join(photosDir, '.hidden.png'), 'sentinel-dotfile');
    const res = await app.inject({ method: 'GET', url: '/photos/.hidden.png', headers: { 'x-api-key': apiKey() } });
    expect(res.body).not.toContain('sentinel-dotfile');
    expect([403, 404]).toContain(res.statusCode);
  });

  it('still answers 404 JSON for an unknown /api/* route (#67)', async () => {
    expectNotFoundJson(await app.inject({ method: 'GET', url: '/api/totally-fake-endpoint-xyz' }));
  });
});
