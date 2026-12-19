import { describe, expect, it } from 'vitest';
import type { Lesson } from '../../shared/lesson.ts';
import { fitScaleForWidth, isScreenshotOnlyLesson } from './screenshotLesson.ts';

function lesson(partial: Partial<Lesson> & Pick<Lesson, 'screens' | 'meta'>): Lesson {
  return {
    schemaVersion: 1,
    id: 'demo',
    title: 'Демо',
    description: '',
    sourceSite: '',
    viewport: { width: 1280, height: 800 },
    steps: [],
    ...partial,
  };
}

describe('isScreenshotOnlyLesson', () => {
  it('возвращает true при meta.sourceKind screenshots', () => {
    const item = lesson({
      meta: baseMeta({ sourceKind: 'screenshots' }),
      screens: [{ ...screenBase(), html: 'screens/s1.html' }],
    });
    expect(isScreenshotOnlyLesson(item)).toBe(true);
  });

  it('возвращает true, если у всех экранов пустой html', () => {
    const item = lesson({
      meta: baseMeta(),
      screens: [
        { ...screenBase(), id: 's1', html: '' },
        { ...screenBase(), id: 's2', html: '' },
      ],
    });
    expect(isScreenshotOnlyLesson(item)).toBe(true);
  });

  it('возвращает false для записанного урока с html', () => {
    const item = lesson({
      meta: baseMeta({ sourceKind: 'recording' }),
      screens: [{ ...screenBase(), html: 'screens/s1.html' }],
    });
    expect(isScreenshotOnlyLesson(item)).toBe(false);
  });

  it('возвращает false без экранов', () => {
    const item = lesson({ meta: baseMeta(), screens: [] });
    expect(isScreenshotOnlyLesson(item)).toBe(false);
  });
});

describe('fitScaleForWidth', () => {
  it('масштабирует под ширину контейнера и viewport', () => {
    expect(fitScaleForWidth(648, 1920)).toBeCloseTo(0.3333, 3);
    expect(fitScaleForWidth(2000, 1280)).toBe(1);
    expect(fitScaleForWidth(100, 1280)).toBe(0.2);
  });
});

function baseMeta(overrides: Partial<Lesson['meta']> = {}): Lesson['meta'] {
  return {
    generatedAt: '2026-01-01T00:00:00.000Z',
    generator: 'test',
    stepCount: 0,
    manuallyEditedSteps: 0,
    autoStepRatio: 0,
    fidelity: [],
    warnings: [],
    defaultRenderMode: 'screenshot',
    ...overrides,
  };
}

function screenBase(): Lesson['screens'][number] {
  return {
    id: 's1',
    title: 'Шаг',
    url: '',
    html: '',
    screenshot: 'original/s1.png',
    viewport: { width: 1920, height: 1080 },
    hotspots: [],
  };
}