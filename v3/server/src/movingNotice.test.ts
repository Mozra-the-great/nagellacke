import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { parseMovingNotice } from './movingNotice';

const URL_ERROR = { error: 'Die neue Adresse muss eine http(s)-Adresse ohne Query und Fragment sein' };
const DATE_ERROR = { error: 'Das Umzugsdatum muss ein Datum wie 2027-01-31 sein' };

describe('parseMovingNotice', () => {
  it.each([undefined, null, {}, { url: '' }, { url: '  ', date: '2027-01-31' }, { url: 5 }])('%j means no notice', (input) => {
    expect(parseMovingNotice(input)).toEqual({ notice: null });
  });

  it.each([
    [{ url: ' https://new.example/ ' }, { url: 'https://new.example' }],
    [{ url: 'https://new.example', date: '' }, { url: 'https://new.example' }],
    [{ url: 'http://new.example:8080/app/', date: ' 2028-02-29 ' }, { url: 'http://new.example:8080/app', date: '2028-02-29' }],
  ])('%j is accepted', (input, notice) => {
    expect(parseMovingNotice(input)).toEqual({ notice });
  });

  it.each(['new.example', 'javascript:alert(1)', 'data:text/html,x', 'ftp://new.example', 'https://new.example/?a=1', 'https://new.example/#x', 'https://user@new.example', 'https://:pw@new.example'])(
    'refuses the address %s', (url) => { expect(parseMovingNotice({ url })).toEqual(URL_ERROR); },
  );

  it.each(['31.01.2027', '2027-1-31', '2027-02-30', '2027-13-01', 'x2027-01-31', '2027-01-31T00:00'])('refuses the day %s', (date) => {
    expect(parseMovingNotice({ url: 'https://new.example', date })).toEqual(DATE_ERROR);
  });
});

describe('the setting', () => {
  let dir = '';
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    delete process.env.DATA_DIR;
  });

  async function setup() {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nagellacke-moving-test-'));
    process.env.DATA_DIR = dir;
    vi.resetModules();
    const app: FastifyInstance = await (await import('./index')).buildApp();
    const res = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username: 'owner', password: 'password123' } });
    const headers = { authorization: `Bearer ${(res.json() as { token: string }).token}` };
    const save = (payload: object) => app.inject({ method: 'POST', url: '/api/admin/settings', headers, payload });
    const announced = async () => (await app.inject({ method: 'GET', url: '/api/instance-config' })).json().movingNotice as unknown;
    const inPanel = async () => (await app.inject({ method: 'GET', url: '/api/admin/settings', headers })).json().movingNotice as unknown;
    return { save, announced, inPanel };
  }

  it('is off by default, public once set, kept by other saves and removed by an empty address', async () => {
    const { save, announced, inPanel } = await setup();
    expect(await announced()).toBeNull();
    expect(await inPanel()).toBeNull();

    const notice = { url: 'https://new.example', date: '2027-01-31' };
    expect((await save({ movingNotice: notice })).statusCode).toBe(200);
    expect(await announced()).toEqual(notice);
    expect(await inPanel()).toEqual(notice);

    await save({ aiEnabled: false });
    expect(await announced()).toEqual(notice);

    await save({ movingNotice: { url: '', date: '' } });
    expect(await announced()).toBeNull();
  });

  it('refuses a bad address and keeps what was there', async () => {
    const { save, announced } = await setup();
    await save({ movingNotice: { url: 'https://new.example' } });
    const res = await save({ movingNotice: { url: 'javascript:alert(1)' } });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual(URL_ERROR);
    expect(await announced()).toEqual({ url: 'https://new.example' });
  });
});
