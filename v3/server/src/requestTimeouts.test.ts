import { afterEach, beforeAll, describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';

/**
 * CVE-2026-135218 (fastify < 5.12.9): body chunks are held in memory until the
 * body is complete, and requestTimeout/connectionTimeout default to 0 (never),
 * so a client trickling a body keeps its memory for as long as it likes. The
 * server now bounds both. These tests pin the values and, against a real
 * socket, that a request whose body never completes is actually cut off.
 */
let buildApp: typeof import('./index').buildApp;
let SERVER_TIMEOUTS: typeof import('./index').SERVER_TIMEOUTS;
let app: FastifyInstance | undefined;

beforeAll(async () => {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nagellacke-timeouts-test-'));
  process.env.JWT_SECRET = 'test-jwt-secret-do-not-use-in-prod';
  ({ buildApp, SERVER_TIMEOUTS } = await import('./index'));
});

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('fastify version', () => {
  it('is at least 5.12.10, the release that fixes CVE-2026-135218, CVE-2026-133326 and CVE-2026-154395', () => {
    const { version } = JSON.parse(fs.readFileSync(require.resolve('fastify/package.json'), 'utf8')) as { version: string };
    const [major, minor, patch] = version.split('.').map(Number);
    expect(major).toBe(5);
    expect(minor > 12 || (minor === 12 && patch >= 10)).toBe(true);
  });
});

describe('server timeouts', () => {
  it('default to values that bound a slow body but let a 15 MiB photo upload finish on a slow uplink', () => {
    // 15 MiB (bodyLimit of POST /api/photos) at 1 Mbit/s takes about 126 s,
    // so anything below 60 s would break slow mobile uploads; 0 would disable the limit.
    expect(SERVER_TIMEOUTS.requestTimeout).toBeGreaterThanOrEqual(60_000);
    expect(SERVER_TIMEOUTS.requestTimeout).toBeLessThanOrEqual(300_000);
    expect(SERVER_TIMEOUTS.connectionTimeout).toBeGreaterThanOrEqual(60_000);
    expect(SERVER_TIMEOUTS.connectionTimeout).toBeLessThanOrEqual(300_000);
  });

  it('are applied to the http server of buildApp()', async () => {
    app = await buildApp();
    expect(app.initialConfig.connectionTimeout).toBe(SERVER_TIMEOUTS.connectionTimeout);
    expect(app.server.requestTimeout).toBe(SERVER_TIMEOUTS.requestTimeout);
  });

  it('cut off a request whose body never completes', async () => {
    app = await buildApp({ timeouts: { requestTimeout: 500, connectionTimeout: 5_000, checkInterval: 100 } });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as AddressInfo;

    const started = Date.now();
    const outcome = await new Promise<{ closed: boolean }>((resolve) => {
      const socket = net.connect(port, '127.0.0.1');
      socket.on('close', () => resolve({ closed: true }));
      socket.on('error', () => { /* a reset also ends the request */ });
      // Announces 1 MiB of JSON and then only trickles whitespace.
      socket.write(
        'POST /api/auth/login HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\n' +
        'Content-Length: 1048576\r\n\r\n{',
      );
      // One more byte every 100 ms keeps the socket from ever going idle, so only
      // requestTimeout (not connectionTimeout, 5 s here) can be what ends it.
      const trickle = setInterval(() => { if (!socket.destroyed) socket.write(' '); }, 100);
      socket.on('close', () => clearInterval(trickle));
      setTimeout(() => { clearInterval(trickle); socket.destroy(); resolve({ closed: false }); }, 4_000);
    });

    expect(outcome.closed).toBe(true);
    expect(Date.now() - started).toBeLessThan(3_000);
  }, 15_000);

  it('do not touch a normal request', async () => {
    app = await buildApp();
    const res = await app.inject({ method: 'GET', url: '/api/auth/registration-status' });
    expect(res.statusCode).toBe(200);
  });
});
