import { LESSON_SCHEMA_VERSION } from './lesson.ts'

const hotspotKinds = ['input', 'textarea', 'select', 'button', 'link', 'tab', 'clickable']
const stepActions = ['input', 'click', 'select', 'key']
const confirms = ['match', 'enter']
const inputMatchModes = ['exact', 'anyNonEmpty', 'anyFile', 'relativeDate']
const relativeDateFormats = ['DD.MM.YYYY', 'YYYY-MM-DD', 'DD.MM.YY']

const box = {
  type: 'object',
  additionalProperties: false,
  required: ['x', 'y', 'width', 'height'],
  properties: {
    x: { type: 'number' },
    y: { type: 'number' },
    width: { type: 'number' },
    height: { type: 'number' },
  },
}

const selectOption = {
  type: 'object',
  additionalProperties: false,
  required: ['value', 'text'],
  properties: {
    value: { type: 'string' },
    text: { type: 'string' },
  },
}

const hotspot = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'kind', 'label', 'selector', 'box'],
  properties: {
    id: { type: 'string' },
    kind: { type: 'string', enum: hotspotKinds },
    label: { type: 'string' },
    selector: { type: 'string' },
    box,
    inputType: { type: 'string' },
    placeholder: { type: 'string' },
    options: {
      type: 'array',
      description: 'Варианты списка для уроков без HTML (скриншоты).',
      items: selectOption,
    },
  },
}

const screen = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'title', 'url', 'html', 'screenshot', 'hotspots', 'viewport'],
  properties: {
    id: { type: 'string' },
    title: { type: 'string' },
    url: { type: 'string' },
    html: { type: 'string', description: 'Относительный путь к HTML экрана внутри папки урока, обычно screens/<id>.html' },
    screenshot: { type: 'string', description: 'Относительный путь к снимку, обычно original/<id>.png' },
    hotspots: { type: 'array', items: hotspot },
    viewport: {
      type: 'object',
      additionalProperties: false,
      required: ['width', 'height'],
      properties: { width: { type: 'number' }, height: { type: 'number' } },
    },
    scroll: {
      type: 'object',
      additionalProperties: false,
      required: ['x', 'y'],
      description: 'Смещение окна при записи. Нет поля — старый урок, прокрутка только из data-trainer-scroll-*.',
      properties: { x: { type: 'number' }, y: { type: 'number' } },
    },
  },
}

const anonymization = {
  type: 'object',
  additionalProperties: false,
  required: ['status'],
  description: 'Статус обезличивания урока. Таблица замен в lesson.json не хранится.',
  properties: {
    status: { type: 'string', enum: ['pending', 'done', 'not_needed'] },
    updatedAt: { type: 'string', description: 'ISO-8601 дата последнего применения или подтверждения отсутствия данных.' },
    dictionaryKey: { type: 'string', description: 'courseId или _uncategorized словаря, использованного при обезличивании.' },
    replacementsCount: { type: 'integer', minimum: 0 },
    screenshotsRerendered: { type: 'boolean' },
  },
}

const step = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'index', 'screenId', 'action', 'hotspotId', 'expectedValue', 'confirm', 'nextScreenId', 'instruction', 'hint', 'errorText'],
  properties: {
    id: { type: 'string' },
    index: { type: 'integer' },
    screenId: { type: 'string' },
    action: { type: 'string', enum: stepActions },
    hotspotId: { type: 'string' },
    expectedValue: {
      type: 'string',
      description: 'Для select — value опции. В старых уроках без expectedText здесь видимый текст.',
    },
    expectedText: {
      type: 'string',
      description: 'Для select — видимый текст опции. Поле необязательно: нет его — старый урок, сравнение по value с запасным путём по тексту.',
    },
    inputMatchMode: {
      type: 'string',
      enum: inputMatchModes,
      description: 'Как проверять ввод. Нет поля — exact: точное совпадение, как в старых уроках. relativeDate — дата относительно сегодняшнего дня.',
    },
    relativeDateOffsetDays: {
      type: 'integer',
      description: 'Смещение относительной даты в календарных днях. 0 — сегодня, +5 — через пять дней, -1 — вчера.',
    },
    relativeDateFormat: {
      type: 'string',
      enum: relativeDateFormats,
      description: 'Формат относительной даты. Нет поля — DD.MM.YYYY.',
    },
    expectedChecked: {
      type: 'boolean',
      description: 'Ожидаемое состояние флажка после действия. Нет поля — клик по флажку не проверяет checked.',
    },
    confirm: { anyOf: [{ type: 'string', enum: confirms }, { type: 'null' }] },
    nextScreenId: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    instruction: { type: 'string' },
    hint: { type: 'string' },
    errorText: { type: 'string' },
    audio: { type: 'string', description: 'Относительный путь к WAV, обычно audio/<stepId>.wav, либо data:' },
    narration: { type: 'string' },
    weight: {
      type: 'number',
      minimum: 0,
      description: 'Вес шага при подсчёте оценки. Нет поля — 1. Допускается 0.',
    },
  },
}

const attachment = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'name', 'path'],
  properties: {
    id: { type: 'string' },
    name: { type: 'string' },
    path: {
      type: 'string',
      description: 'Относительный путь внутри папки урока, обычно assets/attachments/<файл>.',
    },
    mimeType: { type: 'string' },
    size: { type: 'integer', minimum: 0 },
  },
}

export const lessonJsonSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://cursor.com/codebase/stanislav-makarov/ui-capture/lesson.schema.json',
  title: 'Lesson',
  type: 'object',
  additionalProperties: false,
  required: ['schemaVersion', 'id', 'title', 'description', 'sourceSite', 'viewport', 'screens', 'steps', 'meta'],
  properties: {
    schemaVersion: { type: 'integer', const: LESSON_SCHEMA_VERSION },
    id: { type: 'string' },
    title: { type: 'string' },
    description: { type: 'string' },
    taskDescription: {
      type: 'string',
      description: 'Полный текст задания для панели «Моё задание». Нет поля — плеер показывает description.',
    },
    attachments: {
      type: 'array',
      description: 'Справочные файлы урока для панели «Моё задание». Пути относительно корня урока, внутри assets/attachments/.',
      items: attachment,
    },
    sourceSite: { type: 'string' },
    viewport: {
      type: 'object',
      additionalProperties: false,
      required: ['width', 'height'],
      properties: { width: { type: 'number' }, height: { type: 'number' } },
    },
    screens: { type: 'array', minItems: 1, items: screen },
    steps: { type: 'array', items: step },
    anonymization,
    meta: {
      type: 'object',
      additionalProperties: false,
      required: ['generatedAt', 'generator', 'stepCount', 'manuallyEditedSteps', 'autoStepRatio', 'fidelity', 'warnings', 'defaultRenderMode'],
      properties: {
        generatedAt: { type: 'string' },
        generator: { type: 'string' },
        stepCount: { type: 'integer' },
        manuallyEditedSteps: { type: 'integer' },
        autoStepRatio: { type: 'number' },
        fidelity: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['screenId', 'chosen', 'rrwebSimilarity', 'freezeSimilarity', 'chosenSimilarity'],
            properties: {
              screenId: { type: 'string' },
              chosen: { type: 'string', enum: ['rrweb', 'freeze'] },
              rrwebSimilarity: { anyOf: [{ type: 'number' }, { type: 'null' }] },
              freezeSimilarity: { anyOf: [{ type: 'number' }, { type: 'null' }] },
              chosenSimilarity: { type: 'number' },
            },
          },
        },
        warnings: { type: 'array', items: { type: 'string' } },
        defaultRenderMode: { type: 'string', enum: ['dom', 'screenshot'] },
        autoRenderMatchThreshold: { type: 'integer', minimum: 0, maximum: 100 },
        sourceKind: { type: 'string', enum: ['recording', 'screenshots'] },
        courseId: { type: 'string', description: 'Курс студии, к которому привязан урок.' },
        containsSensitiveData: { type: 'boolean', description: 'Признак конфиденциальных данных. Нет поля — не задано.' },
        passThresholdPercent: { type: 'integer', minimum: 0, maximum: 100, description: 'Порог прохождения урока, 0–100 %.' },
        importSource: {
          type: 'object',
          additionalProperties: false,
          required: ['kind', 'durationMs', 'width', 'height', 'fps', 'range', 'hasAudio', 'frameTimestampsMs'],
          properties: {
            kind: { type: 'string', const: 'video' },
            fileName: { type: 'string', description: 'Только имя файла, без пути. В экспортированном пакете поле вырезается.' },
            durationMs: { type: 'number', minimum: 0 },
            width: { type: 'number', minimum: 0 },
            height: { type: 'number', minimum: 0 },
            fps: { type: 'number', minimum: 0 },
            range: {
              type: 'object',
              additionalProperties: false,
              required: ['startMs', 'endMs'],
              properties: {
                startMs: { type: 'number', minimum: 0 },
                endMs: { type: 'number', minimum: 0 },
              },
            },
            crop: {
              type: 'object',
              additionalProperties: false,
              required: ['x', 'y', 'width', 'height'],
              properties: {
                x: { type: 'number' },
                y: { type: 'number' },
                width: { type: 'number' },
                height: { type: 'number' },
              },
            },
            masks: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['x', 'y', 'width', 'height', 'mode'],
                properties: {
                  x: { type: 'number' },
                  y: { type: 'number' },
                  width: { type: 'number' },
                  height: { type: 'number' },
                  mode: { type: 'string', enum: ['blur', 'fill'] },
                  color: { type: 'string' },
                  startMs: { type: 'number', minimum: 0 },
                  endMs: { type: 'number', minimum: 0 },
                },
                dependentRequired: {
                  startMs: ['endMs'],
                  endMs: ['startMs'],
                },
              },
            },
            hasAudio: { type: 'boolean' },
            frameTimestampsMs: { type: 'array', items: { type: 'number', minimum: 0 } },
          },
        },
        derivedFrom: {
          type: 'object',
          additionalProperties: false,
          required: ['op', 'lessonIds'],
          description: 'Урок получен разрезкой или склейкой.',
          properties: {
            op: { type: 'string', enum: ['split', 'merge'] },
            lessonIds: { type: 'array', minItems: 1, items: { type: 'string' } },
          },
        },
        legacy: {
          type: 'object',
          additionalProperties: false,
          required: ['site', 'db', 'quizId', 'scenarioId'],
          description: 'Происхождение урока из дампа legacy-тренажёра.',
          properties: {
            site: { type: 'string' },
            db: { type: 'string' },
            quizId: { anyOf: [{ type: 'integer' }, { type: 'string' }] },
            scenarioId: { anyOf: [{ type: 'integer' }, { type: 'string' }, { type: 'null' }] },
          },
        },
      },
    },
  },
} as const

export function renderLessonSchema(): string {
  return `${JSON.stringify(lessonJsonSchema, null, 2)}\n`
}
