import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AiPollTimeoutError, pollAiJob } from './ai';

vi.mock('./serverBase', () => ({ serverSession: () => ({ base: 'https://example.org', token: 'dummy' }) }));

/** Answers every status request with the status `at` returns for the elapsed time. */
function stubJob(at: (elapsedMs: number) => Record<string, unknown>) {
  const start = Date.now();
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ job: { id: 'j', ...at(Date.now() - start) } })));
}

describe('pollAiJob', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('gives up with its own error type while the job is still running', async () => {
    stubJob(() => ({ status: 'running' }));
    const outcome = pollAiJob('j', { timeoutMs: 180_000 }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(190_000);
    expect(await outcome).toBeInstanceOf(AiPollTimeoutError);
  });

  it('returns a job that ends in time, failed ones included, instead of throwing', async () => {
    stubJob((ms) => (ms < 10_000 ? { status: 'running' } : { status: 'error', error: 'kaputt' }));
    const outcome = pollAiJob('j', { timeoutMs: 180_000 });
    await vi.advanceTimersByTimeAsync(12_000);
    expect(await outcome).toMatchObject({ status: 'error', error: 'kaputt' });
  });

  it('does not report a failed request as a timeout', async () => {
    vi.stubGlobal('fetch', async () => new Response('{"error":"weg"}', { status: 404 }));
    const error = await pollAiJob('j').catch((e: unknown) => e);
    expect(error).toEqual(new Error('weg'));
    expect(error).not.toBeInstanceOf(AiPollTimeoutError);
  });
});
