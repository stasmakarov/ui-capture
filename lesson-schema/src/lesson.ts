import { querySelectorPiercing } from '../../shared/frozenDom.ts';

export const LESSON_SCHEMA_VERSION = 1 as const;

/** Порог среднего сходства (0–100 %) для режима `auto`: ниже — скриншоты, иначе DOM. */
export const DEFAULT_AUTO_RENDER_MATCH_THRESHOLD = 85;

export function parseAutoRenderMatchThreshold(value: unknown): number {
  if (value === undefined || value === null || value === '') return DEFAULT_AUTO_RENDER_MATCH_THRESHOLD;
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric < 0 || numeric > 100) {
    throw new Error('Порог сходства для режима auto должен быть числом от 0 до 100');
  }
  return Math.round(numeric);
}

export type StepAction = 'input' | 'click' | 'select' | 'key';
export type ConfirmKind = 'match' | 'enter';
export type InputMatchMode = 'exact' | 'anyNonEmpty' | 'anyFile' | 'relativeDate';
export type RelativeDateFormat = 'DD.MM.YYYY' | 'YYYY-MM-DD' | 'DD.MM.YY';
export type HotspotKind =
  | 'input'
  | 'textarea'
  | 'select'
  | 'button'
  | 'link'
  | 'tab'
  | 'clickable';
export type Mode = 'show' | 'try' | 'test';
export type RenderMode = 'dom' | 'screenshot';

export type Box = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type Hotspot = {
  id: string;
  kind: HotspotKind;
  label: string;
  selector: string;
  box: Box;
  inputType?: string;
  placeholder?: string;
  /** Варианты списка для уроков без HTML (скриншоты). */
  options?: SelectOption[];
};

export type LessonScreen = {
  id: string;
  title: string;
  url: string;
  html: string;
  screenshot: string;
  hotspots: Hotspot[];
  viewport: { width: number; height: number };
  /** Смещение окна при записи. В старых уроках поля нет. */
  scroll?: { x: number; y: number };
};

export type LessonStep = {
  id: string;
  index: number;
  screenId: string;
  action: StepAction;
  hotspotId: string;
  /** Для select — value опции. В старых уроках здесь видимый текст, поля expectedText нет. */
  expectedValue: string;
  /** Видимый текст опции. Есть у select, записанного по контракту value + text. */
  expectedText?: string;
  /**
   * Как проверять ввод. Нет поля — точное совпадение, как в старых уроках.
   * `anyNonEmpty` — любое непустое значение, `anyFile` — любой выбранный файл,
   * `relativeDate` — дата относительно локального календарного дня.
   */
  inputMatchMode?: InputMatchMode;
  /** Смещение относительной даты в днях. Нет поля при relativeDate — 0 (сегодня). */
  relativeDateOffsetDays?: number;
  /** Формат относительной даты. Нет поля — DD.MM.YYYY. */
  relativeDateFormat?: RelativeDateFormat;
  /**
   * Ожидаемое состояние флажка. Нет поля — клик по hotspot, как в старых уроках.
   * Для уже импортированных click-шагов допускается expectedValue `true`/`false`.
   */
  expectedChecked?: boolean;
  confirm: ConfirmKind | null;
  nextScreenId: string | null;
  instruction: string;
  hint: string;
  errorText: string;
  audio?: string;
  narration?: string;
  /** Вес шага при подсчёте оценки. Нет поля — 1. */
  weight?: number;
};

export type ScreenFidelity = {
  screenId: string;
  chosen: 'rrweb' | 'freeze';
  rrwebSimilarity: number | null;
  freezeSimilarity: number | null;
  chosenSimilarity: number;
};

export type LessonSourceKind = 'recording' | 'screenshots';

export type LessonDerivedOp = 'split' | 'merge';

export type LessonDerivedFrom = {
  op: LessonDerivedOp;
  lessonIds: string[];
};

export type LessonImportMaskMode = 'blur' | 'fill';

export type LessonImportMask = {
  x: number;
  y: number;
  width: number;
  height: number;
  mode: LessonImportMaskMode;
  color?: string;
  /** Начало интервала маски. Нет поля вместе с endMs — маска на весь выбранный отрезок. */
  startMs?: number;
  /** Конец интервала маски. Если задан, должно выполняться 0 <= startMs < endMs. */
  endMs?: number;
};

export type LessonImportSource = {
  kind: 'video';
  /** Только имя файла, без пути. В экспортированном пакете поле вырезается. */
  fileName?: string;
  durationMs: number;
  width: number;
  height: number;
  fps: number;
  range: { startMs: number; endMs: number };
  crop?: { x: number; y: number; width: number; height: number };
  masks?: LessonImportMask[];
  hasAudio: boolean;
  /** Таймкоды кадров по порядку экранов. */
  frameTimestampsMs: number[];
};

export type AnonymizationStatus = 'pending' | 'done' | 'not_needed';

export type LessonAnonymization = {
  status: AnonymizationStatus;
  /** ISO-8601 дата последнего применения обезличивания или подтверждения отсутствия данных. */
  updatedAt?: string;
  /** Идентификатор словаря курса (courseId или '_uncategorized'), использованного при обезличивании. */
  dictionaryKey?: string;
  /** Количество применённых правил замены (информативно, без самих значений). */
  replacementsCount?: number;
  /** Были ли перерисованы original/sN.png из обезличенного HTML. */
  screenshotsRerendered?: boolean;
};

export type LessonLegacyMeta = {
  site: string;
  db: string;
  quizId: number | string;
  scenarioId: number | string | null;
};

export type LessonMeta = {
  generatedAt: string;
  generator: string;
  stepCount: number;
  manuallyEditedSteps: number;
  autoStepRatio: number;
  fidelity: ScreenFidelity[];
  warnings: string[];
  defaultRenderMode: 'dom' | 'screenshot';
  /** Порог среднего сходства экранов (0–100 %) при сборке в режиме auto. */
  autoRenderMatchThreshold?: number;
  /** Источник урока. Отсутствие поля — запись в браузере (`recording`). */
  sourceKind?: LessonSourceKind;
  /** Курс, к которому привязан урок в студии. */
  courseId?: string;
  /** Признак конфиденциальных данных. Отсутствие поля считается «не задано». */
  containsSensitiveData?: boolean;
  /** Порог прохождения урока, 0–100 %. */
  passThresholdPercent?: number;
  /** Происхождение урока из видео. */
  importSource?: LessonImportSource;
  /** Урок получен разрезкой или склейкой. */
  derivedFrom?: LessonDerivedFrom;
  /** Происхождение урока из дампа legacy-тренажёра. */
  legacy?: LessonLegacyMeta;
};

export type LessonAttachment = {
  id: string;
  name: string;
  path: string;
  mimeType?: string;
  size?: number;
};

export type Lesson = {
  schemaVersion: typeof LESSON_SCHEMA_VERSION;
  id: string;
  title: string;
  description: string;
  /** Полный текст задания для панели «Моё задание». Нет поля — плеер показывает description. */
  taskDescription?: string;
  /** Справочные файлы урока. Пути относительно корня урока, внутри assets/attachments/. */
  attachments?: LessonAttachment[];
  sourceSite: string;
  viewport: { width: number; height: number };
  screens: LessonScreen[];
  steps: LessonStep[];
  meta: LessonMeta;
  anonymization?: LessonAnonymization;
};

export type Attempt =
  | { type: 'click'; hotspotId: string; checked?: boolean }
  | { type: 'input'; hotspotId: string; value: string; confirm: 'enter' | 'input' | 'blur' }
  | { type: 'select'; hotspotId: string; value: string; text?: string };

export type Verdict = 'correct' | 'wrong-target' | 'wrong-value' | 'ignore';

export type RuntimeState = {
  mode: Mode;
  stepIndex: number;
  wrongOnStep: number;
  mistakes: number;
  firstTryCorrect: number;
  status: 'play' | 'done';
  error: string | null;
  hint: string | null;
};

export type RuntimeEvent =
  | { type: 'attempt'; attempt: Attempt }
  | { type: 'show-advance' };

const HOTSPOT_KINDS = new Set<HotspotKind>([
  'input',
  'textarea',
  'select',
  'button',
  'link',
  'tab',
  'clickable',
]);
const STEP_ACTIONS = new Set<StepAction>(['input', 'click', 'select', 'key']);
const INPUT_MATCH_MODES = new Set<InputMatchMode>(['exact', 'anyNonEmpty', 'anyFile', 'relativeDate']);
const RELATIVE_DATE_FORMATS = new Set<RelativeDateFormat>(['DD.MM.YYYY', 'YYYY-MM-DD', 'DD.MM.YY']);
const DEFAULT_RELATIVE_DATE_FORMAT: RelativeDateFormat = 'DD.MM.YYYY';
const ATTACHMENT_PATH_PREFIX = 'assets/attachments/';
const LESSON_SOURCE_KINDS = new Set<LessonSourceKind>(['recording', 'screenshots']);
const LESSON_DERIVED_OPS = new Set<LessonDerivedOp>(['split', 'merge']);
const ANONYMIZATION_STATUSES = new Set<AnonymizationStatus>(['pending', 'done', 'not_needed']);

/** Статус обезличивания для каталога: отсутствие поля в lesson.json — «Не обезличен». */
export function anonymizationStatusOf(lesson: Pick<Lesson, 'anonymization'>): AnonymizationStatus {
  return lesson.anonymization?.status ?? 'pending';
}

export function lessonHasAudio(lesson: Pick<Lesson, 'steps'>): boolean {
  return lesson.steps.some((step) => typeof step.audio === 'string' && step.audio.length > 0);
}

export function normalizeText(value: string): string {
  return value.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Режим проверки ввода. Старые шаги без поля ведут себя как exact. */
export function inputMatchModeOf(step: Pick<LessonStep, 'inputMatchMode'>): InputMatchMode {
  return step.inputMatchMode ?? 'exact';
}

/** Вес шага. Нет поля — 1. */
export function stepWeightOf(step: Pick<LessonStep, 'weight'>): number {
  return typeof step.weight === 'number' && Number.isFinite(step.weight) && step.weight >= 0 ? step.weight : 1;
}

/**
 * Оценка Test/Try: сумма весов шагов с первой попытки / сумма всех весов * 100.
 * Если все веса 0, берётся обычная доля шагов без NaN.
 */
export function lessonScorePercent(
  steps: Array<Pick<LessonStep, 'weight'>>,
  firstTryPassed: boolean[],
): number {
  if (steps.length === 0) return 100;
  let totalWeight = 0;
  let passedWeight = 0;
  for (let index = 0; index < steps.length; index += 1) {
    const weight = stepWeightOf(steps[index]!);
    totalWeight += weight;
    if (firstTryPassed[index]) passedWeight += weight;
  }
  if (totalWeight === 0) {
    const passedCount = firstTryPassed.filter(Boolean).length;
    return Math.round((passedCount / steps.length) * 100);
  }
  return Math.round((passedWeight / totalWeight) * 100);
}

export function relativeDateFormatOf(step: Pick<LessonStep, 'relativeDateFormat'>): RelativeDateFormat {
  return step.relativeDateFormat && RELATIVE_DATE_FORMATS.has(step.relativeDateFormat)
    ? step.relativeDateFormat
    : DEFAULT_RELATIVE_DATE_FORMAT;
}

export function relativeDateOffsetDaysOf(step: Pick<LessonStep, 'relativeDateOffsetDays'>): number {
  return typeof step.relativeDateOffsetDays === 'number' && Number.isInteger(step.relativeDateOffsetDays)
    ? step.relativeDateOffsetDays
    : 0;
}

/** Календарная дата в локальной зоне: год/месяц/день без UTC-сдвига. */
export function addLocalCalendarDays(base: Date, days: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatRelativeDate(date: Date, format: RelativeDateFormat = DEFAULT_RELATIVE_DATE_FORMAT): string {
  const day = pad2(date.getDate());
  const month = pad2(date.getMonth() + 1);
  const year = String(date.getFullYear());
  if (format === 'YYYY-MM-DD') return `${year}-${month}-${day}`;
  if (format === 'DD.MM.YY') return `${day}.${month}.${year.slice(-2)}`;
  return `${day}.${month}.${year}`;
}

export function relativeDateExpectedValue(
  step: Pick<LessonStep, 'relativeDateOffsetDays' | 'relativeDateFormat'>,
  now: Date = new Date(),
): string {
  return formatRelativeDate(addLocalCalendarDays(now, relativeDateOffsetDaysOf(step)), relativeDateFormatOf(step));
}

function calendarDate(year: number, month: number, day: number): Date | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

export function parseRelativeDateInput(value: string, format: RelativeDateFormat): Date | null {
  const text = normalizeText(value);
  if (format === 'YYYY-MM-DD') {
    const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    return calendarDate(Number(match[1]), Number(match[2]), Number(match[3]));
  }
  if (format === 'DD.MM.YY') {
    const match = text.match(/^(\d{2})\.(\d{2})\.(\d{2})$/);
    if (!match) return null;
    return calendarDate(2000 + Number(match[3]), Number(match[2]), Number(match[1]));
  }
  const match = text.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!match) return null;
  return calendarDate(Number(match[3]), Number(match[2]), Number(match[1]));
}

export function relativeDateMatches(
  input: string,
  step: Pick<LessonStep, 'relativeDateOffsetDays' | 'relativeDateFormat'>,
  now: Date = new Date(),
): boolean {
  const format = relativeDateFormatOf(step);
  const expected = relativeDateExpectedValue(step, now);
  if (normalizeText(input) === expected) return true;
  const parsed = parseRelativeDateInput(input, format);
  return parsed !== null && formatRelativeDate(parsed, format) === expected;
}

/**
 * Ожидаемое состояние флажка. Явное поле важнее.
 * Старые click-шаги с expectedValue true/false тоже считаются проверкой флажка.
 */
export function expectedCheckedOf(
  step: Pick<LessonStep, 'action' | 'expectedChecked' | 'expectedValue'>,
): boolean | undefined {
  if (typeof step.expectedChecked === 'boolean') return step.expectedChecked;
  if (step.action !== 'click') return undefined;
  const raw = step.expectedValue.trim().toLowerCase();
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return undefined;
}

export function checkboxActionLabel(expectedChecked: boolean): string {
  return expectedChecked ? 'Отметить флажок' : 'Снять флажок';
}

/** Текст для показа в режиме «Покажи» и для необязательного примера автора. */
export function inputDemoValue(
  step: Pick<LessonStep, 'action' | 'expectedValue' | 'expectedText' | 'inputMatchMode' | 'relativeDateOffsetDays' | 'relativeDateFormat'>,
  now: Date = new Date(),
): string {
  const mode = inputMatchModeOf(step);
  const provided = (step.expectedText ?? '').trim() || step.expectedValue.trim();
  if (mode === 'anyNonEmpty') return provided || 'Любое значение';
  if (mode === 'anyFile') return provided || 'Любой файл';
  if (mode === 'relativeDate') return relativeDateExpectedValue(step, now);
  return step.expectedValue;
}

/** Значение, которое попадает в сгенерированную инструкцию шага. */
export function inputInstructionValue(
  step: Pick<LessonStep, 'action' | 'expectedValue' | 'expectedText' | 'inputMatchMode' | 'relativeDateOffsetDays' | 'relativeDateFormat' | 'expectedChecked'>,
  now: Date = new Date(),
): string {
  if (step.action === 'select') return selectDisplayValue(step);
  const checked = expectedCheckedOf(step);
  if (checked !== undefined) return checkboxActionLabel(checked);
  const mode = inputMatchModeOf(step);
  if (mode === 'anyNonEmpty') return 'любое непустое значение';
  if (mode === 'anyFile') return 'любой файл';
  if (mode === 'relativeDate') return relativeDateExpectedValue(step, now);
  return selectDisplayValue(step);
}

/** Текст панели «Моё задание»: своё поле урока, иначе краткое описание. */
export function lessonTaskBrief(lesson: Pick<Lesson, 'taskDescription' | 'description'>): string {
  const custom = lesson.taskDescription?.trim() ?? '';
  if (custom) return custom;
  return lesson.description.trim();
}

export function lessonAttachmentsOf(lesson: Pick<Lesson, 'attachments'>): LessonAttachment[] {
  return lesson.attachments ?? [];
}

/** Панель «Моё задание» нужна, если есть текст задания или вложения. */
export function lessonHasTaskPanel(lesson: Pick<Lesson, 'taskDescription' | 'description' | 'attachments'>): boolean {
  return lessonTaskBrief(lesson).length > 0 || lessonAttachmentsOf(lesson).length > 0;
}

export function isSafeAttachmentPath(relativePath: string): boolean {
  if (!relativePath || relativePath.includes('\\') || relativePath.includes('\0') || relativePath.includes('://')) {
    return false;
  }
  if (relativePath.startsWith('/') || relativePath.includes('?') || relativePath.includes('#')) return false;
  const parts = relativePath.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return false;
  return relativePath.startsWith(ATTACHMENT_PATH_PREFIX) && parts.length >= 3;
}

export function buildInstruction(input: {
  screenTitle: string;
  action: StepAction;
  label: string;
  value: string;
  nextTitle: string | null;
  confirm: ConfirmKind | null;
}): string {
  const place = `На экране «${input.screenTitle}»`;
  const next = input.nextTitle ? ` Откроется экран «${input.nextTitle}».` : '';
  if (input.action === 'input') {
    const how = input.confirm === 'enter' ? ' и нажмите Enter' : '';
    if (input.value === 'любое непустое значение') {
      return `${place} введите любое непустое значение в поле «${input.label}»${how}.${next}`;
    }
    if (input.value === 'любой файл') {
      return `${place} выберите любой файл в поле «${input.label}».${next}`;
    }
    return `${place} введите «${input.value}» в поле «${input.label}»${how}.${next}`;
  }
  if (input.action === 'select') {
    return `${place} выберите «${input.value}» в списке «${input.label}».${next}`;
  }
  if (input.action === 'key') {
    return `${place} нажмите клавишу ${input.value} в поле «${input.label}».${next}`;
  }
  if (input.value === 'Отметить флажок' || input.value === 'Снять флажок') {
    return `${place} ${input.value.toLowerCase()} «${input.label}».${next}`;
  }
  return `${place} нажмите «${input.label}».${next}`;
}

/** Подпись шага select для инструкции: видимый текст, иначе то, что лежит в старом уроке. */
export function selectDisplayValue(step: Pick<LessonStep, 'action' | 'expectedValue' | 'expectedText'>): string {
  if (step.action === 'select' && step.expectedText) return step.expectedText;
  return step.expectedValue;
}

export function instructionForStep(lesson: Lesson, step: LessonStep, value = inputInstructionValue(step)): string {
  const screen = lesson.screens.find((item) => item.id === step.screenId);
  const next = step.nextScreenId ? lesson.screens.find((item) => item.id === step.nextScreenId) : undefined;
  const hotspot = screen?.hotspots.find((item) => item.id === step.hotspotId);
  return buildInstruction({
    screenTitle: screen?.title ?? '',
    action: step.action,
    label: hotspot?.label ?? '',
    value,
    nextTitle: next?.title ?? null,
    confirm: step.confirm,
  });
}

export function instructionIsCustom(lesson: Lesson, step: LessonStep): boolean {
  return step.instruction !== instructionForStep(lesson, step);
}

/** Если автор не правил инструкцию вручную — пересобрать под новое expectedValue. */
export function syncInstructionIfDefault(lesson: Lesson, step: LessonStep, nextValue: string): {
  instruction: string;
  instructionLocked: boolean;
} {
  if (instructionIsCustom(lesson, step)) {
    return { instruction: step.instruction, instructionLocked: true };
  }
  return { instruction: instructionForStep(lesson, step, nextValue), instructionLocked: false };
}

export type SelectOption = { value: string; text: string };

function readSelectOption(value: unknown): SelectOption {
  if (!isRecord(value)) throw new Error('Элемент options задан неверно');
  return { value: readString(value, 'value'), text: readString(value, 'text') };
}

export function selectOptionValues(html: string, selector: string): SelectOption[] {
  const inner = selectInnerHtml(html, selector);
  return [...inner.matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)].map((item) => {
    const rawValue = item[1]?.match(/\bvalue\s*=\s*["']([^"']*)["']/i)?.[1];
    const text = decodeEntities((item[2] ?? '').replace(/<[^>]+>/g, ''));
    const value = rawValue !== undefined ? decodeEntities(rawValue) : text;
    return { value, text };
  }).filter((item) => item.text !== '' || item.value !== '');
}

export function selectValueKnown(html: string, selector: string, expected: string): boolean {
  const needle = normalizeText(expected);
  if (!needle) return false;
  return selectOptionValues(html, selector).some(
    (option) => normalizeText(option.text) === needle || normalizeText(option.value) === needle,
  );
}

export function matchSelectOption(options: SelectOption[], typed: string): SelectOption | undefined {
  const needle = normalizeText(typed);
  if (!needle) return undefined;
  return options.find((option) => normalizeText(option.value) === needle)
    ?? options.find((option) => normalizeText(option.text) === needle);
}

/**
 * Запись select хранит value опции и видимый текст.
 * У старого capture поля text нет: в value лежит видимый текст, expectedText не ставим.
 */
export function selectExpectationFromRecording(recorded: { value: string; text?: string }): {
  expectedValue: string;
  expectedText?: string;
} {
  if (typeof recorded.text !== 'string') return { expectedValue: recorded.value };
  return { expectedValue: recorded.value, expectedText: recorded.text.trim() };
}

/** Попытка выбора. Разметка и скриншот шлют одно и то же: тип select, value и текст. */
export function selectAttempt(
  hotspotId: string,
  choice: { value: string; text?: string },
): Extract<Attempt, { type: 'select' }> {
  return {
    type: 'select',
    hotspotId,
    value: choice.value,
    text: typeof choice.text === 'string' ? choice.text.trim() : '',
  };
}

/** Скриншотный hotspot: список отправляет select, остальные элементы — click. */
export function screenshotControlAttempt(
  hotspot: { id: string; kind: HotspotKind },
  choice?: { value: string; text?: string },
): Attempt {
  if (hotspot.kind === 'select') return selectAttempt(hotspot.id, choice ?? { value: '', text: '' });
  return { type: 'click', hotspotId: hotspot.id };
}

/**
 * Старый шаг select хранит видимый текст в expectedValue и не имеет expectedText.
 * Если известны опции экрана, поднимаем шаг до пары value + text.
 * Без опций оставляем как есть: судья примет и value, и текст.
 */
export function migrateSelectStep(
  step: Pick<LessonStep, 'action' | 'expectedValue' | 'expectedText'>,
  options: SelectOption[] = [],
): { expectedValue: string; expectedText?: string } {
  if (step.action !== 'select' || typeof step.expectedText === 'string') {
    return typeof step.expectedText === 'string'
      ? { expectedValue: step.expectedValue, expectedText: step.expectedText }
      : { expectedValue: step.expectedValue };
  }
  const resolved = matchSelectOption(options, step.expectedValue);
  if (!resolved) return { expectedValue: step.expectedValue };
  return { expectedValue: resolved.value, expectedText: resolved.text };
}

function selectMatches(step: LessonStep, attempt: { value: string; text?: string }): boolean {
  const attemptValue = normalizeText(attempt.value);
  const attemptText = normalizeText(attempt.text ?? '');
  if (typeof step.expectedText === 'string') {
    return attemptValue === normalizeText(step.expectedValue);
  }
  const legacy = normalizeText(step.expectedValue);
  if (!legacy) return false;
  return attemptValue === legacy || attemptText === legacy;
}

function decodeEntities(value: string): string {
  return value
    .replace(/\u00a0/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');
}

function selectInnerHtml(html: string, selector: string): string {
  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const node = querySelectorPiercing(doc, selector);
      if (node) return node.innerHTML;
    } catch {
      /* разбор как текст */
    }
  }
  const id = selector.startsWith('#') ? selector.slice(1) : '';
  if (!id) return '';
  const match = html.match(new RegExp(`<select\\b[^>]*\\bid\\s*=\\s*["']${id.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')}["'][^>]*>([\\s\\S]*?)</select>`, 'i'));
  return match?.[1] ?? '';
}

export function judge(step: LessonStep, attempt: Attempt): Verdict {
  if (attempt.hotspotId !== step.hotspotId) {
    if (attempt.type === 'input' && attempt.confirm === 'input') return 'ignore';
    return 'wrong-target';
  }
  if (step.action === 'click') {
    if (attempt.type !== 'click') return 'wrong-target';
    const expectedChecked = expectedCheckedOf(step);
    if (expectedChecked === undefined) return 'correct';
    if (typeof attempt.checked !== 'boolean') return 'wrong-value';
    return attempt.checked === expectedChecked ? 'correct' : 'wrong-value';
  }
  const matchMode = inputMatchModeOf(step);
  if (step.action === 'input' && matchMode === 'anyFile') {
    if (attempt.type === 'click') return 'correct';
    if (attempt.type !== 'input') return 'wrong-target';
    return normalizeText(attempt.value) ? 'correct' : 'ignore';
  }
  if (step.action === 'input' && matchMode === 'anyNonEmpty') {
    if (attempt.type === 'click') return 'wrong-target';
    if (attempt.type !== 'input') return 'wrong-target';
    if (attempt.confirm === 'input') return 'ignore';
    return normalizeText(attempt.value) ? 'correct' : 'wrong-value';
  }
  if (step.action === 'input' && matchMode === 'relativeDate') {
    if (attempt.type === 'click') return 'wrong-target';
    if (attempt.type !== 'input') return 'wrong-target';
    const matches = relativeDateMatches(attempt.value, step);
    if (step.confirm === 'enter') {
      if (attempt.confirm !== 'enter') return 'ignore';
      return matches ? 'correct' : 'wrong-value';
    }
    if (!matches) return attempt.confirm === 'enter' || attempt.confirm === 'blur' ? 'wrong-value' : 'ignore';
    return 'correct';
  }
  if (step.action === 'select') {
    if (attempt.type !== 'select') return 'wrong-target';
    return selectMatches(step, attempt) ? 'correct' : 'wrong-value';
  }
  if (step.action === 'key') {
    if (attempt.type === 'input' && attempt.confirm === 'enter' && step.expectedValue === 'Enter') return 'correct';
    return 'wrong-value';
  }
  if (attempt.type === 'click') return 'wrong-target';
  if (attempt.type !== 'input') return 'wrong-target';
  const matches = normalizeText(attempt.value) === normalizeText(step.expectedValue);
  if (step.confirm === 'enter') {
    if (attempt.confirm !== 'enter') return 'ignore';
    return matches ? 'correct' : 'wrong-value';
  }
  if (!matches) return attempt.confirm === 'enter' ? 'wrong-value' : 'ignore';
  return 'correct';
}

export function errorFor(
  step: LessonStep,
  verdict: 'wrong-target' | 'wrong-value',
  mode: Mode,
  label: string,
): string {
  if (mode === 'test') return 'Неверно.';
  if (step.errorText.trim()) return step.errorText.trim();
  if (verdict === 'wrong-value') {
    return `Неверное значение в поле «${label}». Проверьте ввод.`;
  }
  if (step.action === 'input') {
    return `Сначала введите значение в поле «${label}».`;
  }
  return 'Неверное действие. Посмотрите формулировку шага.';
}

export function hintFor(step: LessonStep, wrongOnStep: number, mode: Mode): string | null {
  if (mode !== 'try' || wrongOnStep < 2) return null;
  return step.hint.trim() || step.instruction;
}

export function createState(mode: Mode): RuntimeState {
  return {
    mode,
    stepIndex: 0,
    wrongOnStep: 0,
    mistakes: 0,
    firstTryCorrect: 0,
    status: 'play',
    error: null,
    hint: null,
  };
}

export function reduceLesson(lesson: Lesson, state: RuntimeState, event: RuntimeEvent): RuntimeState {
  if (state.status === 'done') return state;
  const step = lesson.steps[state.stepIndex];
  if (!step) return { ...state, status: 'done' };

  if (event.type === 'show-advance') {
    if (state.mode !== 'show') return state;
    const last = state.stepIndex >= lesson.steps.length - 1;
    return {
      ...state,
      stepIndex: last ? state.stepIndex : state.stepIndex + 1,
      status: last ? 'done' : 'play',
      wrongOnStep: 0,
      error: null,
      hint: null,
      firstTryCorrect: state.firstTryCorrect + 1,
    };
  }

  if (state.mode === 'show') return state;
  const verdict = judge(step, event.attempt);
  if (verdict === 'ignore') return state;
  if (verdict === 'correct') {
    const last = state.stepIndex >= lesson.steps.length - 1;
    const clean = state.wrongOnStep === 0;
    return {
      ...state,
      stepIndex: last ? state.stepIndex : state.stepIndex + 1,
      status: last ? 'done' : 'play',
      wrongOnStep: 0,
      mistakes: state.mistakes,
      firstTryCorrect: state.firstTryCorrect + (clean ? 1 : 0),
      error: null,
      hint: null,
    };
  }
  const wrongOnStep = state.wrongOnStep + 1;
  const hotspot = hotspotById(lesson, step.screenId, step.hotspotId);
  return {
    ...state,
    wrongOnStep,
    mistakes: state.mistakes + 1,
    error: errorFor(step, verdict, state.mode, hotspot?.label || 'поле'),
    hint: hintFor(step, wrongOnStep, state.mode),
  };
}

export function screenById(lesson: Lesson, screenId: string): LessonScreen | undefined {
  return lesson.screens.find((screen) => screen.id === screenId);
}

export function hotspotById(lesson: Lesson, screenId: string, hotspotId: string): Hotspot | undefined {
  return screenById(lesson, screenId)?.hotspots.find((hotspot) => hotspot.id === hotspotId);
}

export function currentScreen(lesson: Lesson, state: RuntimeState): LessonScreen | undefined {
  const step = lesson.steps[state.stepIndex];
  if (!step) return lesson.screens[lesson.screens.length - 1];
  if (state.status === 'done') {
    return screenById(lesson, step.nextScreenId || step.screenId) ?? screenById(lesson, step.screenId);
  }
  return screenById(lesson, step.screenId);
}

function readScroll(value: unknown): { x: number; y: number } | undefined {
  if (!isRecord(value)) return undefined;
  if (typeof value.x !== 'number' || typeof value.y !== 'number') return undefined;
  if (!Number.isFinite(value.x) || !Number.isFinite(value.y)) return undefined;
  return { x: value.x, y: value.y };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  if (typeof value !== 'string') throw new Error(`Поле «${key}» должно быть строкой`);
  return value;
}

function readInputMatchMode(value: unknown, index: number): InputMatchMode | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !INPUT_MATCH_MODES.has(value as InputMatchMode)) {
    throw new Error(`Поле inputMatchMode в шаге ${index + 1} задано неверно`);
  }
  return value as InputMatchMode;
}

function readRelativeDateFormat(value: unknown, index: number): RelativeDateFormat | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !RELATIVE_DATE_FORMATS.has(value as RelativeDateFormat)) {
    throw new Error(`Поле relativeDateFormat в шаге ${index + 1} задано неверно`);
  }
  return value as RelativeDateFormat;
}

function readRelativeDateOffsetDays(value: unknown, index: number): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new Error(`Поле relativeDateOffsetDays в шаге ${index + 1} должно быть целым числом`);
  }
  return value;
}

function readStepWeight(value: unknown, index: number): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`Поле weight в шаге ${index + 1} должно быть неотрицательным числом`);
  }
  return value;
}

function readExpectedChecked(value: unknown, index: number): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') {
    throw new Error(`Поле expectedChecked в шаге ${index + 1} должно быть boolean`);
  }
  return value;
}

function readAttachment(value: unknown, index: number): LessonAttachment {
  if (!isRecord(value)) throw new Error(`Вложение ${index + 1} задано неверно`);
  const path = readString(value, 'path');
  if (!isSafeAttachmentPath(path)) {
    throw new Error(`Путь вложения ${index + 1} должен быть внутри assets/attachments/ без выхода из каталога`);
  }
  const attachment: LessonAttachment = {
    id: readString(value, 'id'),
    name: readString(value, 'name'),
    path,
  };
  if (!attachment.id.trim() || !attachment.name.trim()) {
    throw new Error(`Вложение ${index + 1} должно содержать непустые id и name`);
  }
  if (value.mimeType !== undefined) {
    if (typeof value.mimeType !== 'string') throw new Error(`Поле mimeType вложения ${index + 1} должно быть строкой`);
    attachment.mimeType = value.mimeType;
  }
  if (value.size !== undefined) {
    if (typeof value.size !== 'number' || !Number.isFinite(value.size) || value.size < 0) {
      throw new Error(`Поле size вложения ${index + 1} должно быть неотрицательным числом`);
    }
    attachment.size = value.size;
  }
  return attachment;
}

function readAttachments(value: unknown): LessonAttachment[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error('Поле attachments должно быть массивом');
  return value.map((item, index) => readAttachment(item, index));
}

function readBox(value: unknown): Box {
  if (!isRecord(value)) throw new Error('Рамка hotspot задана неверно');
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    if (typeof value[key] !== 'number' || Number.isNaN(value[key])) {
      throw new Error(`Координата «${key}» должна быть числом`);
    }
  }
  return { x: value.x as number, y: value.y as number, width: value.width as number, height: value.height as number };
}

function readHotspot(value: unknown): Hotspot {
  if (!isRecord(value)) throw new Error('Hotspot задан неверно');
  const kind = value.kind;
  if (typeof kind !== 'string' || !HOTSPOT_KINDS.has(kind as HotspotKind)) {
    throw new Error('Неизвестный тип hotspot');
  }
  const hotspot: Hotspot = {
    id: readString(value, 'id'),
    kind: kind as HotspotKind,
    label: readString(value, 'label'),
    selector: readString(value, 'selector'),
    box: readBox(value.box),
  };
  if (typeof value.inputType === 'string') hotspot.inputType = value.inputType;
  if (typeof value.placeholder === 'string') hotspot.placeholder = value.placeholder;
  if (value.options !== undefined) {
    if (!Array.isArray(value.options)) throw new Error('Поле options hotspot должно быть массивом');
    hotspot.options = value.options.map((item) => readSelectOption(item));
  }
  return hotspot;
}

function readFiniteNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${label} должно быть числом`);
  }
  return value;
}

function readNonNegativeNumber(value: unknown, label: string): number {
  const numeric = readFiniteNumber(value, label);
  if (numeric < 0) throw new Error(`${label} не может быть отрицательным`);
  return numeric;
}

function readBoxLike(value: unknown, label: string): { x: number; y: number; width: number; height: number } {
  if (!isRecord(value)) throw new Error(`${label} задан неверно`);
  return {
    x: readFiniteNumber(value.x, `${label}.x`),
    y: readFiniteNumber(value.y, `${label}.y`),
    width: readFiniteNumber(value.width, `${label}.width`),
    height: readFiniteNumber(value.height, `${label}.height`),
  };
}

const IMPORT_MASK_MODES = new Set<LessonImportMaskMode>(['blur', 'fill']);

function readTimeInterval(
  startValue: unknown,
  endValue: unknown,
  label: string,
): { startMs: number; endMs: number } {
  const startMs = readNonNegativeNumber(startValue, `${label}.startMs`);
  const endMs = readNonNegativeNumber(endValue, `${label}.endMs`);
  if (!(startMs < endMs)) throw new Error(`${label}: нужно 0 <= startMs < endMs`);
  return { startMs, endMs };
}

function readImportMask(value: unknown, index: number): LessonImportMask {
  const label = `meta.importSource.masks[${index}]`;
  const box = readBoxLike(value, label);
  if (!isRecord(value)) throw new Error(`${label} задан неверно`);
  const mode = value.mode ?? value.style;
  if (typeof mode !== 'string' || !IMPORT_MASK_MODES.has(mode as LessonImportMaskMode)) {
    throw new Error(`${label}.mode должен быть blur или fill`);
  }
  const mask: LessonImportMask = { ...box, mode: mode as LessonImportMaskMode };
  if (value.color !== undefined) {
    if (typeof value.color !== 'string') throw new Error(`${label}.color должен быть строкой`);
    mask.color = value.color;
  }
  const hasStart = value.startMs !== undefined;
  const hasEnd = value.endMs !== undefined;
  if (hasStart !== hasEnd) {
    throw new Error(`${label}: startMs и endMs задаются вместе`);
  }
  if (hasStart && hasEnd) {
    const interval = readTimeInterval(value.startMs, value.endMs, label);
    mask.startMs = interval.startMs;
    mask.endMs = interval.endMs;
  }
  return mask;
}

function readImportSource(value: unknown): LessonImportSource {
  if (!isRecord(value)) throw new Error('meta.importSource задан неверно');
  if (value.kind !== 'video') throw new Error('meta.importSource.kind должен быть video');
  if (!isRecord(value.range)) throw new Error('meta.importSource.range задан неверно');
  if (!Array.isArray(value.frameTimestampsMs)) throw new Error('meta.importSource.frameTimestampsMs должен быть массивом');
  const source: LessonImportSource = {
    kind: 'video',
    durationMs: readNonNegativeNumber(value.durationMs, 'meta.importSource.durationMs'),
    width: readNonNegativeNumber(value.width, 'meta.importSource.width'),
    height: readNonNegativeNumber(value.height, 'meta.importSource.height'),
    fps: readNonNegativeNumber(value.fps, 'meta.importSource.fps'),
    range: readTimeInterval(value.range.startMs, value.range.endMs, 'meta.importSource.range'),
    hasAudio: value.hasAudio === true,
    frameTimestampsMs: value.frameTimestampsMs.map((item, index) =>
      readNonNegativeNumber(item, `meta.importSource.frameTimestampsMs[${index}]`)),
  };
  if (typeof value.hasAudio !== 'boolean') throw new Error('meta.importSource.hasAudio должен быть boolean');
  if (value.fileName !== undefined) {
    if (typeof value.fileName !== 'string') throw new Error('meta.importSource.fileName должен быть строкой');
    if (value.fileName.includes('/') || value.fileName.includes('\\')) {
      throw new Error('meta.importSource.fileName должен быть именем файла без пути');
    }
    source.fileName = value.fileName;
  }
  if (value.crop !== undefined) source.crop = readBoxLike(value.crop, 'meta.importSource.crop');
  if (value.masks !== undefined) {
    if (!Array.isArray(value.masks)) throw new Error('meta.importSource.masks должен быть массивом');
    source.masks = value.masks.map((mask, index) => readImportMask(mask, index));
  }
  return source;
}

function readDerivedFrom(value: unknown): LessonDerivedFrom {
  if (!isRecord(value)) throw new Error('meta.derivedFrom задан неверно');
  if (typeof value.op !== 'string' || !LESSON_DERIVED_OPS.has(value.op as LessonDerivedOp)) {
    throw new Error('meta.derivedFrom.op должен быть split или merge');
  }
  if (!Array.isArray(value.lessonIds) || value.lessonIds.length === 0) {
    throw new Error('meta.derivedFrom.lessonIds должен быть непустым массивом строк');
  }
  const lessonIds = value.lessonIds.map((item, index) => {
    if (typeof item !== 'string' || !item) {
      throw new Error(`meta.derivedFrom.lessonIds[${index}] должен быть строкой`);
    }
    return item;
  });
  return { op: value.op as LessonDerivedOp, lessonIds };
}

function parsePassThresholdPercent(value: unknown): number {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric < 0 || numeric > 100) {
    throw new Error('Порог прохождения должен быть числом от 0 до 100');
  }
  return Math.round(numeric);
}

function readLessonAnonymization(value: unknown): LessonAnonymization {
  if (!isRecord(value)) throw new Error('Поле anonymization задано неверно');
  const status = value.status;
  if (typeof status !== 'string' || !ANONYMIZATION_STATUSES.has(status as AnonymizationStatus)) {
    throw new Error('anonymization.status должен быть pending, done или not_needed');
  }
  const anonymization: LessonAnonymization = { status: status as AnonymizationStatus };
  if (typeof value.updatedAt === 'string') anonymization.updatedAt = value.updatedAt;
  if (typeof value.dictionaryKey === 'string') anonymization.dictionaryKey = value.dictionaryKey;
  if (typeof value.replacementsCount === 'number') anonymization.replacementsCount = value.replacementsCount;
  if (typeof value.screenshotsRerendered === 'boolean') anonymization.screenshotsRerendered = value.screenshotsRerendered;
  return anonymization;
}

function readStep(value: unknown, index: number): LessonStep {
  if (!isRecord(value)) throw new Error(`Шаг ${index + 1} задан неверно`);
  const action = value.action;
  if (typeof action !== 'string' || !STEP_ACTIONS.has(action as StepAction)) {
    throw new Error(`Неизвестное действие в шаге ${index + 1}`);
  }
  const confirm = value.confirm;
  if (confirm !== null && confirm !== 'match' && confirm !== 'enter') {
    throw new Error(`Поле confirm в шаге ${index + 1} задано неверно`);
  }
  const inputMatchMode = readInputMatchMode(value.inputMatchMode, index);
  const relativeDateOffsetDays = readRelativeDateOffsetDays(value.relativeDateOffsetDays, index);
  const relativeDateFormat = readRelativeDateFormat(value.relativeDateFormat, index);
  const expectedChecked = readExpectedChecked(value.expectedChecked, index);
  const weight = readStepWeight(value.weight, index);
  return {
    id: readString(value, 'id'),
    index: typeof value.index === 'number' ? value.index : index,
    screenId: readString(value, 'screenId'),
    action: action as StepAction,
    hotspotId: readString(value, 'hotspotId'),
    expectedValue: typeof value.expectedValue === 'string' ? value.expectedValue : '',
    ...(typeof value.expectedText === 'string' ? { expectedText: value.expectedText } : {}),
    ...(inputMatchMode && inputMatchMode !== 'exact' ? { inputMatchMode } : {}),
    ...(relativeDateOffsetDays !== undefined ? { relativeDateOffsetDays } : {}),
    ...(relativeDateFormat && relativeDateFormat !== DEFAULT_RELATIVE_DATE_FORMAT ? { relativeDateFormat } : {}),
    ...(expectedChecked !== undefined ? { expectedChecked } : {}),
    confirm,
    nextScreenId: typeof value.nextScreenId === 'string' ? value.nextScreenId : null,
    instruction: readString(value, 'instruction'),
    hint: typeof value.hint === 'string' ? value.hint : '',
    errorText: typeof value.errorText === 'string' ? value.errorText : '',
    ...(typeof value.audio === 'string' && value.audio ? { audio: value.audio } : {}),
    ...(typeof value.narration === 'string' && value.narration ? { narration: value.narration } : {}),
    ...(weight !== undefined ? { weight } : {}),
  };
}

function readLegacyMeta(value: unknown): LessonLegacyMeta {
  if (!isRecord(value)) throw new Error('meta.legacy задан неверно');
  if (typeof value.site !== 'string') throw new Error('meta.legacy.site должен быть строкой');
  if (typeof value.db !== 'string') throw new Error('meta.legacy.db должен быть строкой');
  const quizId = value.quizId;
  if (typeof quizId !== 'number' && typeof quizId !== 'string') {
    throw new Error('meta.legacy.quizId должен быть числом или строкой');
  }
  const scenarioId = value.scenarioId;
  if (scenarioId !== null && typeof scenarioId !== 'number' && typeof scenarioId !== 'string') {
    throw new Error('meta.legacy.scenarioId должен быть числом, строкой или null');
  }
  return { site: value.site, db: value.db, quizId, scenarioId };
}

export function migrateLesson(data: unknown): Lesson {
  if (!isRecord(data)) throw new Error('Урок должен быть объектом');
  // select без expectedText остаётся старым уроком: судья сравнивает value и, если не совпало, видимый текст.
  if (data.schemaVersion === undefined) return parseLesson({ ...data, schemaVersion: LESSON_SCHEMA_VERSION });
  if (data.schemaVersion === LESSON_SCHEMA_VERSION) return parseLesson(data);
  throw new Error(`Неподдерживаемая версия схемы урока: ${String(data.schemaVersion)}. Ожидается ${LESSON_SCHEMA_VERSION}.`);
}

export function parseLesson(data: unknown): Lesson {
  if (!isRecord(data)) throw new Error('Урок должен быть объектом');
  if (data.schemaVersion !== LESSON_SCHEMA_VERSION) throw new Error('Неподдерживаемая версия схемы урока');
  if (!Array.isArray(data.screens) || data.screens.length === 0) throw new Error('В уроке нет экранов');
  if (!Array.isArray(data.steps)) throw new Error('В уроке нет списка шагов');
  const screens = data.screens.map((screen) => {
    if (!isRecord(screen)) throw new Error('Экран задан неверно');
    if (!Array.isArray(screen.hotspots)) throw new Error('У экрана нет hotspot');
    const viewport = screen.viewport;
    if (!isRecord(viewport) || typeof viewport.width !== 'number' || typeof viewport.height !== 'number') {
      throw new Error('У экрана не задан viewport');
    }
    const scroll = readScroll(screen.scroll);
    return {
      id: readString(screen, 'id'),
      title: readString(screen, 'title'),
      url: readString(screen, 'url'),
      html: readString(screen, 'html'),
      screenshot: readString(screen, 'screenshot'),
      hotspots: screen.hotspots.map((hotspot) => readHotspot(hotspot)),
      viewport: { width: viewport.width, height: viewport.height },
      ...(scroll ? { scroll } : {}),
    } satisfies LessonScreen;
  });
  const steps = data.steps.map((step, index) => readStep(step, index));
  const meta = isRecord(data.meta) ? data.meta : {};
  if (meta.sourceKind !== undefined) {
    if (typeof meta.sourceKind !== 'string' || !LESSON_SOURCE_KINDS.has(meta.sourceKind as LessonSourceKind)) {
      throw new Error('meta.sourceKind должен быть recording или screenshots');
    }
  }
  if (meta.containsSensitiveData !== undefined && typeof meta.containsSensitiveData !== 'boolean') {
    throw new Error('meta.containsSensitiveData должен быть boolean');
  }
  if (meta.courseId !== undefined && typeof meta.courseId !== 'string') {
    throw new Error('meta.courseId должен быть строкой');
  }
  const viewport = isRecord(data.viewport) ? data.viewport : { width: 1280, height: 800 };
  const attachments = readAttachments(data.attachments);
  return {
    schemaVersion: LESSON_SCHEMA_VERSION,
    id: readString(data, 'id'),
    title: readString(data, 'title'),
    description: readString(data, 'description'),
    ...(typeof data.taskDescription === 'string' ? { taskDescription: data.taskDescription } : {}),
    ...(attachments && attachments.length > 0 ? { attachments } : {}),
    sourceSite: readString(data, 'sourceSite'),
    viewport: {
      width: typeof viewport.width === 'number' ? viewport.width : 1280,
      height: typeof viewport.height === 'number' ? viewport.height : 800,
    },
    screens,
    steps,
    meta: {
      generatedAt: typeof meta.generatedAt === 'string' ? meta.generatedAt : '',
      generator: typeof meta.generator === 'string' ? meta.generator : '',
      stepCount: typeof meta.stepCount === 'number' ? meta.stepCount : steps.length,
      manuallyEditedSteps: typeof meta.manuallyEditedSteps === 'number' ? meta.manuallyEditedSteps : 0,
      autoStepRatio: typeof meta.autoStepRatio === 'number' ? meta.autoStepRatio : 1,
      fidelity: Array.isArray(meta.fidelity) ? (meta.fidelity as ScreenFidelity[]) : [],
      warnings: Array.isArray(meta.warnings) ? meta.warnings.filter((item) => typeof item === 'string') : [],
      defaultRenderMode: meta.defaultRenderMode === 'screenshot' ? 'screenshot' : 'dom',
      ...(typeof meta.autoRenderMatchThreshold === 'number'
        ? { autoRenderMatchThreshold: parseAutoRenderMatchThreshold(meta.autoRenderMatchThreshold) }
        : {}),
      ...(typeof meta.sourceKind === 'string' ? { sourceKind: meta.sourceKind as LessonSourceKind } : {}),
      ...(typeof meta.courseId === 'string' && meta.courseId ? { courseId: meta.courseId } : {}),
      ...(typeof meta.containsSensitiveData === 'boolean' ? { containsSensitiveData: meta.containsSensitiveData } : {}),
      ...(meta.passThresholdPercent !== undefined
        ? { passThresholdPercent: parsePassThresholdPercent(meta.passThresholdPercent) }
        : {}),
      ...(meta.importSource !== undefined ? { importSource: readImportSource(meta.importSource) } : {}),
      ...(meta.derivedFrom !== undefined ? { derivedFrom: readDerivedFrom(meta.derivedFrom) } : {}),
      ...(meta.legacy !== undefined ? { legacy: readLegacyMeta(meta.legacy) } : {}),
    },
    ...(data.anonymization !== undefined ? { anonymization: readLessonAnonymization(data.anonymization) } : {}),
  };
}

export function chooseRenderMode(
  preferred: 'dom' | 'screenshot' | 'auto',
  scores: number[],
  matchThresholdPercent: number = DEFAULT_AUTO_RENDER_MATCH_THRESHOLD,
): 'dom' | 'screenshot' {
  if (preferred === 'screenshot') return 'screenshot';
  if (preferred === 'dom') return 'dom';
  if (scores.length === 0) return 'dom';
  const threshold = parseAutoRenderMatchThreshold(matchThresholdPercent) / 100;
  const average = scores.reduce((sum, score) => sum + score, 0) / scores.length;
  return average < threshold ? 'screenshot' : 'dom';
}
