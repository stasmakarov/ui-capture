/** @vitest-environment jsdom */
import { JSDOM } from 'jsdom';
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { judge, type Attempt, type LessonScreen, type LessonStep } from '../../shared/lesson.ts';
import { bindDocument } from './domAttempts.ts';
import { optionsForSelect } from './selectOptions.ts';
import { Stage } from './Stage.tsx';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const html = `<!DOCTYPE html><html><body><select id="law" data-hotspot="law"><option value="fz44">44-ФЗ</option><option value="fz223">223-ФЗ</option></select><button id="go" data-hotspot="go">Дальше</button></body></html>`;

const screen: LessonScreen = {
  id: 's1',
  title: 'Форма',
  url: 'https://example.test',
  html: 'screens/s1.html',
  screenshot: 'original/s1.png',
  viewport: { width: 1280, height: 800 },
  hotspots: [
    {
      id: 'law',
      kind: 'select',
      label: 'Закон',
      selector: '#law',
      box: { x: 10, y: 20, width: 180, height: 32 },
    },
    {
      id: 'go',
      kind: 'button',
      label: 'Дальше',
      selector: '#go',
      box: { x: 200, y: 20, width: 80, height: 32 },
    },
  ],
};

function selectStep(partial: Partial<LessonStep> = {}): LessonStep {
  return {
    id: 'step-1',
    index: 0,
    screenId: 's1',
    action: 'select',
    hotspotId: 'law',
    expectedValue: 'fz44',
    expectedText: '44-ФЗ',
    confirm: null,
    nextScreenId: null,
    instruction: 'На экране «Форма» выберите «44-ФЗ» в списке «Закон».',
    hint: '',
    errorText: '',
    ...partial,
  };
}

async function mount(step: LessonStep, renderMode: 'dom' | 'screenshot') {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  const attempts: Attempt[] = [];
  await act(async () => {
    root.render(createElement(Stage, {
      lessonId: 'demo',
      screen,
      documentHtml: html,
      screenshotSrc: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
      step,
      renderMode,
      interactive: true,
      demoValue: null,
      onAttempt: (attempt: Attempt) => {
        attempts.push(attempt);
      },
      onReady: () => undefined,
    }));
  });
  return {
    host,
    attempts,
    async unmount() {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

const screenshotScreen: LessonScreen = {
  id: 's-shot',
  title: 'Скриншот',
  url: '',
  html: '',
  screenshot: 'original/s1.png',
  viewport: { width: 1440, height: 900 },
  hotspots: [
    {
      id: 'region',
      kind: 'select',
      label: 'Регион',
      selector: '',
      box: { x: 12, y: 24, width: 160, height: 28 },
      options: [
        { value: 'msk', text: 'Москва' },
        { value: 'spb', text: 'Санкт-Петербург' },
      ],
    },
  ],
};

describe('optionsForSelect без HTML', () => {
  it('берёт варианты из hotspot.options', () => {
    const hotspot = screenshotScreen.hotspots[0]!;
    const step = selectStep({
      screenId: 's-shot',
      hotspotId: 'region',
      expectedValue: 'msk',
      expectedText: 'Москва',
    });
    expect(optionsForSelect(hotspot, null, step)).toEqual([
      { value: 'msk', text: 'Москва' },
      { value: 'spb', text: 'Санкт-Петербург' },
    ]);
  });
});

describe('скриншотный урок без HTML', () => {
  it('не запрашивает html и рендерит select по hotspot.options', async () => {
    const step = selectStep({
      screenId: 's-shot',
      hotspotId: 'region',
      expectedValue: 'spb',
      expectedText: 'Санкт-Петербург',
    });
    const fetches: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL) => {
      fetches.push(String(input));
      return Promise.reject(new Error('unexpected fetch'));
    }) as typeof fetch;

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);
    const attempts: Attempt[] = [];
    try {
      await act(async () => {
        root.render(createElement(Stage, {
          lessonId: 'shot-lesson',
          screen: screenshotScreen,
          documentHtml: null,
          screenshotSrc: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
          step,
          renderMode: 'screenshot',
          interactive: true,
          demoValue: null,
          onAttempt: (attempt: Attempt) => attempts.push(attempt),
          onReady: () => undefined,
        }));
      });
      expect(fetches).toEqual([]);
      const frame = host.querySelector('.shot-frame') as HTMLElement | null;
      expect(frame?.style.width).toBe('1440px');
      expect(frame?.style.height).toBe('900px');
      const select = host.querySelector('select[data-hotspot="region"]') as HTMLSelectElement | null;
      expect(select?.querySelector('option[value="spb"]')?.textContent).toBe('Санкт-Петербург');
      await act(async () => {
        if (!select) return;
        select.value = 'spb';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(attempts[0] && judge(step, attempts[0])).toBe('correct');
    } finally {
      await act(async () => root.unmount());
      host.remove();
      globalThis.fetch = originalFetch;
    }
  });

  it('в режиме dom без html показывает скриншотную ветку', async () => {
    const step = selectStep({ screenId: 's-shot', hotspotId: 'region' });
    const view = await mountOnScreen(screenshotScreen, step, 'dom');
    try {
      expect(view.host.querySelector('.shot-frame')).toBeTruthy();
      expect(view.host.querySelector('iframe')).toBeNull();
    } finally {
      await view.unmount();
    }
  });
});

async function mountOnScreen(
  screenDef: LessonScreen,
  step: LessonStep,
  renderMode: 'dom' | 'screenshot',
) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  const attempts: Attempt[] = [];
  await act(async () => {
    root.render(createElement(Stage, {
      lessonId: 'demo',
      screen: screenDef,
      documentHtml: null,
      screenshotSrc: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
      step,
      renderMode,
      interactive: true,
      demoValue: null,
      onAttempt: (attempt: Attempt) => attempts.push(attempt),
      onReady: () => undefined,
    }));
  });
  return {
    host,
    attempts,
    async unmount() {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

describe('плеер select', () => {
  it('в скриншоте выбор опции судится как select и совпадает с записью', async () => {
    const step = selectStep();
    const view = await mount(step, 'screenshot');
    try {
      const select = view.host.querySelector('select[data-hotspot="law"]') as HTMLSelectElement | null;
      const button = view.host.querySelector('button[data-hotspot="go"]') as HTMLButtonElement | null;
      expect(select).toBeTruthy();
      expect(view.host.querySelector('button[data-hotspot="law"]')).toBeNull();
      expect(select?.querySelector('option[value="fz44"]')?.textContent).toBe('44-ФЗ');
      await act(async () => {
        if (!select) return;
        select.value = 'fz44';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(view.attempts[0]).toEqual({ type: 'select', hotspotId: 'law', value: 'fz44', text: '44-ФЗ' });
      expect(view.attempts[0] && judge(step, view.attempts[0])).toBe('correct');
      await act(async () => {
        button?.click();
      });
      expect(view.attempts[1]).toEqual({ type: 'click', hotspotId: 'go' });
    } finally {
      await view.unmount();
    }
  });

  it('в разметке change списка даёт select, а клик по списку не считается попыткой', () => {
    const step = selectStep();
    const dom = new JSDOM(html, { url: 'https://example.test/' });
    const attempts: Attempt[] = [];
    bindDocument(
      dom.window.document,
      { current: (attempt) => { attempts.push(attempt); } },
      { current: true },
    );
    const select = dom.window.document.querySelector('select');
    if (!select) throw new Error('нет списка');
    select.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    expect(attempts).toEqual([]);
    select.value = 'fz44';
    select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    expect(attempts).toEqual([{ type: 'select', hotspotId: 'law', value: 'fz44', text: '44-ФЗ' }]);
    expect(judge(step, attempts[0]!)).toBe('correct');
  });

  it('клик по кнопке внутри shadow root считается попыткой', () => {
    const dom = new JSDOM('<!DOCTYPE html><div id="host"></div>', { url: 'https://example.test/' });
    const host = dom.window.document.querySelector('#host');
    if (!host) throw new Error('нет host');
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<button id="go" data-hotspot="go"><span>Дальше</span></button>';
    const attempts: Attempt[] = [];
    bindDocument(
      dom.window.document,
      { current: (attempt) => { attempts.push(attempt); } },
      { current: true },
    );
    const span = shadow.querySelector('span');
    span?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, composed: true }));
    expect(attempts).toEqual([{ type: 'click', hotspotId: 'go' }]);
  });

  it('старый урок на скриншоте принимается по видимому тексту', async () => {
    const step = selectStep({ expectedValue: '44-ФЗ' });
    delete step.expectedText;
    const view = await mount(step, 'screenshot');
    try {
      const select = view.host.querySelector('select[data-hotspot="law"]') as HTMLSelectElement | null;
      await act(async () => {
        if (!select) return;
        select.value = 'fz44';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(view.attempts[0]?.type).toBe('select');
      expect(view.attempts[0] && judge(step, view.attempts[0])).toBe('correct');
    } finally {
      await view.unmount();
    }
  });
});
