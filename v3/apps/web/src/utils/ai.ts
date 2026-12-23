import { serverSession } from './serverBase';

export type AiProvider = 'openrouter' | 'gemini';

export type SearchBackend = 'duckduckgo' | 'searxng' | 'brave' | 'off';

export interface AiSettings {
  provider: AiProvider;
  openrouter: { model: string; freeOnly: boolean; hasApiKey: boolean };
  gemini: { model: string; hasApiKey: boolean };
  webSearch: { backend: SearchBackend; searxngUrl: string; hasBraveApiKey: boolean };
}

export interface AiSettingsInput {
  provider: AiProvider;
  openrouter: { apiKey?: string; model: string; freeOnly: boolean };
  gemini: { apiKey?: string; model: string };
  webSearch: { backend: SearchBackend; searxngUrl: string; braveApiKey?: string };
}

export interface AiJobTraceStep {
  round: number;
  toolCalls: { name: string; query: string }[];
}

export interface AiJob {
  id: string;
  type: 'autofill' | 'smart-cart';
  status: 'pending' | 'running' | 'done' | 'error';
  input: { polish?: { name: string; brand: string; num: string }; prompt?: string };
  result?: unknown;
  trace?: AiJobTraceStep[];
  error?: string;
  createdAt: number;
  updatedAt: number;
}

function serverContext(): { base: string; headers: Record<string, string> } | null {
  const session = serverSession();
  return session && {
    base: session.base,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
  };
}

export function hasServerSync(): boolean {
  return serverContext() !== null;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const ctx = serverContext();
  if (!ctx) throw new Error('KI-Funktionen benötigen Server-Sync (Einstellungen → Sync)');
  const res = await fetch(`${ctx.base}${path}`, { ...init, headers: { ...ctx.headers, ...(init?.headers ?? {}) } });
  const data = await res.json().catch(() => ({})) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `Fehler ${res.status}`);
  return data;
}

export function getAiSettings(): Promise<AiSettings> {
  return request<AiSettings>('/api/ai/settings');
}

export function saveAiSettings(config: AiSettingsInput): Promise<{ ok: true }> {
  return request('/api/ai/settings', { method: 'POST', body: JSON.stringify(config) });
}

export function startAutofillJob(polish: { name: string; brand: string; num: string }): Promise<{ jobId: string }> {
  return request('/api/ai/autofill', { method: 'POST', body: JSON.stringify(polish) });
}

export function startSmartCartJob(prompt: string): Promise<{ jobId: string }> {
  return request('/api/ai/smart-cart', { method: 'POST', body: JSON.stringify({ prompt }) });
}

function getAiJobStatus(jobId: string): Promise<{ job: AiJob }> {
  return request(`/api/ai/jobs/${encodeURIComponent(jobId)}`);
}

/**
 * The app stopped waiting for a job; the server may still be working on it. Typed so
 * that Smart-Cart can tell it from a failure: there the server adds the suggestions to
 * the cart itself, also after the app has given up.
 */
export class AiPollTimeoutError extends Error {
  constructor() {
    super('Zeitüberschreitung bei der KI-Anfrage');
    this.name = 'AiPollTimeoutError';
  }
}

export async function pollAiJob(jobId: string, { intervalMs = 2000, timeoutMs = 120_000, onUpdate }: { intervalMs?: number; timeoutMs?: number; onUpdate?: (job: AiJob) => void } = {}): Promise<AiJob> {
  const start = Date.now();
  for (;;) {
    const { job } = await getAiJobStatus(jobId);
    onUpdate?.(job);
    if (job.status === 'done' || job.status === 'error') return job;
    if (Date.now() - start > timeoutMs) throw new AiPollTimeoutError();
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}
