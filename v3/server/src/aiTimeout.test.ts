/**
 * A provider that never answers must not hold up the job queue: each request has
 * its own time limit, the job ends with a readable error, the next one runs. The
 * stubbed `fetch` honours the abort signal like the real one; the limit itself is
 * shortened by replacing AbortSignal.timeout, which records the requested value.
 */
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AiConfig, AiJob } from './db';

const CANARY = 'canary-DUMMY-0123456789';
const ANSWER = {
  choices: [{ message: { role: 'assistant', content: '{"color":"#112233","finish":"Classic"}' } }],
  candidates: [{ content: { parts: [{ text: '{"color":"#112233","finish":"Classic"}' }] } }],
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nagellacke-aitimeout-test-'));
let db: typeof import('./db');
let ai: typeof import('./ai');

beforeAll(async () => {
  process.env.DATA_DIR = dir;
  vi.resetModules();
  db = await import('./db');
  ai = await import('./ai');
  return () => fs.rmSync(dir, { recursive: true, force: true });
}, 60_000);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Never settles until the signal fires, then rejects with its reason. */
function untilAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason as Error));
  });
}

const HANGS: [string, (signal: AbortSignal) => Promise<Response>][] = [
  ['never answers', untilAborted],
  ['sends headers but never the body', async (signal) => new Response(new ReadableStream({
    start(controller) { signal.addEventListener('abort', () => controller.error(signal.reason)); },
  }), { status: 200 })],
];

describe.each(['openrouter', 'gemini'] as AiConfig['provider'][])('%s time limit', (provider) => {
  it.each(HANGS)('ends the job and runs the next one when the provider %s', async (_name, hang) => {
    const limits: number[] = [];
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => { limits.push(ms); return realTimeout(20); });
    let calls = 0;
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      calls += 1;
      return calls === 1 ? hang(init.signal!) : new Response(JSON.stringify(ANSWER), { status: 200 });
    });

    db.setAiConfig({
      provider,
      openrouter: { apiKey: CANARY, model: '', freeOnly: false },
      gemini: { apiKey: CANARY, model: '' },
      // Search on: a timeout must not be mistaken for a quota error and retried without it.
      webSearch: { backend: 'duckduckgo', searxngUrl: '', braveApiKey: '' },
    });
    const ids = ['first', 'second'].map((n) => `${provider}-${_name}-${n}`);
    for (const id of ids) {
      db.addAiJob({
        id, type: 'autofill', status: 'pending', username: 'owner',
        input: { polish: { name: 'Rot', brand: 'X', num: '1' } }, createdAt: Date.now(), updatedAt: Date.now(),
      } as AiJob);
    }

    await ai.processAiJobQueue();
    const first = db.getAiJob(ids[0])!;
    expect(first.status).toBe('error');
    expect(first.error).toMatch(/^(OpenRouter|Gemini) hat nicht innerhalb von 120 Sekunden geantwortet\. Bitte später erneut versuchen\.$/);

    // Picked up by the queue itself, not by a second call.
    await vi.waitFor(() => expect(db.getAiJob(ids[1])?.status).toBe('done'), { timeout: 3000 });
    expect(calls).toBe(2);
    expect(limits).toEqual([120_000, 120_000]);
    expect(fs.readFileSync(path.join(dir, 'ai_jobs.json'), 'utf-8')).not.toContain(CANARY);
  });
});
