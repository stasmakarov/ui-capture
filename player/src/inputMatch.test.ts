/** @vitest-environment jsdom */
import { JSDOM } from 'jsdom';
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { judge, type Attempt, type Lesson, type LessonScreen, type LessonStep } from '../../shared/lesson.ts';
import { bindDocument } from './domAttempts.ts';
import { InlineSource } from './lessonSource.ts';
import { LessonPlayer } from './LessonPlayer.tsx';
import { Stage } from './Stage.tsx';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as typeof ResizeObserver;
}

const PNG = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';

const fileHtml = `<!DOCTYPE html><html><body>
  <input id="doc" type="file" data-hotspot="doc" />
  <input id="name" type="text" data-hotspot="name" />
</body></html>`;

function fileStep(partial: Partial<LessonStep> = {}): LessonStep {
  return {
    id: 'step-1',
    index: 0,
    screenId: 's1',
    action: 'input',
    hotspotId: 'doc',
    expectedValue: '',
    confirm: 'match',
    inputMatchMode: 'anyFile',
    nextScreenId: null,
    instruction: 'Выберите файл',
    hint: '',
    errorText: '',
    ...partial,
  };
}

function fileScreen(): LessonScreen {
  return {
    id: 's1',
    title: 'Загрузка',
    url: 'https://example.test',
    html: 'screens/s1.html',
    screenshot: 'original/s1.png',
    viewport: { width: 800, height: 400 },
    hotspots: [
      { id: 'doc', kind: 'input', label: 'Документ', selector: '#doc', box: { x: 10, y: 10, width: 180, height: 32 }, inputType: 'file' },
      { id: 'name', kind: 'input', label: 'Имя', selector: '#name', box: { x: 10, y: 50, width: 180, height: 32 } },
    ],
  };
}

function lessonFixture(partial: Partial<Lesson> = {}): Lesson {
  return {
    schemaVersion: 1,
    id: 'task-lesson',
    title: 'Задание',
    description: 'Краткое описание урока',
    sourceSite: 'https://example.test',
    viewport: { width: 800, height: 400 },
    screens: [fileScreen()],
    steps: [fileStep({ hotspotId: 'name', inputMatchMode: 'anyNonEmpty', expectedValue: '' })],
    meta: {
      generatedAt: '2026-12-20T00:00:00.000Z',
      generator: 'test',
      stepCount: 1,
      manuallyEditedSteps: 0,
      autoStepRatio: 1,
      fidelity: [],
      warnings: [],
      defaultRenderMode: 'screenshot',
      sourceKind: 'screenshots',
    },
    ...partial,
  };
}

describe('bindDocument: файл и blur', () => {
  it('change файлового поля отдаёт имя файла', () => {
    const dom = new JSDOM(fileHtml, { url: 'https://example.test/' });
    const attempts: Attempt[] = [];
    bindDocument(
      dom.window.document,
      { current: (attempt) => { attempts.push(attempt); } },
      { current: true },
    );
    const input = dom.window.document.querySelector('#doc') as HTMLInputElement;
    const file = new dom.window.File(['hello'], 'акт.pdf', { type: 'application/pdf' });
    Object.defineProperty(input, 'files', { value: [file] });
    input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    expect(attempts[0]).toEqual({ type: 'input', hotspotId: 'doc', value: 'акт.pdf', confirm: 'input' });
    expect(judge(fileStep(), attempts[0]!)).toBe('correct');
  });

  it('клик по frozen file input считается попыткой выбора', () => {
    const dom = new JSDOM(fileHtml, { url: 'https://example.test/' });
    const attempts: Attempt[] = [];
    bindDocument(
      dom.window.document,
      { current: (attempt) => { attempts.push(attempt); } },
      { current: true },
    );
    const input = dom.window.document.querySelector('#doc') as HTMLInputElement;
    input.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    expect(attempts).toEqual([{ type: 'click', hotspotId: 'doc' }]);
    expect(judge(fileStep(), attempts[0]!)).toBe('correct');
  });

  it('blur текстового поля подтверждает anyNonEmpty', () => {
    const step: LessonStep = {
      ...fileStep(),
      hotspotId: 'name',
      inputMatchMode: 'anyNonEmpty',
    };
    const dom = new JSDOM(fileHtml, { url: 'https://example.test/' });
    const attempts: Attempt[] = [];
    bindDocument(
      dom.window.document,
      { current: (attempt) => { attempts.push(attempt); } },
      { current: true },
    );
    const input = dom.window.document.querySelector('#name') as HTMLInputElement;
    input.value = 'произвольный текст';
    input.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true }));
    expect(attempts[0]).toEqual({
      type: 'input',
      hotspotId: 'name',
      value: 'произвольный текст',
      confirm: 'blur',
    });
    expect(judge(step, attempts[0]!)).toBe('correct');
  });
});

describe('Stage: файл и любое значение', () => {
  it('на скриншоте показывает кнопку выбора файла и принимает клик', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);
    const attempts: Attempt[] = [];
    const step = fileStep();
    try {
      await act(async () => {
        root.render(createElement(Stage, {
          lessonId: 'demo',
          screen: { ...fileScreen(), html: '' },
          documentHtml: null,
          screenshotSrc: PNG,
          step,
          renderMode: 'screenshot',
          interactive: true,
          demoValue: null,
          onAttempt: (attempt: Attempt) => attempts.push(attempt),
          onReady: () => undefined,
        }));
      });
      const button = host.querySelector('.shot-file-btn') as HTMLButtonElement | null;
      expect(button?.textContent).toBe('Выбрать файл');
      await act(async () => {
        button?.click();
      });
      expect(attempts[0]?.type).toBe('input');
      expect(attempts[0] && judge(step, attempts[0])).toBe('correct');
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  it('в разметке показывает синтетическую кнопку выбора файла поверх frozen DOM', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);
    const attempts: Attempt[] = [];
    const step = fileStep();
    try {
      await act(async () => {
        root.render(createElement(Stage, {
          lessonId: 'demo',
          screen: fileScreen(),
          documentHtml: fileHtml,
          screenshotSrc: PNG,
          step,
          renderMode: 'dom',
          interactive: true,
          demoValue: null,
          onAttempt: (attempt: Attempt) => attempts.push(attempt),
          onReady: () => undefined,
        }));
      });
      const overlay = host.querySelector('.file-pick-overlay') as HTMLButtonElement | null;
      expect(overlay).toBeTruthy();
      await act(async () => {
        overlay?.click();
      });
      expect(attempts[0]).toEqual({ type: 'click', hotspotId: 'doc' });
      expect(attempts[0] && judge(step, attempts[0])).toBe('correct');
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});

describe('LessonPlayer: Задание', () => {
  async function mountPlayer(lesson: Lesson) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);
    const source = new InlineSource({
      lesson,
      documents: { s1: fileHtml },
      screenshots: { s1: PNG },
    });
    await act(async () => {
      root.render(createElement(LessonPlayer, { source, initialMode: 'try' }));
    });
    await act(async () => {
      await Promise.resolve();
    });
    return {
      host,
      async unmount() {
        await act(async () => root.unmount());
        host.remove();
      },
    };
  }

  it('показывает кнопку и открывает панель без сброса шага', async () => {
    const view = await mountPlayer(lessonFixture({ taskDescription: 'Соберите полный пакет закрывающих документов.' }));
    try {
      const toggle = [...view.host.querySelectorAll('button')].find((node) => node.textContent === 'Задание');
      expect(toggle).toBeTruthy();
      expect([...view.host.querySelectorAll('button')].some((node) => node.textContent === 'Разметка')).toBe(false);
      expect([...view.host.querySelectorAll('button')].some((node) => node.textContent === 'Скриншот')).toBe(false);
      expect(view.host.textContent).toContain('Шаг 1 из 1');
      await act(async () => {
        toggle?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      const panel = view.host.querySelector('#lesson-task-panel');
      expect(panel?.textContent).toContain('Соберите полный пакет закрывающих документов.');
      expect(view.host.textContent).toContain('Шаг 1 из 1');
      expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    } finally {
      await view.unmount();
    }
  });

  it('берёт description, если taskDescription нет, и прячет кнопку при пустом тексте', async () => {
    const withDescription = await mountPlayer(lessonFixture());
    try {
      const toggle = [...withDescription.host.querySelectorAll('button')].find((node) => node.textContent === 'Задание');
      expect(toggle).toBeTruthy();
      await act(async () => {
        toggle?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      expect(withDescription.host.querySelector('#lesson-task-panel')?.textContent).toContain('Краткое описание урока');
    } finally {
      await withDescription.unmount();
    }

    const empty = await mountPlayer(lessonFixture({ description: '', taskDescription: '' }));
    try {
      const toggle = [...empty.host.querySelectorAll('button')].find((node) => node.textContent === 'Задание');
      expect(toggle).toBeUndefined();
    } finally {
      await empty.unmount();
    }
  });

  it('показывает вложения и кнопку задания даже без текста', async () => {
    const view = await mountPlayer(lessonFixture({
      description: '',
      taskDescription: '',
      attachments: [{ id: 'att-1', name: 'Макет.pdf', path: 'assets/attachments/maket.pdf' }],
    }));
    try {
      const toggle = [...view.host.querySelectorAll('button')].find((node) => node.textContent === 'Задание');
      expect(toggle).toBeTruthy();
      await act(async () => {
        toggle?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      const link = view.host.querySelector('#lesson-task-panel a') as HTMLAnchorElement | null;
      expect(link?.textContent).toBe('Макет.pdf');
      expect(link?.getAttribute('href')).toContain('assets/attachments/maket.pdf');
      expect(link?.getAttribute('download')).toBe('Макет.pdf');
    } finally {
      await view.unmount();
    }
  });
});

describe('LessonPlayer: автопоказ разметки', () => {
  async function mount(lesson: Lesson, props: Partial<Parameters<typeof LessonPlayer>[0]> = {}) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);
    const source = new InlineSource({
      lesson,
      documents: { s1: fileHtml },
      screenshots: { s1: PNG },
    });
    await act(async () => {
      root.render(createElement(LessonPlayer, { source, initialMode: 'try', ...props }));
    });
    await act(async () => {
      await Promise.resolve();
    });
    return {
      host,
      async unmount() {
        await act(async () => root.unmount());
        host.remove();
      },
    };
  }

  it('для экрана с HTML показывает iframe и не рисует переключатель Разметка', async () => {
    const view = await mount(lessonFixture({
      meta: { ...lessonFixture().meta, sourceKind: 'recording', defaultRenderMode: 'dom' },
      screens: [fileScreen()],
    }));
    try {
      expect(view.host.querySelector('iframe.frame')).toBeTruthy();
      expect([...view.host.querySelectorAll('button')].some((node) => node.textContent === 'Разметка')).toBe(false);
    } finally {
      await view.unmount();
    }
  });

  it('без HTML остаётся на скриншоте', async () => {
    const view = await mount(lessonFixture({
      screens: [{ ...fileScreen(), html: '' }],
    }));
    try {
      expect(view.host.querySelector('.shot-frame')).toBeTruthy();
      expect(view.host.querySelector('iframe.frame')).toBeNull();
    } finally {
      await view.unmount();
    }
  });

  it('в режиме превью не показывает Покажи / Попробуй / Проверь', async () => {
    const view = await mount(lessonFixture(), { inspect: true, hideModeSwitch: true, initialMode: 'show' });
    try {
      expect([...view.host.querySelectorAll('button')].some((node) => node.textContent === 'Покажи')).toBe(false);
      expect([...view.host.querySelectorAll('button')].some((node) => node.textContent === 'Попробуй')).toBe(false);
      expect([...view.host.querySelectorAll('button')].some((node) => node.textContent === 'Проверь')).toBe(false);
      expect(view.host.textContent).toContain('Шаг 1 из 1');
    } finally {
      await view.unmount();
    }
  });
});

describe('bindDocument: флажок', () => {
  it('клик по checkbox переключает состояние и отдаёт checked', () => {
    const html = `<!DOCTYPE html><html><body><input id="agree" type="checkbox" data-hotspot="agree" /></body></html>`;
    const dom = new JSDOM(html, { url: 'https://example.test/' });
    const attempts: Attempt[] = [];
    bindDocument(
      dom.window.document,
      { current: (attempt) => { attempts.push(attempt); } },
      { current: true },
    );
    const input = dom.window.document.querySelector('#agree') as HTMLInputElement;
    input.checked = true;
    input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    expect(attempts[0]).toEqual({ type: 'click', hotspotId: 'agree', checked: true });
    input.checked = false;
    input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    expect(attempts[1]).toEqual({ type: 'click', hotspotId: 'agree', checked: false });
  });
});
