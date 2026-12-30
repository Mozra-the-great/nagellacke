import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';

/**
 * The sender check (#554) against the real nodemailer: what senderProblem() accepts has to be
 * what a send accepts, so nothing is mocked and the mails go to a small SMTP server in here.
 */

const SECRET = 'smtp-password-1';
const ENV = ['DATA_DIR', 'NODE_ENV', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'] as const;
const originalEnv = Object.fromEntries(ENV.map((name) => [name, process.env[name]]));
const cleanups: (() => unknown)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  for (const name of ENV) {
    if (originalEnv[name] === undefined) delete process.env[name];
    else process.env[name] = originalEnv[name];
  }
});

function dataDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nagellacke-sender-test-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  process.env.DATA_DIR = dir;
  process.env.NODE_ENV = 'test';
  vi.resetModules();
  return dir;
}

interface SmtpValues { host: string; port: number; user: string; pass: string; from: string; secure?: boolean }
const smtp = (more: Partial<SmtpValues> = {}): SmtpValues =>
  ({ host: '127.0.0.1', port: 2525, user: 'smtp-login', pass: SECRET, from: '', secure: false, ...more });

/** Accepts every mail and records the address of each MAIL FROM. */
async function smtpServer(): Promise<{ port: number; senders: string[] }> {
  const senders: string[] = [];
  const server = net.createServer((socket) => {
    let inData = false;
    let rest = '';
    socket.on('error', () => { /* the client may hang up first */ });
    socket.write('220 stub\r\n');
    socket.on('data', (chunk) => {
      const lines = (rest + chunk.toString('utf-8')).split('\r\n');
      rest = lines.pop() ?? '';
      for (const line of lines) {
        if (inData) {
          if (line === '.') { inData = false; socket.write('250 ok\r\n'); }
        } else if (/^EHLO/i.test(line)) socket.write('250-stub\r\n250-SMTPUTF8\r\n250 AUTH PLAIN\r\n');
        else if (/^AUTH/i.test(line)) socket.write('235 ok\r\n');
        else if (/^MAIL FROM/i.test(line)) { senders.push(/<(.*)>/.exec(line)?.[1] ?? ''); socket.write('250 ok\r\n'); }
        else if (/^DATA/i.test(line)) { inData = true; socket.write('354 go\r\n'); }
        else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  cleanups.push(() => new Promise((resolve) => { server.close(resolve); }));
  return { port: (server.address() as AddressInfo).port, senders };
}

const USABLE: [string, string][] = [
  ['mail@example.org', 'mail@example.org'],
  ['<mail@example.org>', 'mail@example.org'],
  ['Name <mail@example.org>', 'mail@example.org'],
  ['Müllers Nagellacke <mail@example.org>', 'mail@example.org'],
  ['"Nagellacke, Büro" <mail@example.org>', 'mail@example.org'],
  ['mail+lack@sub.example.org', 'mail+lack@sub.example.org'],
  ['"vor name"@example.org', '"vor name"@example.org'],
  ['mail@jõgeva.ee', 'mail@xn--jgeva-dua.ee'],
  ['Käthe <käthe@example.org>', 'käthe@example.org'],
];
const UNUSABLE = [
  'smtp-login', 'Nagellacke', 'mail@', '@example.org', 'mail@example.org@example.net',
  'Name <smtp-login@>', 'Name mail@example.org extra', '"a<b"@example.org',
  'mail@example.org, mail@example.org@example.net', '<>', ' ',
];

describe('senderProblem — the same verdict as a real send', () => {
  it.each(USABLE)('accepts %s, and the mail goes out', async (from, address) => {
    dataDir();
    const { port, senders } = await smtpServer();
    const db = await import('./db');
    const email = await import('./email');
    db.setServerSettings({ smtp: smtp({ port, from }) });
    expect(email.senderProblem(from)).toBeNull();
    await email.sendHtmlEmail('to@example.org', 'Betreff', '<p>x</p>');
    expect(senders).toEqual([address]);
  });

  it.each(UNUSABLE)('refuses "%s", and no mail leaves with a sender', async (from) => {
    dataDir();
    const { port, senders } = await smtpServer();
    const db = await import('./db');
    const email = await import('./email');
    db.setServerSettings({ smtp: smtp({ port, from }) });
    expect(email.senderProblem(from)).toBe(`Der Absender „${from}“ ist keine gültige E-Mail-Adresse.`);
    await email.sendHtmlEmail('to@example.org', 'Betreff', '<p>x</p>').catch((e: unknown) => {
      expect(e).toMatchObject({ code: 'EENVELOPE' });
    });
    // '<>' and ' ' are sent, but as a bounce without a sender.
    expect(senders.filter(Boolean)).toEqual([]);
  });
});

describe('mailSender — which sender is in force', () => {
  const invalid = 'kein-absender';
  // Each place with both accepted forms and an invalid value; the places below it are always set.
  const cases = [
    { source: 'panel', from: 'panel@example.org', ok: true },
    { source: 'panel', from: 'Panel <panel@example.org>', ok: true },
    { source: 'panel', from: invalid, ok: false },
    { source: 'env', from: 'env@example.org', ok: true },
    { source: 'env', from: 'Env <env@example.org>', ok: true },
    { source: 'env', from: invalid, ok: false },
    { source: 'user', from: 'user@example.org', ok: true },
    { source: 'user', from: 'User <user@example.org>', ok: true },
    { source: 'user', from: invalid, ok: false },
  ];

  it.each(cases)('$source: $from', async ({ source, from, ok }) => {
    dataDir();
    const db = await import('./db');
    const email = await import('./email');
    if (source !== 'user') process.env.SMTP_FROM = source === 'env' ? from : 'other@example.net';
    db.setServerSettings({ smtp: smtp({ from: source === 'panel' ? from : '', ...(source === 'user' ? { user: from } : {}) }) });
    const sender = email.mailSender();
    expect(sender).toMatchObject({ from, source });
    expect(sender?.problem === null).toBe(ok);

    const line = email.senderStartupWarning();
    if (ok) {
      expect(line).toBeNull();
    } else {
      expect(line).toContain({ panel: 'saved under Admin', env: 'SMTP_FROM is not', user: 'the SMTP user' }[source]);
      expect(line).not.toContain(from);
      expect(line).not.toContain(SECRET);
    }
  });

  it('says nothing while mail is not configured', async () => {
    dataDir();
    process.env.SMTP_FROM = invalid;
    process.env.SMTP_HOST = 'smtp.example.org';
    const email = await import('./email');
    expect(email.mailSender()).toBeNull();
    expect(email.senderStartupWarning()).toBeNull();
  });
});

describe('/api/admin/settings', () => {
  interface SmtpView { from: string; effectiveFrom: string | null; fromSource: string | null; fromProblem: string | null }

  async function admin(stored?: SmtpValues) {
    dataDir();
    const db = await import('./db');
    if (stored) db.setServerSettings({ smtp: stored });
    const app: FastifyInstance = await (await import('./index')).buildApp();
    cleanups.push(() => app.close());
    const { token } = (await app.inject({
      method: 'POST', url: '/api/auth/register', payload: { username: 'owner', password: 'password123' },
    })).json() as { token: string };
    const headers = { authorization: `Bearer ${token}` };
    return {
      db,
      get: async () => {
        const res = await app.inject({ method: 'GET', url: '/api/admin/settings', headers });
        expect(res.body).not.toContain(SECRET);
        return (res.json() as { smtp: SmtpView }).smtp;
      },
      post: (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/admin/settings', headers, payload }),
    };
  }

  it('shows the SMTP user as the sender in force, and that it is none', async () => {
    const { get } = await admin(smtp());
    expect(await get()).toMatchObject({
      from: '', effectiveFrom: 'smtp-login', fromSource: 'user',
      fromProblem: 'Der Absender „smtp-login“ ist keine gültige E-Mail-Adresse.',
    });
  });

  it('reports a usable sender without a problem, and nothing while mail is not configured', async () => {
    const { get, db } = await admin(smtp({ from: 'Name <mail@example.org>' }));
    expect(await get()).toMatchObject({ effectiveFrom: 'Name <mail@example.org>', fromSource: 'panel', fromProblem: null });
    db.setServerSettings({ smtp: smtp({ from: 'kein-absender', host: '' }) });
    expect(await get()).toMatchObject({ from: 'kein-absender', effectiveFrom: null, fromSource: null, fromProblem: null });
  });

  it('refuses a new invalid sender with a readable message and saves nothing of the request', async () => {
    const { post, db } = await admin(smtp({ from: 'mail@example.org' }));
    const res = await post({ allowRegistration: true, smtp: smtp({ from: 'Nagellacke' }) });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: string }).error).toBe(
      'Der Absender „Nagellacke“ ist keine gültige E-Mail-Adresse. Möglich ist zum Beispiel mail@example.org oder Name <mail@example.org>.',
    );
    expect(db.getServerSettings()).toEqual({ smtp: smtp({ from: 'mail@example.org' }) });
  });

  it.each(['mail@example.org', ' Name <mail@example.org> ', ''])('saves the sender "%s"', async (from) => {
    const { post, db } = await admin(smtp({ from: 'kein-absender' }));
    expect((await post({ smtp: { from } })).statusCode).toBe(200);
    expect(db.getServerSettings().smtp?.from).toBe(from.trim());
  });

  it('still saves everything else while the stored sender is invalid', async () => {
    const { post, db } = await admin(smtp({ from: 'kein-absender' }));
    expect((await post({ allowRegistration: true, smtp: { ...smtp({ from: 'kein-absender', port: 465 }), pass: undefined } })).statusCode).toBe(200);
    expect(db.getServerSettings()).toMatchObject({ allowRegistration: true, smtp: { from: 'kein-absender', port: 465, pass: SECRET } });
    expect((await post({ smtp: { from: 'auch-keiner' } })).statusCode).toBe(400);
  });

  it('still saves everything else while SMTP_FROM is invalid, which the page sends back as its own value', async () => {
    process.env.SMTP_FROM = 'kein-absender';
    const { get, post } = await admin(smtp());
    const { from } = await get();
    expect(from).toBe('kein-absender');
    expect((await post({ photoUploadsEnabled: false, smtp: smtp({ from }) })).statusCode).toBe(200);
  });
});
