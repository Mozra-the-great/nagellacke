import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { FastifyInstance } from 'fastify';

/** MAIL_DAILY_LIMIT: the server-wide cap. nodemailer is replaced, so email.ts itself is under test. */
const sendMail = vi.hoisted(() => vi.fn());
vi.mock('nodemailer', () => ({ createTransport: () => ({ sendMail }) }));

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 1, 12);
const MESSAGE = 'Dieser Server hat sein Tageslimit für E-Mails erreicht. Bitte versuche es morgen noch einmal.';

let dir: string;
const file = () => path.join(dir, 'mail_limit.json');
const stored = () => JSON.parse(fs.readFileSync(file(), 'utf-8')) as number[];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nagellacke-mail-limit-test-'));
  process.env.DATA_DIR = dir;
  vi.resetModules();
  sendMail.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
  for (const key of ['DATA_DIR', 'MAIL_DAILY_LIMIT', 'NAGELLACKE_NO_AUTOSTART', 'ALLOW_REGISTRATION', 'APP_URL', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS']) {
    delete process.env[key];
  }
});

describe('parseMailDailyLimit', () => {
  it.each([[undefined, null], ['', null], ['  ', null], ['1', 1], [' 5 ', 5], ['10', 10], ['999999', 999999]])('reads %j as %j', async (raw, expected) => {
    const { parseMailDailyLimit } = await import('./mailLimit');
    expect(parseMailDailyLimit(raw)).toBe(expected);
  });

  it.each(['0', '-1', '05', '1.5', '5x', 'x5', 'false', 'unlimited', '1000000'])('rejects %j', async (raw) => {
    const { parseMailDailyLimit } = await import('./mailLimit');
    expect(() => parseMailDailyLimit(raw)).toThrow(
      `Invalid MAIL_DAILY_LIMIT "${raw}": expected a whole number from 1 to 999999. Unset it for no limit.`,
    );
  });
});

describe('the counter', () => {
  it('does nothing without a limit', async () => {
    const m = await import('./mailLimit');
    for (let i = 0; i < 50; i++) m.takeMailSlot(NOW);
    expect(m.mailLimitReached(NOW)).toBe(false);
    expect(m.mailLimitStatus(NOW)).toBeNull();
    expect(fs.existsSync(file())).toBe(false);
  });

  it('refuses the mail after the limit and warns once, when the last one is taken', async () => {
    process.env.MAIL_DAILY_LIMIT = '2';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const m = await import('./mailLimit');
    m.takeMailSlot(NOW);
    expect(warn).not.toHaveBeenCalled();
    expect(m.mailLimitReached(NOW)).toBe(false);
    m.takeMailSlot(NOW + 1);
    expect(warn.mock.calls).toEqual([['[mail] Daily limit of 2 mails reached (MAIL_DAILY_LIMIT); further mails are refused until the oldest one is 24 h old.']]);
    expect(m.mailLimitReached(NOW + 2)).toBe(true);
    expect(m.mailLimitStatus(NOW + 2)).toEqual({ limit: 2, used: 2 });
    let error: unknown;
    try { m.takeMailSlot(NOW + 2); } catch (e) { error = e; }
    expect(error).toBeInstanceOf(m.MailLimitError);
    expect(error).toMatchObject({ name: 'MailLimitError', message: MESSAGE });
    expect(stored()).toEqual([NOW, NOW + 1]);
  });

  it('frees a slot exactly 24 hours after the mail that took it', async () => {
    process.env.MAIL_DAILY_LIMIT = '1';
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const m = await import('./mailLimit');
    m.takeMailSlot(NOW);
    expect(m.mailLimitReached(NOW + DAY - 1)).toBe(true);
    expect(m.mailLimitReached(NOW + DAY)).toBe(false);
    m.takeMailSlot(NOW + DAY);
    expect(stored()).toEqual([NOW + DAY]); // the expired one is gone from the file
  });

  it('survives a restart', async () => {
    process.env.MAIL_DAILY_LIMIT = '1';
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    (await import('./mailLimit')).takeMailSlot(NOW);
    vi.resetModules();
    expect((await import('./mailLimit')).mailLimitReached(NOW + HOUR)).toBe(true);
  });

  it('still counts a mail from the future after the clock was set back', async () => {
    process.env.MAIL_DAILY_LIMIT = '1';
    fs.writeFileSync(file(), JSON.stringify([NOW + HOUR]));
    expect((await import('./mailLimit')).mailLimitReached(NOW)).toBe(true);
  });

  it('writes the file for the owner only and leaves no temporary file', async () => {
    process.env.MAIL_DAILY_LIMIT = '5';
    (await import('./mailLimit')).takeMailSlot(NOW);
    if (process.platform !== 'win32') expect(fs.statSync(file()).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(dir).filter((f) => f.startsWith('mail_limit'))).toEqual(['mail_limit.json']);
  });

  it.each([
    ['{broken', /JSON/],
    ['{"a":1}', /mail_limit\.json is not a list of timestamps/],
    ['[1,"2"]', /mail_limit\.json is not a list of timestamps/],
  ])('sends nothing while the file is unreadable: %s', async (content, reason) => {
    process.env.MAIL_DAILY_LIMIT = '5';
    fs.writeFileSync(file(), content);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const m = await import('./mailLimit');
    expect(m.mailLimitStatus(NOW)).toEqual({ limit: 5, used: 5 });
    expect(m.mailLimitReached(NOW)).toBe(true);
    expect(() => m.takeMailSlot(NOW)).toThrow(reason);
    expect(log.mock.calls[0][0]).toMatch(/^\[mail\] .*mail_limit\.json is unreadable, no mail is sent until it is repaired or deleted: /);
    expect(log.mock.calls[0][0]).toMatch(reason);
    expect(fs.readFileSync(file(), 'utf-8')).toBe(content);
  });
});

describe('with the server', () => {
  async function createApp(limit: string): Promise<FastifyInstance> {
    Object.assign(process.env, {
      MAIL_DAILY_LIMIT: limit, NAGELLACKE_NO_AUTOSTART: 'true', ALLOW_REGISTRATION: 'true', APP_URL: 'https://app.example',
      SMTP_HOST: 'smtp.example', SMTP_USER: 'u', SMTP_PASS: 'p',
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    return (await import('./index')).buildApp();
  }
  /** Fills the window, so that the next mail is one too many. */
  const useUp = (n: number) => fs.writeFileSync(file(), JSON.stringify(Array.from({ length: n }, () => Date.now())));
  const post = (app: FastifyInstance, url: string, token: string, payload: object = {}) =>
    app.inject({ method: 'POST', url, headers: { authorization: `Bearer ${token}` }, payload });
  async function register(app: FastifyInstance, username: string, email?: string): Promise<string> {
    const res = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username, password: 'password123', email } });
    expect(res.statusCode).toBe(200);
    return (res.json() as { token: string }).token;
  }

  it('does not start with an invalid value', async () => {
    await expect(createApp('five')).rejects.toThrow(/MAIL_DAILY_LIMIT/);
  });

  it('counts an attempt that the SMTP server refuses', async () => {
    await createApp('5');
    sendMail.mockRejectedValue(new Error('550'));
    const { sendHtmlEmail } = await import('./email');
    await expect(sendHtmlEmail('a@example.org', 's', 'h')).rejects.toThrow('550');
    expect(stored()).toHaveLength(1);
  });

  it('stops many registrations with many addresses at the limit; the accounts still work', async () => {
    const app = await createApp('2');
    for (const n of [1, 2, 3, 4]) {
      await register(app, `user${n}`, `user${n}@example.org`);
      await new Promise((resolve) => { setTimeout(resolve, 20); }); // the mail goes out after the response
    }
    expect(sendMail).toHaveBeenCalledTimes(2);
  });

  it('says so on a resend and keeps the hourly resend available', async () => {
    const app = await createApp('1');
    useUp(1);
    const token = await register(app, 'anna', 'anna@example.org');
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    const refused = await post(app, '/api/auth/email/resend', token);
    expect(refused.statusCode).toBe(429);
    expect(refused.json()).toEqual({ error: MESSAGE });
    fs.rmSync(file());
    expect((await post(app, '/api/auth/email/resend', token)).statusCode).toBe(200);
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('answers a forgotten password as always and leaves an earlier link valid', async () => {
    const app = await createApp('3');
    await register(app, 'anna');
    const db = await import('./db');
    db.patchUser('anna', { email: 'anna@example.org', email_verified: true, reset_hash: 'earlier', reset_expires: Date.now() + HOUR });
    useUp(3);
    const known = await app.inject({ method: 'POST', url: '/api/auth/password/forgot', payload: { identifier: 'anna' } });
    const unknown = await app.inject({ method: 'POST', url: '/api/auth/password/forgot', payload: { identifier: 'nobody' } });
    expect(known.statusCode).toBe(200);
    expect(known.body).toBe(unknown.body);
    expect(db.getUser('anna')?.reset_hash).toBe('earlier');
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('refuses reports, recipient confirmations and test mails with 429', async () => {
    const app = await createApp('3');
    const token = await register(app, 'anna');
    const db = await import('./db');
    db.patchUser('anna', { email: 'anna@example.org', email_verified: true });
    const schedule = { enabled: true, frequency: 'weekly', toEmail: 'other@example.org' };
    expect((await post(app, '/api/reports/schedule', token, schedule)).statusCode).toBe(200);
    expect(sendMail).toHaveBeenCalledTimes(1);
    // Out of the way: the two-minute gap between two confirmation mails.
    db.setScheduleConfig('anna', { ...db.getScheduleConfig('anna')!, confirmMailsAt: [] });
    useUp(3);
    for (const [url, body] of [
      ['/api/reports/send', { toEmail: 'anna@example.org' }],
      ['/api/reports/schedule/confirmation', {}],
      ['/api/reports/schedule', { ...schedule, toEmail: 'third@example.org' }],
      ['/api/admin/settings/smtp/test', { toEmail: 'anna@example.org' }],
    ] as const) {
      const res = await post(app, url, token, body);
      expect([url, res.statusCode, res.json()]).toEqual([url, 429, { error: MESSAGE }]);
    }
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('shows the admin the limit and its use', async () => {
    const app = await createApp('3');
    const token = await register(app, 'anna');
    useUp(2);
    const res = await app.inject({ method: 'GET', url: '/api/admin/settings', headers: { authorization: `Bearer ${token}` } });
    expect((res.json() as { mailLimit: unknown }).mailLimit).toEqual({ limit: 3, used: 2 });
  });
});
