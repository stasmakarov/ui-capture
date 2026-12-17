import { describe, expect, it } from 'vitest';
import { judge, screenshotControlAttempt, selectAttempt } from '../../shared/lesson.ts';
import type { CaptureAction, CaptureBundle } from '../capture/types.ts';
import { lessonSteps } from './build.ts';

function bundle(actions: CaptureAction[]): CaptureBundle {
  return {
    id: 'demo',
    title: 'Демо',
    description: '',
    sourceSite: 'https://example.test',
    startUrl: 'https://example.test',
    viewport: { width: 1280, height: 800 },
    capturedAt: '2026-12-17T00:00:00.000Z',
    screens: [{
      id: 's1',
      title: 'Форма',
      url: 'https://example.test',
      pageTitle: 'Форма',
      viewport: { width: 1280, height: 800 },
      screenshotFile: 'screens/s1.original.png',
      rrwebFile: 'screens/s1.rrweb.json',
      frozenHtmlFile: 'screens/s1.freeze.html',
      elements: [],
    }],
    actions,
    assets: [],
  };
}

function action(partial: Partial<CaptureAction>): CaptureAction {
  return {
    screenId: 's1',
    kind: 'select',
    confirm: null,
    value: '',
    hotspotId: 'law',
    selector: '#law',
    label: 'Закон',
    box: { x: 0, y: 0, width: 10, height: 10 },
    nextScreenId: null,
    prelude: false,
    ...partial,
  };
}

describe('lessonSteps select', () => {
  it('кладёт value и видимый текст и принимает тот же выбор в обоих режимах', () => {
    const [step] = lessonSteps(bundle([action({ value: 'fz44', text: '44-ФЗ' })]));
    expect(step?.action).toBe('select');
    expect(step?.expectedValue).toBe('fz44');
    expect(step?.expectedText).toBe('44-ФЗ');
    expect(step?.instruction).toBe('На экране «Форма» выберите «44-ФЗ» в списке «Закон».');
    const recorded = { value: 'fz44', text: '44-ФЗ' };
    expect(step && judge(step, selectAttempt('law', recorded))).toBe('correct');
    expect(step && judge(step, screenshotControlAttempt({ id: 'law', kind: 'select' }, recorded))).toBe('correct');
    expect(step && judge(step, { type: 'click', hotspotId: 'law' })).toBe('wrong-target');
  });

  it('старую запись без text оставляет текстом в expectedValue', () => {
    const [step] = lessonSteps(bundle([action({ value: '44-ФЗ' })]));
    expect(step?.expectedText).toBeUndefined();
    expect(step?.expectedValue).toBe('44-ФЗ');
    expect(step && judge(step, selectAttempt('law', { value: 'fz44', text: '44-ФЗ' }))).toBe('correct');
    expect(step && judge(step, screenshotControlAttempt({ id: 'law', kind: 'select' }, { value: 'fz44', text: '44-ФЗ' }))).toBe('correct');
  });
});
