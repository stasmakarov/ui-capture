import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { packHtml } from '../tools/pack/packHtml.ts';
import { exportLessonPackage, openPackage } from '../tools/package/lessonPackage.ts';
import {
  anonymizationStatusOf,
  buildInstruction,
  chooseRenderMode,
  lessonHasAudio,
  parseAutoRenderMatchThreshold,
  DEFAULT_AUTO_RENDER_MATCH_THRESHOLD,
  createState,
  addLocalCalendarDays,
  expectedCheckedOf,
  formatRelativeDate,
  inputDemoValue,
  inputMatchModeOf,
  isSafeAttachmentPath,
  judge,
  lessonHasTaskPanel,
  lessonScorePercent,
  lessonTaskBrief,
  parseLesson,
  parseRelativeDateInput,
  relativeDateExpectedValue,
  relativeDateMatches,
  stepWeightOf,
  reduceLesson,
  instructionForStep,
  instructionIsCustom,
  migrateLesson,
  migrateSelectStep,
  screenshotControlAttempt,
  selectAttempt,
  selectOptionValues,
  selectValueKnown,
  syncInstructionIfDefault,
  type Lesson,
  type LessonStep,
} from './lesson.ts';

function step(partial: Partial<LessonStep> & Pick<LessonStep, 'action' | 'hotspotId'>): LessonStep {
  return {
    id: 'step-1',
    index: 0,
    screenId: 's1',
    expectedValue: '',
    confirm: null,
    nextScreenId: 's2',
    instruction: 'На экране «Главная» нажмите «Найти».',
    hint: '',
    errorText: '',
    ...partial,
  };
}

function lessonWith(steps: LessonStep[]): Lesson {
  return parseLesson({
    schemaVersion: 1,
    id: 'demo',
    title: 'Демо',
    description: 'Проверка',
    sourceSite: 'https://example.test',
    viewport: { width: 1280, height: 800 },
    screens: [
      {
        id: 's1',
        title: 'Главная',
        url: 'https://example.test',
        html: 'screens/s1.html',
        screenshot: 'original/s1.png',
        viewport: { width: 1280, height: 800 },
        hotspots: [
          {
            id: 'field',
            kind: 'input',
            label: 'Поиск',
            selector: '#q',
            box: { x: 10, y: 10, width: 120, height: 32 },
          },
          {
            id: 'go',
            kind: 'button',
            label: 'Найти',
            selector: '#go',
            box: { x: 140, y: 10, width: 80, height: 32 },
          },
        ],
      },
      {
        id: 's2',
        title: 'Результат',
        url: 'https://example.test/r',
        html: 'screens/s2.html',
        screenshot: 'original/s2.png',
        viewport: { width: 1280, height: 800 },
        hotspots: [],
      },
    ],
    steps,
    meta: {
      generatedAt: '2026-10-30T00:00:00.000Z',
      generator: 'test',
      stepCount: steps.length,
      manuallyEditedSteps: 0,
      autoStepRatio: 1,
      fidelity: [],
      warnings: [],
    },
  });
}

describe('judge', () => {
  it('принимает клик по нужному hotspot', () => {
    const current = step({ action: 'click', hotspotId: 'go' });
    expect(judge(current, { type: 'click', hotspotId: 'go' })).toBe('correct');
    expect(judge(current, { type: 'click', hotspotId: 'field' })).toBe('wrong-target');
  });

  it('не считает промежуточный ввод ошибкой и принимает точное значение', () => {
    const current = step({
      action: 'input',
      hotspotId: 'field',
      expectedValue: 'закупка',
      confirm: 'match',
    });
    expect(judge(current, { type: 'input', hotspotId: 'field', value: 'зак', confirm: 'input' })).toBe('ignore');
    expect(judge(current, { type: 'input', hotspotId: 'field', value: 'закупка', confirm: 'input' })).toBe('correct');
  });

  it('для Enter ждёт подтверждения и ругает неверное значение', () => {
    const current = step({
      action: 'input',
      hotspotId: 'field',
      expectedValue: 'Купить молоко',
      confirm: 'enter',
    });
    expect(judge(current, { type: 'input', hotspotId: 'field', value: 'Купить молоко', confirm: 'input' })).toBe('ignore');
    expect(judge(current, { type: 'input', hotspotId: 'field', value: 'молоко', confirm: 'enter' })).toBe('wrong-value');
    expect(judge(current, { type: 'input', hotspotId: 'field', value: 'Купить молоко', confirm: 'enter' })).toBe('correct');
  });

  it('без inputMatchMode сохраняет точное сравнение старых уроков', () => {
    const current = step({
      action: 'input',
      hotspotId: 'field',
      expectedValue: 'закупка',
      confirm: 'match',
    });
    expect(inputMatchModeOf(current)).toBe('exact');
    expect(judge(current, { type: 'input', hotspotId: 'field', value: 'другое', confirm: 'enter' })).toBe('wrong-value');
    expect(judge(current, { type: 'input', hotspotId: 'field', value: 'зак', confirm: 'blur' })).toBe('ignore');
  });

  it('anyNonEmpty принимает любое непустое значение после Enter или blur', () => {
    const current = step({
      action: 'input',
      hotspotId: 'field',
      expectedValue: '',
      confirm: 'match',
      inputMatchMode: 'anyNonEmpty',
    });
    expect(judge(current, { type: 'input', hotspotId: 'field', value: 'черновик', confirm: 'input' })).toBe('ignore');
    expect(judge(current, { type: 'input', hotspotId: 'field', value: '   ', confirm: 'enter' })).toBe('wrong-value');
    expect(judge(current, { type: 'input', hotspotId: 'field', value: ' anything ', confirm: 'enter' })).toBe('correct');
    expect(judge(current, { type: 'input', hotspotId: 'field', value: 'текст', confirm: 'blur' })).toBe('correct');
    expect(inputDemoValue(current)).toBe('Любое значение');
    expect(inputDemoValue({ ...current, expectedValue: 'пример' })).toBe('пример');
  });

  it('anyFile принимает выбранный файл и клик по полю файла', () => {
    const current = step({
      action: 'input',
      hotspotId: 'field',
      expectedValue: '',
      confirm: 'match',
      inputMatchMode: 'anyFile',
    });
    expect(judge(current, { type: 'click', hotspotId: 'field' })).toBe('correct');
    expect(judge(current, { type: 'input', hotspotId: 'field', value: 'акт.pdf', confirm: 'input' })).toBe('correct');
    expect(judge(current, { type: 'input', hotspotId: 'field', value: '', confirm: 'input' })).toBe('ignore');
    expect(judge(current, { type: 'click', hotspotId: 'go' })).toBe('wrong-target');
    expect(inputDemoValue(current)).toBe('Любой файл');
  });
});

describe('lessonTaskBrief', () => {
  it('берёт taskDescription, иначе description', () => {
    expect(lessonTaskBrief({ description: 'Кратко', taskDescription: 'Полный текст задания' })).toBe('Полный текст задания');
    expect(lessonTaskBrief({ description: 'Кратко' })).toBe('Кратко');
    expect(lessonTaskBrief({ description: 'Кратко', taskDescription: '  ' })).toBe('Кратко');
    expect(lessonTaskBrief({ description: '' })).toBe('');
  });
});

describe('weight and scoring', () => {
  it('без weight считает шаг как 1 и совпадает с невзвешенной оценкой', () => {
    const steps = [{}, { weight: 1 }, {}];
    expect(stepWeightOf(steps[0]!)).toBe(1);
    expect(lessonScorePercent(steps, [true, false, true])).toBe(67);
    expect(lessonScorePercent(steps, [true, true, true])).toBe(100);
  });

  it('считает взвешенную долю и безопасно обрабатывает нулевые веса', () => {
    expect(lessonScorePercent([{ weight: 3 }, { weight: 1 }], [true, false])).toBe(75);
    expect(lessonScorePercent([{ weight: 0 }, { weight: 0 }], [true, false])).toBe(50);
    expect(lessonScorePercent([{ weight: 0 }, { weight: 0 }], [true, true])).toBe(100);
    expect(Number.isNaN(lessonScorePercent([{ weight: 0 }], [false]))).toBe(false);
  });
});

describe('checkbox state', () => {
  it('проверяет итоговое состояние флажка и сохраняет старый клик без expectedChecked', () => {
    const boxed = step({ action: 'click', hotspotId: 'go', expectedChecked: true });
    expect(judge(boxed, { type: 'click', hotspotId: 'go', checked: true })).toBe('correct');
    expect(judge(boxed, { type: 'click', hotspotId: 'go', checked: false })).toBe('wrong-value');
    expect(judge(boxed, { type: 'click', hotspotId: 'go' })).toBe('wrong-value');
    const legacy = step({ action: 'click', hotspotId: 'go', expectedValue: 'true' });
    expect(expectedCheckedOf(legacy)).toBe(true);
    expect(judge(legacy, { type: 'click', hotspotId: 'go', checked: true })).toBe('correct');
    const plain = step({ action: 'click', hotspotId: 'go' });
    expect(judge(plain, { type: 'click', hotspotId: 'go' })).toBe('correct');
  });
});

describe('relative dates', () => {
  const now = new Date(2026, 0, 31, 15, 0, 0);

  it('считает дату по локальному календарю с переходом месяца и года', () => {
    expect(formatRelativeDate(addLocalCalendarDays(now, 1))).toBe('01.02.2026');
    expect(formatRelativeDate(addLocalCalendarDays(new Date(2026, 11, 31), 1))).toBe('01.01.2027');
    expect(formatRelativeDate(addLocalCalendarDays(new Date(2024, 1, 28), 1))).toBe('29.02.2024');
    expect(relativeDateExpectedValue({ relativeDateOffsetDays: 0 }, now)).toBe('31.01.2026');
    expect(relativeDateExpectedValue({ relativeDateOffsetDays: 5, relativeDateFormat: 'YYYY-MM-DD' }, now)).toBe('2026-02-05');
    expect(relativeDateExpectedValue({ relativeDateOffsetDays: -1, relativeDateFormat: 'DD.MM.YY' }, now)).toBe('30.01.26');
  });

  it('принимает нормализованный ввод и отвергает невозможные даты', () => {
    const current = step({
      action: 'input',
      hotspotId: 'field',
      expectedValue: '',
      confirm: 'match',
      inputMatchMode: 'relativeDate',
      relativeDateOffsetDays: 1,
    });
    expect(relativeDateMatches(' 01.02.2026 ', current, now)).toBe(true);
    expect(relativeDateMatches('31.01.2026', current, now)).toBe(false);
    expect(parseRelativeDateInput('31.02.2026', 'DD.MM.YYYY')).toBeNull();
    expect(inputDemoValue(current, now)).toBe('01.02.2026');
  });

  it('судья сверяет ввод с вычисленной датой', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 31, 12, 0, 0));
    const current = step({
      action: 'input',
      hotspotId: 'field',
      expectedValue: '',
      confirm: 'match',
      inputMatchMode: 'relativeDate',
      relativeDateOffsetDays: 1,
    });
    expect(judge(current, { type: 'input', hotspotId: 'field', value: '01.02.2026', confirm: 'input' })).toBe('correct');
    expect(judge(current, { type: 'input', hotspotId: 'field', value: '31.01.2026', confirm: 'enter' })).toBe('wrong-value');
    vi.useRealTimers();
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('attachments schema helpers', () => {
  it('принимает безопасный путь и открывает панель задания по вложениям', () => {
    expect(isSafeAttachmentPath('assets/attachments/brief.pdf')).toBe(true);
    expect(isSafeAttachmentPath('assets/attachments/../secret.pdf')).toBe(false);
    expect(isSafeAttachmentPath('../assets/attachments/brief.pdf')).toBe(false);
    expect(isSafeAttachmentPath('screens/s1.html')).toBe(false);
    expect(lessonHasTaskPanel({ description: '', attachments: [{ id: 'a1', name: 'a.pdf', path: 'assets/attachments/a.pdf' }] })).toBe(true);
    expect(lessonHasTaskPanel({ description: '' })).toBe(false);
  });
});

describe('reduceLesson', () => {
  const lesson = lessonWith([
    step({ action: 'click', hotspotId: 'go', id: 'step-1' }),
    step({
      action: 'input',
      hotspotId: 'field',
      id: 'step-2',
      index: 1,
      screenId: 's2',
      expectedValue: '44-ФЗ',
      confirm: 'match',
      nextScreenId: null,
      instruction: 'На экране «Результат» введите «44-ФЗ» в поле «Поиск».',
    }),
  ]);

  it('показывает русскую ошибку и подсказку после двух промахов', () => {
    let state = createState('try');
    state = reduceLesson(lesson, state, { type: 'attempt', attempt: { type: 'click', hotspotId: 'field' } });
    expect(state.stepIndex).toBe(0);
    expect(state.error).toBe('Неверное действие. Посмотрите формулировку шага.');
    expect(state.hint).toBeNull();
    state = reduceLesson(lesson, state, { type: 'attempt', attempt: { type: 'click', hotspotId: 'field' } });
    expect(state.hint).toBe(lesson.steps[0]?.instruction);
    expect(state.mistakes).toBe(2);
  });

  it('в режиме проверки не показывает подсказку и ожидаемое значение', () => {
    let state = createState('test');
    state = reduceLesson(lesson, state, { type: 'attempt', attempt: { type: 'click', hotspotId: 'field' } });
    state = reduceLesson(lesson, state, { type: 'attempt', attempt: { type: 'click', hotspotId: 'field' } });
    expect(state.error).toBe('Неверно.');
    expect(state.hint).toBeNull();
  });

  it('доходит до конца и считает чистые первые попытки', () => {
    let state = createState('try');
    state = reduceLesson(lesson, state, { type: 'attempt', attempt: { type: 'click', hotspotId: 'go' } });
    expect(state.stepIndex).toBe(1);
    state = reduceLesson(lesson, state, {
      type: 'attempt',
      attempt: { type: 'input', hotspotId: 'field', value: 'нет', confirm: 'enter' },
    });
    state = reduceLesson(lesson, state, {
      type: 'attempt',
      attempt: { type: 'input', hotspotId: 'field', value: '44-ФЗ', confirm: 'input' },
    });
    expect(state.status).toBe('done');
    expect(state.firstTryCorrect).toBe(1);
    expect(state.mistakes).toBe(1);
  });
});

describe('syncInstructionIfDefault', () => {
  it('пересобирает инструкцию, если её не правили вручную', () => {
    const current = step({
      action: 'input',
      hotspotId: 'field',
      expectedValue: 'старое',
      confirm: 'match',
      nextScreenId: null,
      instruction: buildInstruction({
        screenTitle: 'Главная',
        action: 'input',
        label: 'Поиск',
        value: 'старое',
        nextTitle: null,
        confirm: 'match',
      }),
    });
    const lesson = lessonWith([current]);
    const result = syncInstructionIfDefault(lesson, current, 'новое');
    expect(result.instructionLocked).toBe(false);
    expect(result.instruction).toContain('«новое»');
  });

  it('не трогает инструкцию, если автор менял текст', () => {
    const current = step({
      action: 'input',
      hotspotId: 'field',
      expectedValue: 'старое',
      confirm: 'match',
      nextScreenId: null,
      instruction: 'Свой текст',
    });
    const result = syncInstructionIfDefault(lessonWith([current]), current, 'новое');
    expect(result.instructionLocked).toBe(true);
    expect(result.instruction).toBe('Свой текст');
  });

  it('считает инструкцию правленной вручную, пока текст не совпадает со сгенерированным', () => {
    const current = step({
      action: 'input',
      hotspotId: 'field',
      expectedValue: 'старое',
      confirm: 'match',
      nextScreenId: null,
      instruction: 'Свой текст',
    });
    const lesson = lessonWith([current]);
    expect(instructionIsCustom(lesson, current)).toBe(true);
    const restored = { ...current, instruction: instructionForStep(lesson, current) };
    expect(instructionIsCustom(lesson, restored)).toBe(false);
  });

  it('считает вариант списка известным по тексту и по value', () => {
    const html = '<select id="kind"><option value="a">А</option><option>б</option><option value="c">&nbsp;В&nbsp;</option></select>';
    expect(selectValueKnown(html, '#kind', 'А')).toBe(true);
    expect(selectValueKnown(html, '#kind', 'a')).toBe(true);
    expect(selectValueKnown(html, '#kind', 'Б')).toBe(false);
    expect(selectValueKnown(html, '#kind', 'б')).toBe(true);
    expect(selectValueKnown(html, '#kind', 'В')).toBe(true);
    expect(selectOptionValues(html, '#kind')).toEqual([
      { value: 'a', text: 'А' },
      { value: 'б', text: 'б' },
      { value: 'c', text: ' В ' },
    ]);
  });
});

describe('scroll экрана', () => {
  it('читает смещение и оставляет старые уроки без поля', () => {
    expect(lessonWith([]).screens[0]?.scroll).toBeUndefined();
    const lesson = parseLesson({
      schemaVersion: 1,
      id: 'demo',
      title: 'Демо',
      description: 'Проверка',
      sourceSite: 'https://example.test',
      viewport: { width: 1280, height: 800 },
      screens: [{
        id: 's1',
        title: 'Главная',
        url: 'https://example.test',
        html: 'screens/s1.html',
        screenshot: 'original/s1.png',
        viewport: { width: 1280, height: 800 },
        hotspots: [],
        scroll: { x: 4, y: 120 },
      }],
      steps: [],
      meta: {},
    });
    expect(lesson.screens[0]?.scroll).toEqual({ x: 4, y: 120 });
    const broken = parseLesson({
      schemaVersion: 1,
      id: 'demo',
      title: 'Демо',
      description: 'Проверка',
      sourceSite: 'https://example.test',
      viewport: { width: 1280, height: 800 },
      screens: [{
        id: 's1',
        title: 'Главная',
        url: 'https://example.test',
        html: 'screens/s1.html',
        screenshot: 'original/s1.png',
        viewport: { width: 1280, height: 800 },
        hotspots: [],
        scroll: { x: 'нет' },
      }],
      steps: [],
      meta: {},
    });
    expect(broken.screens[0]?.scroll).toBeUndefined();
  });
});

describe('buildInstruction', () => {
  it('собирает русскую формулировку шага', () => {
    expect(
      buildInstruction({
        screenTitle: 'Главная',
        action: 'input',
        label: 'Искать в Википедии',
        value: 'извещение о закупке',
        nextTitle: null,
        confirm: 'match',
      }),
    ).toBe('На экране «Главная» введите «извещение о закупке» в поле «Искать в Википедии».');
  });
});

describe('parseAutoRenderMatchThreshold', () => {
  it('по умолчанию возвращает 85', () => {
    expect(parseAutoRenderMatchThreshold(undefined)).toBe(DEFAULT_AUTO_RENDER_MATCH_THRESHOLD);
  });

  it('принимает целое от 0 до 100', () => {
    expect(parseAutoRenderMatchThreshold(0)).toBe(0);
    expect(parseAutoRenderMatchThreshold(100)).toBe(100);
    expect(parseAutoRenderMatchThreshold('72.4')).toBe(72);
  });

  it('отклоняет значения вне диапазона', () => {
    expect(() => parseAutoRenderMatchThreshold(-1)).toThrow(/0 до 100/);
    expect(() => parseAutoRenderMatchThreshold(101)).toThrow(/0 до 100/);
    expect(() => parseAutoRenderMatchThreshold('x')).toThrow(/0 до 100/);
  });
});

describe('chooseRenderMode', () => {
  it('оставляет разметку, если повтор похож на оригинал', () => {
    expect(chooseRenderMode('auto', [0.99, 0.97])).toBe('dom');
  });

  it('переключается на скриншот, если повтор сильно расходится', () => {
    expect(chooseRenderMode('auto', [0.4, 0.5])).toBe('screenshot');
    expect(chooseRenderMode('screenshot', [0.99])).toBe('screenshot');
  });

  it('учитывает настраиваемый порог по среднему сходству', () => {
    expect(chooseRenderMode('auto', [0.86, 0.86], 85)).toBe('dom');
    expect(chooseRenderMode('auto', [0.86, 0.86], 87)).toBe('screenshot');
    expect(chooseRenderMode('auto', [0.8, 0.8], 85)).toBe('screenshot');
  });
});

describe('select: запись и оба режима плеера', () => {
  const recorded = { value: 'fz44', text: '44-ФЗ' };
  const current = step({
    action: 'select',
    hotspotId: 'law',
    expectedValue: 'fz44',
    expectedText: '44-ФЗ',
    nextScreenId: null,
    instruction: 'На экране «Главная» выберите «44-ФЗ» в списке «Закон».',
  });

  it('считает верным выбор, записанный как value и текст, в разметке и на скриншоте', () => {
    for (const mode of ['dom', 'screenshot'] as const) {
      const attempt = mode === 'screenshot'
        ? screenshotControlAttempt({ id: 'law', kind: 'select' }, recorded)
        : selectAttempt('law', recorded);
      expect(attempt.type).toBe('select');
      expect(judge(current, attempt)).toBe('correct');
    }
  });

  it('не принимает клик по списку и чужое value', () => {
    expect(judge(current, { type: 'click', hotspotId: 'law' })).toBe('wrong-target');
    expect(screenshotControlAttempt({ id: 'go', kind: 'button' })).toEqual({ type: 'click', hotspotId: 'go' });
    expect(judge(current, selectAttempt('law', { value: 'fz223', text: '223-ФЗ' }))).toBe('wrong-value');
    expect(judge(current, selectAttempt('law', { value: '44-ФЗ', text: '44-ФЗ' }))).toBe('wrong-value');
  });

  it('для старого урока принимает видимый текст, если value опции другой', () => {
    const legacy = step({ action: 'select', hotspotId: 'law', expectedValue: '44-ФЗ', nextScreenId: null });
    const migrated = migrateLesson(lessonWith([legacy]));
    const stored = migrated.steps[0];
    expect(stored?.expectedText).toBeUndefined();
    expect(stored && judge(stored, selectAttempt('law', recorded))).toBe('correct');
    expect(stored && judge(stored, screenshotControlAttempt({ id: 'law', kind: 'select' }, recorded))).toBe('correct');
    expect(stored && judge(stored, selectAttempt('law', { value: 'fz223', text: '223-ФЗ' }))).toBe('wrong-value');
  });

  it('поднимает старый шаг до value и текста, когда известны опции', () => {
    const upgraded = migrateSelectStep(
      { action: 'select', expectedValue: '44-ФЗ' },
      [{ value: 'fz44', text: '44-ФЗ' }, { value: 'fz223', text: '223-ФЗ' }],
    );
    expect(upgraded).toEqual({ expectedValue: 'fz44', expectedText: '44-ФЗ' });
    const stored = step({ action: 'select', hotspotId: 'law', ...upgraded });
    expect(judge(stored, selectAttempt('law', recorded))).toBe('correct');
    expect(migrateSelectStep({ action: 'select', expectedValue: '44-ФЗ' })).toEqual({ expectedValue: '44-ФЗ' });
    const kept = migrateLesson(lessonWith([step({
      action: 'select',
      hotspotId: 'law',
      expectedValue: 'fz44',
      expectedText: '44-ФЗ',
    })]));
    expect(kept.steps[0]?.expectedValue).toBe('fz44');
    expect(kept.steps[0]?.expectedText).toBe('44-ФЗ');
  });
});

describe('parseLesson', () => {
  it('отклоняет чужую версию схемы', () => {
    expect(() => parseLesson({ schemaVersion: 2 })).toThrow(/версия/);
  });

  it('читает inputMatchMode и taskDescription и оставляет старые уроки без этих полей', () => {
    const stored = lessonWith([
      step({
        action: 'input',
        hotspotId: 'field',
        expectedValue: '',
        confirm: 'match',
        inputMatchMode: 'anyNonEmpty',
      }),
    ]);
    expect(stored.steps[0]?.inputMatchMode).toBe('anyNonEmpty');
    const parsed = parseLesson({
      ...stored,
      taskDescription: 'Соберите пакет документов',
      steps: stored.steps.map((item) => ({ ...item, inputMatchMode: 'anyFile' })),
    });
    expect(parsed.taskDescription).toBe('Соберите пакет документов');
    expect(parsed.steps[0]?.inputMatchMode).toBe('anyFile');
    const legacy = lessonWith([step({ action: 'input', hotspotId: 'field', expectedValue: 'abc', confirm: 'match' })]);
    expect(legacy.steps[0]?.inputMatchMode).toBeUndefined();
    expect(legacy.taskDescription).toBeUndefined();
    expect(() => parseLesson({
      ...legacy,
      steps: [{ ...legacy.steps[0], inputMatchMode: 'regex' }],
    })).toThrow(/inputMatchMode/);
  });

  it('читает weight, expectedChecked, relativeDate и attachments и отвергает опасные пути', () => {
    const stored = lessonWith([
      step({
        action: 'input',
        hotspotId: 'field',
        expectedValue: '',
        confirm: 'match',
        inputMatchMode: 'relativeDate',
        relativeDateOffsetDays: -1,
        relativeDateFormat: 'YYYY-MM-DD',
        weight: 0,
      }),
    ]);
    expect(stored.steps[0]?.weight).toBe(0);
    expect(stored.steps[0]?.relativeDateOffsetDays).toBe(-1);
    const parsed = parseLesson({
      ...stored,
      attachments: [{ id: 'att-1', name: 'Макет.pdf', path: 'assets/attachments/maket.pdf', size: 4 }],
      steps: [{ ...stored.steps[0], expectedChecked: false, action: 'click', expectedValue: 'false' }],
    });
    expect(parsed.attachments?.[0]?.name).toBe('Макет.pdf');
    expect(parsed.steps[0]?.expectedChecked).toBe(false);
    expect(() => parseLesson({
      ...stored,
      steps: [{ ...stored.steps[0], weight: -2 }],
    })).toThrow(/weight/);
    expect(() => parseLesson({
      ...stored,
      attachments: [{ id: 'att-1', name: 'x', path: '../secret.pdf' }],
    })).toThrow(/attachments/);
  });

  it('принимает урок из скриншотов с пустым html и hotspot.options', () => {
    const parsed = parseLesson({
      schemaVersion: 1,
      id: 'shot-lesson',
      title: 'Из скриншотов',
      description: '',
      sourceSite: '',
      viewport: { width: 1920, height: 1080 },
      screens: [{
        id: 's1',
        title: 'Шаг 1',
        url: '',
        html: '',
        screenshot: 'original/s1.png',
        viewport: { width: 1920, height: 1080 },
        hotspots: [{
          id: 'hs-s1-1',
          kind: 'select',
          label: 'Список',
          selector: '',
          box: { x: 100, y: 200, width: 240, height: 32 },
          options: [
            { value: 'a', text: 'Вариант A' },
            { value: 'b', text: 'Вариант B' },
          ],
        }],
      }],
      steps: [{
        id: 'step-1',
        index: 0,
        screenId: 's1',
        action: 'select',
        hotspotId: 'hs-s1-1',
        expectedValue: 'a',
        expectedText: 'Вариант A',
        confirm: null,
        nextScreenId: null,
        instruction: 'Выберите вариант',
        hint: '',
        errorText: '',
      }],
      meta: {
        generatedAt: '2026-12-19T00:00:00.000Z',
        generator: 'studio-screenshots',
        stepCount: 1,
        manuallyEditedSteps: 1,
        autoStepRatio: 0,
        fidelity: [],
        warnings: [],
        defaultRenderMode: 'screenshot',
        sourceKind: 'screenshots',
      },
    });
    expect(parsed.meta.sourceKind).toBe('screenshots');
    expect(parsed.screens[0]?.html).toBe('');
    expect(parsed.screens[0]?.hotspots[0]?.options).toHaveLength(2);
  });

  it('отклоняет неверный sourceKind и битый options', () => {
    const base = {
      schemaVersion: 1,
      id: 'x',
      title: 't',
      description: '',
      sourceSite: '',
      viewport: { width: 800, height: 600 },
      screens: [{
        id: 's1',
        title: 'S',
        url: '',
        html: '',
        screenshot: 'original/s1.png',
        hotspots: [],
        viewport: { width: 800, height: 600 },
      }],
      steps: [],
      meta: {
        generatedAt: '',
        generator: 'test',
        stepCount: 0,
        manuallyEditedSteps: 0,
        autoStepRatio: 0,
        fidelity: [],
        warnings: [],
        defaultRenderMode: 'screenshot',
      },
    };
    expect(() => parseLesson({ ...base, meta: { ...base.meta, sourceKind: 'video' } })).toThrow(/sourceKind/);
    expect(() => parseLesson({
      ...base,
      screens: [{
        ...base.screens[0],
        hotspots: [{
          id: 'hs',
          kind: 'select',
          label: 'L',
          selector: '',
          box: { x: 0, y: 0, width: 10, height: 10 },
          options: [{ value: 'only' }],
        }],
      }],
    })).toThrow();
  });
});

describe('anonymization', () => {
  const screen = {
    id: 's1',
    title: 'Главная',
    url: 'https://example.test',
    html: 'screens/s1.html',
    screenshot: 'original/s1.png',
    viewport: { width: 1280, height: 800 },
    hotspots: [{
      id: 'go',
      kind: 'button' as const,
      label: 'Найти',
      selector: '#go',
      box: { x: 10, y: 10, width: 80, height: 32 },
    }],
  };

  function minimalLesson(extra: Record<string, unknown> = {}) {
    return {
      schemaVersion: 1,
      id: 'demo',
      title: 'Демо',
      description: '',
      sourceSite: 'https://example.test',
      viewport: { width: 1280, height: 800 },
      screens: [screen],
      steps: [{
        id: 'step-1',
        index: 0,
        screenId: 's1',
        action: 'click',
        hotspotId: 'go',
        expectedValue: '',
        confirm: null,
        nextScreenId: null,
        instruction: 'Нажмите.',
        hint: '',
        errorText: '',
      }],
      meta: {
        generatedAt: '2026-12-19T00:00:00.000Z',
        generator: 'test',
        stepCount: 1,
        manuallyEditedSteps: 0,
        autoStepRatio: 1,
        fidelity: [],
        warnings: [],
        defaultRenderMode: 'dom',
      },
      ...extra,
    };
  }

  it('принимает урок без anonymization и статус по умолчанию pending', () => {
    const parsed = migrateLesson(minimalLesson());
    expect(parsed.anonymization).toBeUndefined();
    expect(anonymizationStatusOf(parsed)).toBe('pending');
  });

  it('разбирает anonymization и отклоняет неверный status', () => {
    const parsed = parseLesson(minimalLesson({
      anonymization: {
        status: 'done',
        dictionaryKey: 'course-1',
        replacementsCount: 5,
        screenshotsRerendered: true,
      },
    }));
    expect(parsed.anonymization).toMatchObject({ status: 'done', replacementsCount: 5 });
    expect(anonymizationStatusOf(parsed)).toBe('done');
    expect(() => parseLesson(minimalLesson({ anonymization: { status: 'draft' } }))).toThrow(/anonymization\.status/);
  });

  it('определяет hasAudio по шагам с audio', () => {
    const quiet = parseLesson(minimalLesson());
    expect(lessonHasAudio(quiet)).toBe(false);
    const voiced = parseLesson(minimalLesson({
      steps: [{
        ...minimalLesson().steps[0]!,
        audio: 'audio/step-1.wav',
      }],
    }));
    expect(lessonHasAudio(voiced)).toBe(true);
  });

  it('разбирает derivedFrom и containsSensitiveData', () => {
    const parsed = parseLesson(minimalLesson({
      meta: {
        ...minimalLesson().meta,
        containsSensitiveData: false,
        derivedFrom: { op: 'split', lessonIds: ['source-lesson'] },
      },
    }));
    expect(parsed.meta.containsSensitiveData).toBe(false);
    expect(parsed.meta.derivedFrom).toEqual({ op: 'split', lessonIds: ['source-lesson'] });
    expect(() => parseLesson(minimalLesson({
      meta: { ...minimalLesson().meta, containsSensitiveData: 'yes' },
    }))).toThrow(/containsSensitiveData/);
    expect(() => parseLesson(minimalLesson({
      meta: { ...minimalLesson().meta, derivedFrom: { op: 'join', lessonIds: ['a'] } },
    }))).toThrow(/derivedFrom\.op/);
  });
});

describe('importSource видео', () => {
  const screen = {
    id: 's1',
    title: 'Главная',
    url: '',
    html: '',
    screenshot: 'original/s1.png',
    viewport: { width: 1280, height: 800 },
    hotspots: [],
  };

  function videoLesson(importSource: Record<string, unknown>, extraMeta: Record<string, unknown> = {}) {
    return {
      schemaVersion: 1,
      id: 'video-lesson',
      title: 'Из видео',
      description: '',
      sourceSite: '',
      viewport: { width: 1280, height: 800 },
      screens: [screen],
      steps: [{
        id: 'step-1',
        index: 0,
        screenId: 's1',
        action: 'click',
        hotspotId: 'go',
        expectedValue: '',
        confirm: null,
        nextScreenId: null,
        instruction: 'Нажмите.',
        hint: '',
        errorText: '',
      }],
      meta: {
        generatedAt: '2026-12-19T00:00:00.000Z',
        generator: 'studio-video',
        stepCount: 1,
        manuallyEditedSteps: 0,
        autoStepRatio: 1,
        fidelity: [],
        warnings: [],
        defaultRenderMode: 'screenshot',
        sourceKind: 'screenshots',
        importSource,
        ...extraMeta,
      },
    };
  }

  const validImportSource = {
    kind: 'video',
    fileName: 'часть 1.mkv',
    durationMs: 930000,
    width: 1280,
    height: 720,
    fps: 30,
    range: { startMs: 0, endMs: 930000 },
    crop: { x: 0, y: 40, width: 1280, height: 680 },
    masks: [
      { x: 10, y: 10, width: 200, height: 40, mode: 'fill', color: '#000000' },
      { x: 40, y: 80, width: 120, height: 24, mode: 'blur', startMs: 1000, endMs: 4000 },
    ],
    hasAudio: true,
    frameTimestampsMs: [1500],
  };

  it('разбирает importSource с масками на весь отрезок и с интервалом', () => {
    const parsed = parseLesson(videoLesson(validImportSource, { containsSensitiveData: true }));
    expect(parsed.meta.sourceKind).toBe('screenshots');
    expect(parsed.meta.containsSensitiveData).toBe(true);
    expect(parsed.meta.importSource?.fileName).toBe('часть 1.mkv');
    expect(parsed.meta.importSource?.masks).toEqual(validImportSource.masks);
    expect(parseLesson(videoLesson({ ...validImportSource, fileName: undefined })).meta.importSource?.fileName).toBeUndefined();
  });

  it('отклоняет неверный интервал маски и sourceKind video', () => {
    expect(() => parseLesson(videoLesson({
      ...validImportSource,
      masks: [{ x: 1, y: 1, width: 10, height: 10, mode: 'fill', startMs: 5000, endMs: 1000 }],
    }))).toThrow(/startMs < endMs/);
    expect(() => parseLesson(videoLesson({
      ...validImportSource,
      masks: [{ x: 1, y: 1, width: 10, height: 10, mode: 'blur', startMs: 1000 }],
    }))).toThrow(/startMs и endMs/);
    expect(() => parseLesson({
      ...videoLesson(validImportSource),
      meta: { ...videoLesson(validImportSource).meta, sourceKind: 'video' },
    })).toThrow(/sourceKind/);
  });

  it('вырезает fileName и masks из .lesson.zip и trainer.html', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ui-video-pack-'));
    const lessonDir = path.join(root, 'video-lesson');
    await mkdir(path.join(lessonDir, 'original'), { recursive: true });
    const lesson = videoLesson(validImportSource, { containsSensitiveData: true });
    await writeFile(path.join(lessonDir, 'lesson.json'), JSON.stringify(lesson, null, 2));
    await writeFile(path.join(lessonDir, 'original/s1.png'), Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    ));
    const templatePath = path.join(root, 'template.html');
    await writeFile(templatePath, `<!doctype html><html><body>
<script type="application/json" id="uitrainer-pack">{"catalog":[],"lessons":[]}</script>
</body></html>`);
    try {
      const packed = openPackage(await exportLessonPackage(lessonDir));
      expect(packed.lesson.meta.importSource?.fileName).toBeUndefined();
      expect(packed.lesson.meta.importSource?.masks).toBeUndefined();
      expect(packed.lesson.meta.importSource?.frameTimestampsMs).toEqual([1500]);
      expect(packed.lesson.meta.importSource?.range).toEqual({ startMs: 0, endMs: 930000 });
      const packedJson = new TextDecoder().decode(packed.files.get('lesson.json'));
      expect(packedJson).not.toContain('часть 1.mkv');
      expect(packedJson).not.toContain('"masks"');
      expect(packedJson).not.toContain('"fileName"');

      const outFile = path.join(root, 'trainer.html');
      await packHtml({ lessonsDir: root, outFile, ids: ['video-lesson'], templatePath });
      const html = await readFile(outFile, 'utf8');
      expect(html).not.toContain('часть 1.mkv');
      expect(html).not.toContain('"fileName"');
      expect(html).not.toContain('"masks"');
      expect(html).toContain('"frameTimestampsMs":[1500]');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
