import {
  judge,
  stepWeightOf,
  type Attempt,
  type Lesson,
  type RuntimeState,
  type Verdict,
} from '../../shared/lesson.ts';

export type StepResult = {
  stepId: string;
  stepIndex: number;
  correct: boolean;
  firstTry: boolean;
  wrongCount: number;
  wrongTargetCount: number;
  wrongValueCount: number;
  hintShown: boolean;
  timeMs: number;
  completedAt: string;
  /** Вес шага. В ответы API не отправляется: текущий контракт попыток его не содержит. */
  weight?: number;
};

type OpenStep = {
  stepId: string;
  stepIndex: number;
  startedAt: number;
  wrongCount: number;
  wrongTargetCount: number;
  wrongValueCount: number;
  hintShown: boolean;
  weight: number;
};

const FORBIDDEN_KEYS = new Set([
  'value',
  'expectedValue',
  'expectedText',
  'typed',
  'input',
  'text',
  'attempt',
]);

export function sanitizeStepResult(result: StepResult): StepResult {
  const sanitized: StepResult = {
    stepId: result.stepId,
    stepIndex: result.stepIndex,
    correct: result.correct,
    firstTry: result.firstTry,
    wrongCount: result.wrongCount,
    wrongTargetCount: result.wrongTargetCount,
    wrongValueCount: result.wrongValueCount,
    hintShown: result.hintShown,
    timeMs: result.timeMs,
    completedAt: result.completedAt,
  };
  if (typeof result.weight === 'number' && Number.isFinite(result.weight) && result.weight >= 0) {
    sanitized.weight = result.weight;
  }
  return sanitized;
}

/** Поля, которые уходят на сервер попыток: без веса, чтобы не ломать текущий контракт. */
export function stepResultForApi(result: StepResult): Omit<StepResult, 'weight'> {
  const sanitized = sanitizeStepResult(result);
  return {
    stepId: sanitized.stepId,
    stepIndex: sanitized.stepIndex,
    correct: sanitized.correct,
    firstTry: sanitized.firstTry,
    wrongCount: sanitized.wrongCount,
    wrongTargetCount: sanitized.wrongTargetCount,
    wrongValueCount: sanitized.wrongValueCount,
    hintShown: sanitized.hintShown,
    timeMs: sanitized.timeMs,
    completedAt: sanitized.completedAt,
  };
}

export function stepResultContainsTypedValue(payload: unknown): boolean {
  if (payload == null) return false;
  if (Array.isArray(payload)) return payload.some((item) => stepResultContainsTypedValue(item));
  if (typeof payload !== 'object') return false;
  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    if (stepResultContainsTypedValue(value)) return true;
  }
  return false;
}

export class LessonTelemetry {
  private readonly lesson: Lesson;
  private readonly now: () => number;
  private attemptStartedAt: number | null = null;
  private finishedAt: number | null = null;
  private open: OpenStep | null = null;
  private readonly completed: StepResult[] = [];

  constructor(lesson: Lesson, now: () => number = () => Date.now()) {
    this.lesson = lesson;
    this.now = now;
  }

  start(): void {
    const at = this.now();
    this.attemptStartedAt = at;
    this.finishedAt = null;
    this.completed.length = 0;
    this.open = this.openStep(0, at);
  }

  recordAttempt(attempt: Attempt, before: RuntimeState, after: RuntimeState = before): StepResult | null {
    if (before.status === 'done' || before.mode === 'show') return null;
    const step = this.lesson.steps[before.stepIndex];
    if (!step) return null;
    this.ensureOpen(before.stepIndex);
    const verdict = judge(step, attempt);
    if (verdict === 'ignore') return null;
    if (after.hint) this.markHintShown();
    if (verdict === 'wrong-target' || verdict === 'wrong-value') {
      this.noteWrong(verdict, before);
      if (after.hint) this.markHintShown();
      return null;
    }
    return this.completeCurrent(true);
  }

  recordShowAdvance(before: RuntimeState, after: RuntimeState = before): StepResult | null {
    if (before.mode !== 'show' || before.status === 'done') return null;
    this.ensureOpen(before.stepIndex);
    if (after.stepIndex === before.stepIndex && after.status !== 'done') return null;
    return this.completeCurrent(true);
  }

  markHintShown(): void {
    if (this.open) this.open.hintShown = true;
  }

  results(): StepResult[] {
    return this.completed.map((item) => sanitizeStepResult(item));
  }

  durationMs(): number {
    if (this.attemptStartedAt == null) return 0;
    const end = this.finishedAt ?? this.now();
    return Math.max(0, end - this.attemptStartedAt);
  }

  finish(): { durationMs: number; steps: StepResult[] } {
    if (this.finishedAt == null) this.finishedAt = this.now();
    return { durationMs: this.durationMs(), steps: this.results() };
  }

  private noteWrong(verdict: Extract<Verdict, 'wrong-target' | 'wrong-value'>, state: RuntimeState): void {
    if (!this.open) return;
    this.open.wrongCount += 1;
    if (verdict === 'wrong-target') this.open.wrongTargetCount += 1;
    if (verdict === 'wrong-value') this.open.wrongValueCount += 1;
    const wrongOnStep = state.wrongOnStep + 1;
    if (state.mode === 'try' && wrongOnStep >= 2) this.open.hintShown = true;
  }

  private completeCurrent(correct: boolean): StepResult | null {
    if (!this.open) return null;
    const completedAtMs = this.now();
    const result = sanitizeStepResult({
      stepId: this.open.stepId,
      stepIndex: this.open.stepIndex,
      correct,
      firstTry: correct && this.open.wrongCount === 0,
      wrongCount: this.open.wrongCount,
      wrongTargetCount: this.open.wrongTargetCount,
      wrongValueCount: this.open.wrongValueCount,
      hintShown: this.open.hintShown,
      timeMs: Math.max(0, completedAtMs - this.open.startedAt),
      completedAt: new Date(completedAtMs).toISOString(),
      weight: this.open.weight,
    });
    this.completed.push(result);
    const nextIndex = this.open.stepIndex + 1;
    this.open = nextIndex < this.lesson.steps.length ? this.openStep(nextIndex, completedAtMs) : null;
    if (!this.open) this.finishedAt = completedAtMs;
    return result;
  }

  private ensureOpen(stepIndex: number): void {
    if (this.attemptStartedAt == null) this.start();
    if (this.open?.stepIndex === stepIndex) return;
    this.open = this.openStep(stepIndex, this.now());
  }

  private openStep(stepIndex: number, startedAt: number): OpenStep | null {
    const step = this.lesson.steps[stepIndex];
    if (!step) return null;
    return {
      stepId: step.id,
      stepIndex,
      startedAt,
      wrongCount: 0,
      wrongTargetCount: 0,
      wrongValueCount: 0,
      hintShown: false,
      weight: stepWeightOf(step),
    };
  }
}

export function createTelemetry(lesson: Lesson, now?: () => number): LessonTelemetry {
  return new LessonTelemetry(lesson, now);
}
