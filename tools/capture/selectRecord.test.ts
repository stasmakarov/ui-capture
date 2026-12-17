import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { judge, selectExpectationFromRecording, screenshotControlAttempt, selectAttempt } from '../../shared/lesson.ts';
import { recorderScript } from './interactive.ts';

type QueueItem = { type: string; value: string; text?: string };

function recordedPage() {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>
    <select id="law">
      <option value="fz44">44-ФЗ</option>
      <option value="fz223">223-ФЗ</option>
    </select>
    <button id="go">Дальше</button>
  </body></html>`, { url: 'https://example.test/', runScripts: 'dangerously' });
  const window = dom.window;
  const view = window as unknown as {
    __trainer: { describe: (el: Element) => { hotspotId: string } };
    __trainerQueue: QueueItem[];
  };
  view.__trainer = {
    describe: () => ({ hotspotId: 'law' }),
  };
  const script = window.document.createElement('script');
  script.textContent = recorderScript;
  window.document.body.appendChild(script);
  return { window, view };
}

describe('запись select', () => {
  it('сохраняет value опции и видимый текст, а клик по списку не пишет', () => {
    const { window, view } = recordedPage();
    const select = window.document.querySelector('select');
    const button = window.document.querySelector('button');
    if (!select || !button) throw new Error('нет элементов');
    select.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    select.value = 'fz44';
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
    button.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

    expect(view.__trainerQueue.map((item) => item.type)).toEqual(['select', 'click']);
    const recorded = view.__trainerQueue[0];
    expect(recorded?.value).toBe('fz44');
    expect(recorded?.text).toBe('44-ФЗ');
    const expectation = selectExpectationFromRecording({ value: recorded?.value ?? '', text: recorded?.text });
    const step = {
      id: 'step-1',
      index: 0,
      screenId: 's1',
      action: 'select' as const,
      hotspotId: 'law',
      expectedValue: expectation.expectedValue,
      ...(expectation.expectedText !== undefined ? { expectedText: expectation.expectedText } : {}),
      confirm: null,
      nextScreenId: null,
      instruction: '',
      hint: '',
      errorText: '',
    };
    const choice = { value: 'fz44', text: '44-ФЗ' };
    expect(judge(step, selectAttempt('law', choice))).toBe('correct');
    expect(judge(step, screenshotControlAttempt({ id: 'law', kind: 'select' }, choice))).toBe('correct');
  });
});
