import { apiOrigin } from './lessonSource.ts';
import { sanitizeStepResult, stepResultForApi, type StepResult } from './telemetry.ts';

export type AttemptModeId = 'show' | 'try' | 'test' | 'SHOW' | 'TRY' | 'TEST';
export type AttemptRenderModeId = 'dom' | 'screenshot' | 'DOM' | 'SCREENSHOT';

export type StartAttemptInput = {
  lessonVersionId: string;
  groupId?: string;
  mode: AttemptModeId;
  renderMode: AttemptRenderModeId;
};

export type AttemptStartResult = {
  attemptId: string;
  id?: string;
  clientId?: string;
  status?: string;
  mode?: string;
  renderMode?: string;
  lessonVersionId?: string;
  groupId?: string | null;
};

export type AttemptFinishResult = {
  attemptId?: string;
  status?: string;
  mode?: string;
  score: number | null;
  passScoreApplied: number | null;
  passed: boolean | null;
  mistakes: number | null;
  firstTryCorrect: number | null;
  stepCount: number | null;
  finishedAt: string | null;
};

export type AttemptReporterOptions = {
  apiBaseUrl: string;
  getAccessToken: () => Promise<string>;
  storage?: StorageLike;
  fetchImpl?: typeof fetch;
  createId?: () => string;
  retryCount?: number;
  retryDelayMs?: number;
};

export type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

type QueueRecord = {
  attemptId: string;
  clientId: string;
  apiBaseUrl: string;
  lessonVersionId: string;
  pending: StepResult[];
  finishDurationMs?: number;
};

const INDEX_KEY = 'uitrainer.attempt.queue.index';
const START_KEY_PREFIX = 'uitrainer.attempt.start.';
const QUEUE_KEY_PREFIX = 'uitrainer.attempt.queue.';

export class AttemptReporter {
  private readonly apiBaseUrl: string;
  private readonly getAccessToken: () => Promise<string>;
  private readonly storage: StorageLike;
  private readonly fetchImpl: typeof fetch;
  private readonly createId: () => string;
  private readonly retryCount: number;
  private readonly retryDelayMs: number;
  private clientId: string | null = null;
  private attemptId: string | null = null;
  private lessonVersionId: string | null = null;
  private started: AttemptStartResult | null = null;
  private startInput: StartAttemptInput | null = null;

  constructor(options: AttemptReporterOptions) {
    this.apiBaseUrl = apiOrigin(options.apiBaseUrl);
    this.getAccessToken = options.getAccessToken;
    this.storage = options.storage ?? defaultStorage();
    this.fetchImpl = options.fetchImpl ?? fetch.bind(globalThis);
    this.createId = options.createId ?? (() => crypto.randomUUID());
    this.retryCount = options.retryCount ?? 3;
    this.retryDelayMs = options.retryDelayMs ?? 250;
  }

  getAttemptId(): string | null {
    return this.attemptId;
  }

  getClientId(): string | null {
    return this.clientId;
  }

  resetForNewAttempt(): void {
    if (this.startInput) this.storage.removeItem(startStorageKey(this.startInput));
    this.clientId = null;
    this.attemptId = null;
    this.started = null;
  }

  async startAttempt(input: StartAttemptInput): Promise<AttemptStartResult> {
    this.lessonVersionId = input.lessonVersionId;
    this.startInput = input;
    this.clientId = this.clientId ?? this.readStoredClientId(input) ?? this.createId();
    this.writeStoredClientId(input, this.clientId);
    const body: Record<string, unknown> = {
      lessonVersionId: input.lessonVersionId,
      mode: input.mode.toUpperCase(),
      renderMode: input.renderMode.toUpperCase(),
      clientId: this.clientId,
    };
    if (input.groupId) body.groupId = input.groupId;
    const response = await this.requestWithRetry(`${this.apiBaseUrl}/api/v1/attempts`, {
      method: 'POST',
      headers: await this.jsonHeaders(),
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error('Не удалось начать попытку');
    const payload = await response.json() as AttemptStartResult & { attemptId?: string; id?: string };
    const attemptId = payload.attemptId ?? payload.id;
    if (!attemptId) throw new Error('Сервер не вернул идентификатор попытки');
    this.attemptId = attemptId;
    this.started = { ...payload, attemptId };
    this.ensureQueue(attemptId);
    return this.started;
  }

  enqueueStepResult(result: StepResult): void {
    if (!this.attemptId) throw new Error('Попытка ещё не начата');
    const queue = this.readQueue(this.attemptId) ?? this.ensureQueue(this.attemptId);
    const clean = sanitizeStepResult(result);
    const index = queue.pending.findIndex((item) => item.stepId === clean.stepId);
    if (index >= 0) queue.pending[index] = clean;
    else queue.pending.push(clean);
    this.writeQueue(queue);
  }

  async recordStepResult(result: StepResult): Promise<void> {
    this.enqueueStepResult(result);
    await this.flush();
  }

  async flush(): Promise<void> {
    if (!this.attemptId) return;
    await flushQueue(this.attemptId, this.apiBaseUrl, this.getAccessToken, this.storage, this.fetchImpl, this.retryCount, this.retryDelayMs);
  }

  async finishAttempt(durationMs: number): Promise<AttemptFinishResult> {
    if (!this.attemptId) throw new Error('Попытка ещё не начата');
    const queue = this.readQueue(this.attemptId) ?? this.ensureQueue(this.attemptId);
    queue.finishDurationMs = durationMs;
    this.writeQueue(queue);
    await this.flush();
    const leftover = this.readQueue(this.attemptId);
    if (leftover && leftover.pending.length > 0) {
      throw new Error('Не удалось отправить результаты шагов');
    }
    const response = await this.requestWithRetry(`${this.apiBaseUrl}/api/v1/attempts/${this.attemptId}/finish`, {
      method: 'POST',
      headers: await this.jsonHeaders(),
      body: JSON.stringify({ durationMs }),
    });
    if (!response.ok) throw new Error('Не удалось завершить попытку');
    const payload = await response.json() as AttemptFinishResult;
    this.clearQueue(this.attemptId);
    if (this.startInput) this.storage.removeItem(startStorageKey(this.startInput));
    this.clientId = null;
    this.attemptId = null;
    return {
      attemptId: payload.attemptId,
      status: payload.status,
      mode: payload.mode,
      score: payload.score ?? null,
      passScoreApplied: payload.passScoreApplied ?? null,
      passed: payload.passed ?? null,
      mistakes: payload.mistakes ?? null,
      firstTryCorrect: payload.firstTryCorrect ?? null,
      stepCount: payload.stepCount ?? null,
      finishedAt: payload.finishedAt ?? null,
    };
  }

  private ensureQueue(attemptId: string): QueueRecord {
    const existing = this.readQueue(attemptId);
    if (existing) return existing;
    const created: QueueRecord = {
      attemptId,
      clientId: this.clientId ?? this.createId(),
      apiBaseUrl: this.apiBaseUrl,
      lessonVersionId: this.lessonVersionId ?? '',
      pending: [],
    };
    this.writeQueue(created);
    return created;
  }

  private readQueue(attemptId: string): QueueRecord | null {
    return readQueue(this.storage, attemptId);
  }

  private writeQueue(queue: QueueRecord): void {
    writeQueue(this.storage, queue);
  }

  private clearQueue(attemptId: string): void {
    clearQueue(this.storage, attemptId);
  }

  private readStoredClientId(input: StartAttemptInput): string | null {
    const raw = this.storage.getItem(startStorageKey(input));
    return raw && raw.trim() ? raw.trim() : null;
  }

  private writeStoredClientId(input: StartAttemptInput, clientId: string): void {
    this.storage.setItem(startStorageKey(input), clientId);
  }

  private async jsonHeaders(): Promise<Headers> {
    const token = await this.getAccessToken();
    const headers = new Headers();
    headers.set('Authorization', `Bearer ${token}`);
    headers.set('Content-Type', 'application/json');
    return headers;
  }

  private async requestWithRetry(url: string, init: RequestInit): Promise<Response> {
    return requestWithRetry(this.fetchImpl, url, init, this.retryCount, this.retryDelayMs);
  }
}

export async function flushPendingQueues(
  apiBaseUrl: string,
  getAccessToken: () => Promise<string>,
  options: { storage?: StorageLike; fetchImpl?: typeof fetch; retryCount?: number; retryDelayMs?: number } = {},
): Promise<void> {
  const storage = options.storage ?? defaultStorage();
  const fetchImpl = options.fetchImpl ?? fetch;
  const origin = apiOrigin(apiBaseUrl);
  const ids = readIndex(storage);
  for (const attemptId of ids) {
    await flushQueue(
      attemptId,
      origin,
      getAccessToken,
      storage,
      fetchImpl,
      options.retryCount ?? 3,
      options.retryDelayMs ?? 250,
    );
    const queue = readQueue(storage, attemptId);
    if (queue && queue.pending.length === 0 && queue.finishDurationMs != null) {
      const token = await getAccessToken();
      const response = await requestWithRetry(
        fetchImpl,
        `${origin}/api/v1/attempts/${attemptId}/finish`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ durationMs: queue.finishDurationMs }),
        },
        options.retryCount ?? 3,
        options.retryDelayMs ?? 250,
      );
      if (response.ok) clearQueue(storage, attemptId);
    } else if (queue && queue.pending.length === 0 && queue.finishDurationMs == null) {
      // keep empty in-progress queues until finish
    }
  }
}

async function flushQueue(
  attemptId: string,
  apiBaseUrl: string,
  getAccessToken: () => Promise<string>,
  storage: StorageLike,
  fetchImpl: typeof fetch,
  retryCount: number,
  retryDelayMs: number,
): Promise<void> {
  const queue = readQueue(storage, attemptId);
  if (!queue || queue.pending.length === 0) return;
  const token = await getAccessToken();
  const steps = queue.pending.map((item) => stepResultForApi(item));
  try {
    const response = await requestWithRetry(
      fetchImpl,
      `${apiOrigin(apiBaseUrl)}/api/v1/attempts/${attemptId}/step-results`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ steps }),
      },
      retryCount,
      retryDelayMs,
    );
    if (!response.ok) return;
    queue.pending = [];
    writeQueue(storage, queue);
  } catch {
    // сеть недоступна — очередь остаётся в localStorage
  }
}

async function requestWithRetry(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  retryCount: number,
  retryDelayMs: number,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retryCount; attempt += 1) {
    try {
      const response = await fetchImpl(url, init);
      if (response.ok || (response.status >= 400 && response.status < 500 && response.status !== 429)) {
        return response;
      }
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    if (attempt < retryCount) await delay(retryDelayMs * (attempt + 1));
  }
  throw lastError instanceof Error ? lastError : new Error('Сеть недоступна');
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function defaultStorage(): StorageLike {
  if (typeof localStorage === 'undefined') {
    throw new Error('localStorage недоступен');
  }
  return localStorage;
}

function queueKey(attemptId: string): string {
  return `${QUEUE_KEY_PREFIX}${attemptId}`;
}

function startStorageKey(input: StartAttemptInput): string {
  return `${START_KEY_PREFIX}${input.lessonVersionId}.${input.mode.toLowerCase()}.${input.renderMode.toLowerCase()}.${input.groupId ?? ''}`;
}

function readQueue(storage: StorageLike, attemptId: string): QueueRecord | null {
  const raw = storage.getItem(queueKey(attemptId));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as QueueRecord;
    if (!parsed || parsed.attemptId !== attemptId || !Array.isArray(parsed.pending)) return null;
    parsed.pending = parsed.pending.map((item) => sanitizeStepResult(item));
    return parsed;
  } catch {
    return null;
  }
}

function writeQueue(storage: StorageLike, queue: QueueRecord): void {
  storage.setItem(queueKey(queue.attemptId), JSON.stringify({
    ...queue,
    pending: queue.pending.map((item) => sanitizeStepResult(item)),
  }));
  const index = readIndex(storage);
  if (!index.includes(queue.attemptId)) {
    index.push(queue.attemptId);
    storage.setItem(INDEX_KEY, JSON.stringify(index));
  }
}

function clearQueue(storage: StorageLike, attemptId: string): void {
  storage.removeItem(queueKey(attemptId));
  storage.setItem(INDEX_KEY, JSON.stringify(readIndex(storage).filter((id) => id !== attemptId)));
}

function readIndex(storage: StorageLike): string[] {
  const raw = storage.getItem(INDEX_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
}
