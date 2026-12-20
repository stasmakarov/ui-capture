import { describe, expect, it } from 'vitest';
import { createState, reduceLesson, type Attempt, type Lesson } from '../../shared/lesson.ts';
import { createTelemetry, stepResultContainsTypedValue } from './telemetry.ts';

function lesson(): Lesson {
  return {
    schemaVersion: 1,
    id: 'demo',
    title: 'Демо',
    description: '',
    sourceSite: '',
    viewport: { width: 1280, height: 800 },
    screens: [{
      id: 's1',
      title: 'Экран',
      url: '',
      html: 'screens/s1.html',
      screenshot: 'original/s1.png',
      viewport: { width: 1280, height: 800 },
      hotspots: [
        { id: 'name', kind: 'input', label: 'Имя', selector: '#name', box: { x: 0, y: 0, width: 10, height: 10 } },
        { id: 'go', kind: 'button', label: 'Далее', selector: '#go', box: { x: 0, y: 0, width: 10, height: 10 } },
      ],
    }],
    steps: [
      {
        id: 'step-input',
        index: 0,
        screenId: 's1',
        action: 'input',
        hotspotId: 'name',
        expectedValue: 'секретное-значение',
        confirm: 'enter',
        nextScreenId: null,
        instruction: 'Введите имя',
        hint: 'Подсказка имени',
        errorText: '',
      },
      {
        id: 'step-click',
        index: 1,
        screenId: 's1',
        action: 'click',
        hotspotId: 'go',
        expectedValue: '',
        confirm: null,
        nextScreenId: null,
        instruction: 'Нажмите Далее',
        hint: 'Подсказка кнопки',
        errorText: '',
      },
    ],
    meta: {
      generatedAt: '',
      generator: 'test',
      stepCount: 2,
      manuallyEditedSteps: 0,
      autoStepRatio: 1,
      fidelity: [],
      warnings: [],
      defaultRenderMode: 'dom',
    },
  };
}

describe('LessonTelemetry', () => {
  it('считает wrong-value, hintShown, firstTry и timeMs без введённого текста', () => {
    let now = 1_000;
    const item = lesson();
    const telemetry = createTelemetry(item, () => now);
    telemetry.start();
    let state = createState('try');

    const wrong: Attempt = { type: 'input', hotspotId: 'name', value: 'не то', confirm: 'enter' };
    now = 1_400;
    let next = reduceLesson(item, state, { type: 'attempt', attempt: wrong });
    expect(telemetry.recordAttempt(wrong, state, next)).toBeNull();
    state = next;

    now = 1_800;
    next = reduceLesson(item, state, { type: 'attempt', attempt: wrong });
    expect(telemetry.recordAttempt(wrong, state, next)).toBeNull();
    state = next;
    expect(state.hint).toBeTruthy();

    now = 2_500;
    const right: Attempt = { type: 'input', hotspotId: 'name', value: 'секретное-значение', confirm: 'enter' };
    next = reduceLesson(item, state, { type: 'attempt', attempt: right });
    const first = telemetry.recordAttempt(right, state, next);
    expect(first).toMatchObject({
      stepId: 'step-input',
      stepIndex: 0,
      correct: true,
      firstTry: false,
      wrongCount: 2,
      wrongTargetCount: 0,
      wrongValueCount: 2,
      hintShown: true,
      timeMs: 1500,
    });
    expect(JSON.stringify(first)).not.toContain('секретное-значение');
    expect(JSON.stringify(first)).not.toContain('не то');
    expect(stepResultContainsTypedValue(first)).toBe(false);
    state = next;

    now = 2_700;
    const miss: Attempt = { type: 'click', hotspotId: 'name' };
    next = reduceLesson(item, state, { type: 'attempt', attempt: miss });
    telemetry.recordAttempt(miss, state, next);
    state = next;

    now = 3_100;
    const click: Attempt = { type: 'click', hotspotId: 'go' };
    next = reduceLesson(item, state, { type: 'attempt', attempt: click });
    const second = telemetry.recordAttempt(click, state, next);
    expect(second).toMatchObject({
      stepId: 'step-click',
      firstTry: false,
      wrongCount: 1,
      wrongTargetCount: 1,
      wrongValueCount: 0,
      hintShown: false,
      timeMs: 600,
    });

    now = 3_400;
    const finished = telemetry.finish();
    expect(finished.durationMs).toBe(2100);
    expect(finished.steps).toHaveLength(2);
    expect(JSON.stringify(finished)).not.toContain('секретное-значение');
    expect(stepResultContainsTypedValue(finished)).toBe(false);
  });

  it('отмечает firstTry при чистом прохождении шага', () => {
    let now = 5_000;
    const item = lesson();
    const telemetry = createTelemetry(item, () => now);
    telemetry.start();
    const state = createState('test');
    now = 5_250;
    const right: Attempt = { type: 'input', hotspotId: 'name', value: 'секретное-значение', confirm: 'enter' };
    const next = reduceLesson(item, state, { type: 'attempt', attempt: right });
    const result = telemetry.recordAttempt(right, state, next);
    expect(result?.firstTry).toBe(true);
    expect(result?.wrongCount).toBe(0);
    expect(result?.timeMs).toBe(250);
    expect(result?.weight).toBe(1);
  });

  it('кладёт вес шага в локальный итог телеметрии', () => {
    const item = lesson();
    item.steps[0] = { ...item.steps[0]!, weight: 4 };
    const telemetry = createTelemetry(item, () => 1_000);
    telemetry.start();
    const state = createState('test');
    const right: Attempt = { type: 'input', hotspotId: 'name', value: 'секретное-значение', confirm: 'enter' };
    const next = reduceLesson(item, state, { type: 'attempt', attempt: right });
    expect(telemetry.recordAttempt(right, state, next)?.weight).toBe(4);
  });
});
