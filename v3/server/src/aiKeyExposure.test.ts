/**
 * The operator's provider key must stay in the request header (#400): not in the
 * URL, the job file, an API answer or a log line, also when the provider answers
 * with an error that repeats it, the request times out or the key itself is
 * malformed. No network: `fetch` is stubbed, and the one test that uses the real
 * one fails before a connection is opened. All keys are dummies.
 */
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Writable } from 'node:stream';
import type { AiConfig, AiJob } from './db';

type Provider = AiConfig['provider'];
const PROVIDERS: Provider[] = ['openrouter', 'gemini'];
/** Not shaped like a real key, so only the exact match can mask it. */
const CANARY = 'canary/DUMMY+0123456789abcdef';
const ANSWER = {
  choices: [{ message: { role: 'assistant', content: '{"color":"#112233","finish":"Classic"}' } }],
  candidates: [{ content: { parts: [{ text: '{"color":"#112233","finish":"Classic"}' }] } }],
};

const tmpDirs: string[] = [];
const realFetch = globalThis.fetch;

// The first import compiles the whole server; keep that out of the first test's time limit.
beforeAll(async () => {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nagellacke-aikey-test-'));
  process.env.NAGELLACKE_NO_AUTOSTART = 'true';
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'test-jwt-secret-do-not-use-in-prod';
  tmpDirs.push(process.env.DATA_DIR);
  await import('./index');
}, 60_000);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

interface Outcome {
  job: AiJob;
  test: { status: number; error?: string };
  requests: { url: string; headers: Headers; body: string; redirect?: string }[];
  /** Everything a reader of the data directory, the API or the log would get, except the config itself. */
  exposed: string;
}

/** Runs one Auto-Fill job and one "Verbindung testen" against `reply`. */
async function run(provider: Provider, key: string, reply: () => Promise<Response>): Promise<Outcome> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nagellacke-aikey-test-'));
  tmpDirs.push(dir);
  process.env.DATA_DIR = dir;
  process.env.NAGELLACKE_NO_AUTOSTART = 'true';
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'test-jwt-secret-do-not-use-in-prod';
  vi.resetModules();

  let log = '';
  for (const method of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => { log += `${args.map(String).join(' ')}\n`; });
  }
  const logStream = new Writable({ write(chunk, _enc, done) { log += String(chunk); done(); } });

  const requests: Outcome['requests'] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    requests.push({ url, headers: new Headers(init.headers), body: String(init.body), redirect: init.redirect });
    return reply();
  });

  const { buildApp } = await import('./index');
  const db = await import('./db');
  const ai = await import('./ai');
  const app = await buildApp({ logStream });
  const apiKey = fs.readFileSync(path.join(dir, '.api_key'), 'utf-8').trim();
  const boot = await app.inject({
    method: 'POST', url: '/api/admin/bootstrap', headers: { 'x-api-key': apiKey },
    payload: { username: 'owner', password: 'supersecret-pw1' },
  });
  const headers = { authorization: `Bearer ${(boot.json() as { token: string }).token}` };

  db.setAiConfig({
    provider,
    openrouter: { apiKey: provider === 'openrouter' ? key : '', model: '', freeOnly: false },
    gemini: { apiKey: provider === 'gemini' ? key : '', model: '' },
    webSearch: { backend: 'off', searxngUrl: '', braveApiKey: '' },
  });
  db.addAiJob({
    id: 'j1', type: 'autofill', status: 'pending', username: 'owner',
    input: { polish: { name: 'Rot', brand: 'X', num: '1' } }, createdAt: Date.now(), updatedAt: Date.now(),
  } as AiJob);
  await ai.processAiJobQueue();

  const jobAnswer = await app.inject({ method: 'GET', url: '/api/ai/jobs/j1', headers });
  const testAnswer = await app.inject({
    method: 'POST', url: '/api/admin/settings/ai/test', headers, payload: { provider },
  });
  expect(jobAnswer.statusCode).toBe(200);
  await app.close();

  const jobFile = fs.readFileSync(path.join(dir, 'ai_jobs.json'), 'utf-8');
  return {
    job: db.getAiJob('j1')!,
    test: { status: testAnswer.statusCode, error: (testAnswer.json() as { error?: string }).error },
    requests,
    exposed: [jobFile, jobAnswer.body, testAnswer.body, log, ...requests.map((r) => r.url)].join('\n'),
  };
}

const json = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });

describe.each(PROVIDERS)('%s key exposure', (provider) => {
  it('sends the key in the documented header and nowhere else', async () => {
    const out = await run(provider, CANARY, json(200, ANSWER));
    expect(out.job.status).toBe('done');
    expect(out.requests).toHaveLength(2);
    for (const { url, headers, body, redirect } of out.requests) {
      expect(new URL(url).search).toBe('');
      expect(body).not.toContain(CANARY);
      expect([...headers].filter(([, value]) => value.includes(CANARY))).toHaveLength(1);
      expect(redirect).toBe('error'); // fetch would pass x-goog-api-key on to another host
      expect(headers.get(provider === 'gemini' ? 'x-goog-api-key' : 'authorization'))
        .toBe(provider === 'gemini' ? CANARY : `Bearer ${CANARY}`);
    }
    expect(out.exposed).not.toContain(CANARY);
  });

  it('masks a key the provider repeats, and keeps the rest of the message', async () => {
    const message = `Invalid key ${CANARY} (${encodeURIComponent(CANARY)}) for this project`;
    const out = await run(provider, CANARY, json(401, { error: { message } }));
    expect(out.job.status).toBe('error');
    expect(out.test.status).toBe(502);
    for (const text of [out.job.error, out.test.error]) {
      expect(text).toContain('-Fehler 401: ');
      expect(text).toContain('Invalid key [REDACTED] ([REDACTED]) for this project');
    }
    expect(out.exposed).not.toContain('DUMMY');
  });

  it('leaves no part of a key that crosses the length limit of the error text', async () => {
    const out = await run(provider, CANARY, async () => new Response(`${'x'.repeat(285)}${CANARY}`, { status: 500 }));
    expect(out.job.error).toContain('-Fehler 500: xxx');
    expect(out.exposed).not.toContain('canary');
  });

  it.each([
    ['a shortened OpenRouter key', 'key sk-or-v1-DUMMY...cdef rejected', 'key [REDACTED] rejected'],
    ['a different Google key', 'key AIzaDUMMY0123456789 rejected', 'key [REDACTED] rejected'],
    ['a Google auth key', 'key AQ.DUMMY0123456789 rejected', 'key [REDACTED] rejected'],
    ['a bearer credential', 'header Bearer DUMMY0123456789 rejected', 'header [REDACTED] rejected'],
    ['a key in a quoted URL', 'GET https://api.example.org/v1?key=DUMMY0123&alt=json', 'v1?key=[REDACTED]&alt=json'],
    ['a key after a JSON line break', JSON.stringify({ message: 'Invalid key:\nsk-or-v1-DUMMY...cdef' }), '\\n[REDACTED]"'],
    ['a Google key after a JSON tab', JSON.stringify({ message: 'Invalid key:\tAIzaDUMMY...cdef' }), '\\t[REDACTED]"'],
    ['a key in doubly encoded JSON', JSON.stringify({ raw: JSON.stringify({ m: 'x\nBearer DUMMY0123' }) }), 'n[REDACTED]'],
    ['a key after a URL escape', 'k=%22sk-or-v1-DUMMY0123%22', 'k=%22[REDACTED]'],
    ['a key after an underscore', 'api_key_sk-or-v1-DUMMY0123', 'api_key_[REDACTED]'],
    ['a key shortened with dots and spaces', 'key sk-or-v1-0123 ... DUMMY rejected', 'key [REDACTED] rejected'],
    ['a key shortened with bullets', 'key sk-or-v1-0123••••DUMMY rejected', 'key [REDACTED] rejected'],
    ['the visible end of a masked key', 'key ****DUMMY rejected', 'key [REDACTED] rejected'],
  ])('masks %s', async (_name, body, expected) => {
    const out = await run(provider, CANARY, async () => new Response(body, { status: 400 }));
    expect(out.job.error).toContain(expected);
    expect(out.exposed).not.toContain('DUMMY');
  });

  it('leaves ordinary words alone', async () => {
    const text = 'Key limit exceeded (total limit) for this task-force and risk-based model';
    const out = await run(provider, CANARY, async () => new Response(text, { status: 403 }));
    expect(out.job.error).toContain(`-Fehler 403: ${text}`);
  });

  it('handles a huge hostile error answer without blocking the server', async () => {
    const started = Date.now();
    const out = await run(provider, CANARY, async () => new Response(`=${'?'.repeat(200_000)}`, { status: 500 }));
    expect(out.job.error).toContain('-Fehler 500: =???');
    expect(Date.now() - started).toBeLessThan(4000); // twice about 40 s without the bound
  });

  it('reports a timeout by name only', async () => {
    const out = await run(provider, CANARY, async () => { throw new DOMException(`timed out: ${CANARY}`, 'TimeoutError'); });
    expect(out.job.error).toMatch(/^Anfrage an (OpenRouter|Gemini) fehlgeschlagen \(TimeoutError\)$/);
    expect(out.test).toEqual({ status: 502, error: out.job.error });
    expect(out.exposed).not.toContain('DUMMY');
  });

  it('reports a connection failure by its code only', async () => {
    const out = await run(provider, CANARY, async () => {
      throw new TypeError(`fetch failed ${CANARY}`, { cause: Object.assign(new Error(CANARY), { code: 'UND_ERR_HEADERS_TIMEOUT' }) });
    });
    expect(out.job.error).toMatch(/fehlgeschlagen \(UND_ERR_HEADERS_TIMEOUT\)$/);
    expect(out.exposed).not.toContain('DUMMY');
  });

  it('does not repeat the start of an unreadable answer', async () => {
    const out = await run(provider, CANARY, async () => new Response('DUMMY0123 is not JSON', { status: 200 }));
    expect(out.job.error).toMatch(/hat keine lesbare Antwort geliefert$/);
    expect(out.exposed).not.toContain('DUMMY');
  });

  it('does not repeat a key pasted with a line break, which fetch quotes in its own error', async () => {
    const key = 'canary-DUMMY\n0123';
    const header: Record<string, string> = provider === 'gemini' ? { 'x-goog-api-key': key } : { Authorization: `Bearer ${key}` };
    // Guards the premise: the real fetch does put the value into its message.
    const premise = await realFetch('https://127.0.0.1:1/', { headers: header }).catch((e: Error) => e.message);
    expect(premise).toContain('DUMMY');

    // The stub in run() builds Headers from the same value and throws the same error.
    const out = await run(provider, key, json(200, ANSWER));
    expect(out.job.error).toMatch(/^Anfrage an (OpenRouter|Gemini) fehlgeschlagen$/);
    expect(out.test.status).toBe(502);
    expect(out.exposed).not.toContain('DUMMY');
  });
});
