/**
 * What the start of the server does with the jobs of the previous process. They run
 * inside the process, so one still marked 'running' at that point was interrupted.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AiJob, AiJobStatus } from './db';

const ANSWER = { choices: [{ message: { role: 'assistant', content: '{"color":"#112233","finish":"Classic"}' } }] };
const tmpDirs: string[] = [];
let timer: NodeJS.Timeout | undefined;

afterEach(() => {
  clearInterval(timer);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const job = (id: string, status: AiJobStatus, extra: Partial<AiJob> = {}): AiJob => ({
  id, type: 'autofill', status, username: 'owner',
  input: { polish: { name: 'Rot', brand: 'X', num: '1' } }, createdAt: 1, updatedAt: 1, ...extra,
});

/** A fresh module graph (= a new process) on a data directory that already holds `jobs`. */
async function restartWith(jobs: AiJob[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nagellacke-airestart-test-'));
  tmpDirs.push(dir);
  fs.writeFileSync(path.join(dir, 'ai_jobs.json'), JSON.stringify(jobs));
  process.env.DATA_DIR = dir;
  vi.resetModules();
  const db = await import('./db');
  const ai = await import('./ai');
  db.setAiConfig({
    provider: 'openrouter',
    openrouter: { apiKey: 'dummy', model: '', freeOnly: false },
    gemini: { apiKey: '', model: '' },
    webSearch: { backend: 'off', searxngUrl: '', braveApiKey: '' },
  });
  const fetchStub = vi.fn(async () => new Response(JSON.stringify(ANSWER), { status: 200 }));
  vi.stubGlobal('fetch', fetchStub);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  return { db, ai, fetchStub, warn };
}

describe('AI jobs after a restart', () => {
  it('the queue alone never touches an interrupted job, so it would stay "running" for good', async () => {
    const { db, ai, fetchStub } = await restartWith([job('interrupted', 'running')]);
    await ai.processAiJobQueue();
    expect(db.getAiJob('interrupted')?.status).toBe('running');
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it('ends interrupted jobs with an error, runs pending ones and leaves finished ones alone', async () => {
    const done = job('done', 'done', { result: { color: '#000000' } });
    const failed = job('failed', 'error', { error: 'alt' });
    const { db, ai, fetchStub, warn } = await restartWith([job('a', 'running'), done, job('waiting', 'pending'), failed, job('b', 'running')]);

    timer = ai.startAiJobQueue();

    for (const id of ['a', 'b']) {
      const ended = db.getAiJob(id)!;
      expect(ended.status).toBe('error');
      expect(ended.error).toBe('Der Server wurde während der Anfrage neu gestartet. Bitte erneut versuchen.');
      expect(ended.updatedAt).toBeGreaterThan(1);
    }
    await vi.waitFor(() => expect(db.getAiJob('waiting')?.status).toBe('done'), { timeout: 3000 });
    expect(fetchStub).toHaveBeenCalledTimes(1); // the pending job only, no second run of the others
    expect(db.getAiJob('done')).toEqual(done);
    expect(db.getAiJob('failed')).toEqual(failed);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('ends them even when AI is switched off, while pending jobs keep waiting', async () => {
    const { db, ai, fetchStub } = await restartWith([job('a', 'running'), job('waiting', 'pending')]);
    db.setServerSettings({ aiEnabled: false });
    timer = ai.startAiJobQueue();
    expect(db.getAiJob('a')?.status).toBe('error');
    expect(db.getAiJob('waiting')?.status).toBe('pending');
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it('writes nothing and stays quiet when no job was interrupted', async () => {
    const { db, warn } = await restartWith([job('done', 'done')]);
    const file = path.join(tmpDirs[0], 'ai_jobs.json');
    fs.utimesSync(file, 1000, 1000);
    expect(db.failInterruptedAiJobs()).toBe(0);
    expect(fs.statSync(file).mtimeMs).toBe(1_000_000);
    expect(warn).not.toHaveBeenCalled();
  });
});
