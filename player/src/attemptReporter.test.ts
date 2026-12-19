/** @vitest-environment jsdom */
import { describe, expect, it } from 'vitest';
import { AttemptReporter, flushPendingQueues, type StorageLike } from './attemptReporter.ts';
import type { StepResult } from './telemetry.ts';

function memoryStorage(): StorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

function step(partial: Partial<StepResult> = {}): StepResult {
  return {
    stepId: 'step-1',
    stepIndex: 0,
    correct: true,
    firstTry: true,
    wrongCount: 0,
    wrongTargetCount: 0,
    wrongValueCount: 0,
    hintShown: false,
    timeMs: 120,
    completedAt: '2026-12-19T00:00:00.000Z',
    ...partial,
  };
}

describe('AttemptReporter', () => {
  it('сохраняет очередь в localStorage и повторяет отправку после сетевого сбоя', async () => {
    const storage = memoryStorage();
    const bodies: unknown[] = [];
    let stepCalls = 0;
    const reporter = new AttemptReporter({
      apiBaseUrl: 'https://platform.test',
      getAccessToken: async () => 'jwt',
      storage,
      retryCount: 0,
      retryDelayMs: 1,
      createId: () => '11111111-1111-4111-8111-111111111111',
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/v1/attempts')) {
          const body = JSON.parse(String(init?.body)) as { clientId: string; mode: string; renderMode: string };
          expect(body.clientId).toBe('11111111-1111-4111-8111-111111111111');
          expect(body.mode).toBe('TEST');
          expect(body.renderMode).toBe('DOM');
          return new Response(JSON.stringify({ attemptId: 'att-1', status: 'IN_PROGRESS' }), { status: 201 });
        }
        if (url.endsWith('/step-results')) {
          stepCalls += 1;
          bodies.push(JSON.parse(String(init?.body)));
          if (stepCalls === 1) throw new Error('offline');
          return new Response(JSON.stringify({ recorded: 1 }), { status: 200 });
        }
        throw new Error(`unexpected ${url}`);
      }) as typeof fetch,
    });

    await reporter.startAttempt({ lessonVersionId: 'ver-1', mode: 'test', renderMode: 'dom' });
    await reporter.recordStepResult(step());
    const queued = storage.getItem('uitrainer.attempt.queue.att-1');
    expect(queued).toBeTruthy();
    expect(queued).toContain('step-1');
    expect(queued).not.toContain('expectedValue');

    await reporter.flush();
    expect(stepCalls).toBeGreaterThanOrEqual(2);
    expect(JSON.parse(storage.getItem('uitrainer.attempt.queue.att-1') ?? '{}').pending).toEqual([]);
    expect(JSON.stringify(bodies)).not.toContain('typed');
  });

  it('повторяет startAttempt с тем же clientId', async () => {
    const storage = memoryStorage();
    const clientIds: string[] = [];
    let starts = 0;
    const reporter = new AttemptReporter({
      apiBaseUrl: '',
      getAccessToken: async () => 'jwt',
      storage,
      retryCount: 1,
      retryDelayMs: 1,
      createId: () => '22222222-2222-4222-8222-222222222222',
      fetchImpl: (async (_input: RequestInfo | URL, init?: RequestInit) => {
        starts += 1;
        const body = JSON.parse(String(init?.body)) as { clientId: string };
        clientIds.push(body.clientId);
        if (starts === 1) throw new Error('offline');
        return new Response(JSON.stringify({ attemptId: 'att-2' }), { status: 200 });
      }) as typeof fetch,
    });

    const started = await reporter.startAttempt({
      lessonVersionId: 'ver-1',
      groupId: 'grp-1',
      mode: 'try',
      renderMode: 'screenshot',
    });
    expect(started.attemptId).toBe('att-2');
    expect(clientIds).toEqual([
      '22222222-2222-4222-8222-222222222222',
      '22222222-2222-4222-8222-222222222222',
    ]);
  });

  it('перед finish отправляет оставшиеся шаги и очищает очередь', async () => {
    const storage = memoryStorage();
    const order: string[] = [];
    const reporter = new AttemptReporter({
      apiBaseUrl: 'https://platform.test',
      getAccessToken: async () => 'jwt',
      storage,
      retryCount: 0,
      retryDelayMs: 1,
      createId: () => '33333333-3333-4333-8333-333333333333',
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/v1/attempts')) {
          return new Response(JSON.stringify({ attemptId: 'att-3' }), { status: 201 });
        }
        if (url.endsWith('/step-results')) {
          order.push('steps');
          const body = JSON.parse(String(init?.body)) as { steps: StepResult[] };
          expect(body.steps[0]?.stepId).toBe('step-1');
          expect(JSON.stringify(body)).not.toContain('expectedValue');
          return new Response(JSON.stringify({ recorded: 1 }), { status: 200 });
        }
        if (url.endsWith('/finish')) {
          order.push('finish');
          expect(JSON.parse(String(init?.body))).toEqual({ durationMs: 1500 });
          return new Response(JSON.stringify({
            attemptId: 'att-3',
            score: 100,
            passScoreApplied: 85,
            passed: true,
            mistakes: 0,
            firstTryCorrect: 1,
            stepCount: 1,
            finishedAt: '2026-12-19T00:00:01.000Z',
          }), { status: 200 });
        }
        throw new Error(`unexpected ${url}`);
      }) as typeof fetch,
    });

    await reporter.startAttempt({ lessonVersionId: 'ver-1', mode: 'test', renderMode: 'dom' });
    reporter.enqueueStepResult(step());
    const result = await reporter.finishAttempt(1500);
    expect(order).toEqual(['steps', 'finish']);
    expect(result).toMatchObject({
      score: 100,
      passScoreApplied: 85,
      passed: true,
      mistakes: 0,
      firstTryCorrect: 1,
      stepCount: 1,
      finishedAt: '2026-12-19T00:00:01.000Z',
    });
    expect(storage.getItem('uitrainer.attempt.queue.att-3')).toBeNull();
  });

  it('flushPendingQueues досылает шаги после перезагрузки', async () => {
    const storage = memoryStorage();
    storage.setItem('uitrainer.attempt.queue.index', JSON.stringify(['att-9']));
    storage.setItem('uitrainer.attempt.queue.att-9', JSON.stringify({
      attemptId: 'att-9',
      clientId: 'cid',
      apiBaseUrl: 'https://platform.test',
      lessonVersionId: 'ver-1',
      pending: [step({ stepId: 'step-9' })],
    }));
    const posted: string[] = [];
    await flushPendingQueues('https://platform.test', async () => 'jwt', {
      storage,
      retryCount: 0,
      fetchImpl: (async (input: RequestInfo | URL) => {
        posted.push(String(input));
        return new Response(JSON.stringify({ recorded: 1 }), { status: 200 });
      }) as typeof fetch,
    });
    expect(posted).toEqual(['https://platform.test/api/v1/attempts/att-9/step-results']);
    expect(JSON.parse(storage.getItem('uitrainer.attempt.queue.att-9') ?? '{}').pending).toEqual([]);
  });
});
