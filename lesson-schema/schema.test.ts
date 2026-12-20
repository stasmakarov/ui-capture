import { readFileSync } from 'node:fs'
import Ajv2020 from 'ajv/dist/2020.js'
import { describe, expect, it } from 'vitest'
import { migrateLesson } from './src/lesson.ts'
import { lessonJsonSchema, renderLessonSchema } from './src/schema.ts'

const ajv = new Ajv2020({ allErrors: true, strict: true })
const validateLesson = ajv.compile(lessonJsonSchema)

function screenshotLessonFixture(overrides: { anonymization?: Record<string, unknown> } = {}) {
  return {
    schemaVersion: 1,
    id: 'schema-shot',
    title: 'Скриншоты',
    description: '',
    sourceSite: '',
    viewport: { width: 1280, height: 720 },
    screens: [{
      id: 's1',
      title: 'Экран',
      url: '',
      html: '',
      screenshot: 'original/s1.jpg',
      hotspots: [{
        id: 'hs-s1-1',
        kind: 'select',
        label: 'Список',
        selector: '',
        box: { x: 1, y: 2, width: 100, height: 40 },
        options: [{ value: 'v1', text: 'Текст 1' }],
      }],
      viewport: { width: 1280, height: 720 },
    }],
    steps: [{
      id: 'step-1',
      index: 0,
      screenId: 's1',
      action: 'select',
      hotspotId: 'hs-s1-1',
      expectedValue: 'v1',
      expectedText: 'Текст 1',
      confirm: null,
      nextScreenId: null,
      instruction: 'Шаг',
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
    ...overrides,
  }
}

describe('JSON Schema урока', () => {
  it('совпадает с записанным файлом схемы', () => {
    const disk = readFileSync(new URL('./schema/lesson.schema.json', import.meta.url), 'utf8')
    expect(disk).toBe(renderLessonSchema())
    expect(lessonJsonSchema.properties.schemaVersion.const).toBe(1)
    expect(lessonJsonSchema.properties.screens.items.properties.html.description).toContain('screens/')
  })

  it('открывает записанные уроки и урок без номера версии', () => {
    for (const id of ['najti-statyu', 'spisok-zadach']) {
      const raw = JSON.parse(readFileSync(new URL(`../lessons/${id}/lesson.json`, import.meta.url), 'utf8'))
      expect(migrateLesson(raw).id).toBe(id)
    }
    const legacy = JSON.parse(readFileSync(new URL('../lessons/najti-statyu/lesson.json', import.meta.url), 'utf8')) as { schemaVersion?: number }
    delete legacy.schemaVersion
    expect(migrateLesson(legacy).schemaVersion).toBe(1)
  })

  it('валидирует урок из скриншотов и отклоняет лишние поля', () => {
    expect(validateLesson(screenshotLessonFixture())).toBe(true)
    const badKind = screenshotLessonFixture()
    badKind.meta.sourceKind = 'mixed' as 'screenshots'
    expect(validateLesson(badKind)).toBe(false)
    const extraHotspot = screenshotLessonFixture()
    ;(extraHotspot.screens[0]!.hotspots[0] as Record<string, unknown>).rogue = true
    expect(validateLesson(extraHotspot)).toBe(false)
    const badOption = screenshotLessonFixture()
    badOption.screens[0]!.hotspots[0]!.options = [{ value: 'x' }] as { value: string; text: string }[]
    expect(validateLesson(badOption)).toBe(false)
  })

  it('валидирует anonymization и отклоняет неверные значения', () => {
    const base = screenshotLessonFixture()
    expect(validateLesson(base)).toBe(true)
    for (const status of ['pending', 'done', 'not_needed'] as const) {
      const withStatus = screenshotLessonFixture({
        anonymization: { status, updatedAt: '2026-12-19T12:00:00.000Z', replacementsCount: 2 },
      })
      expect(validateLesson(withStatus)).toBe(true)
      expect(migrateLesson(withStatus).anonymization?.status).toBe(status)
    }
    expect(validateLesson(screenshotLessonFixture({ anonymization: { status: 'done', rogue: true } }))).toBe(false)
    expect(validateLesson(screenshotLessonFixture({ anonymization: { status: 'wip' } }))).toBe(false)
    const legacy = screenshotLessonFixture()
    expect(validateLesson(legacy)).toBe(true)
    expect(migrateLesson(legacy).anonymization).toBeUndefined()
  })

  it('валидирует inputMatchMode и taskDescription', () => {
    const withFields = screenshotLessonFixture()
    ;(withFields as Record<string, unknown>).taskDescription = 'Полное задание'
    ;(withFields.steps[0] as Record<string, unknown>).inputMatchMode = 'anyNonEmpty'
    expect(validateLesson(withFields)).toBe(true)
    expect(migrateLesson(withFields).taskDescription).toBe('Полное задание')
    expect(migrateLesson(withFields).steps[0]?.inputMatchMode).toBe('anyNonEmpty')

    const fileMode = screenshotLessonFixture()
    ;(fileMode.steps[0] as Record<string, unknown>).inputMatchMode = 'anyFile'
    expect(validateLesson(fileMode)).toBe(true)

    const legacy = screenshotLessonFixture()
    expect(validateLesson(legacy)).toBe(true)
    expect(migrateLesson(legacy).steps[0]?.inputMatchMode).toBeUndefined()
    expect(migrateLesson(legacy).taskDescription).toBeUndefined()

    const badMode = screenshotLessonFixture()
    ;(badMode.steps[0] as Record<string, unknown>).inputMatchMode = 'regex'
    expect(validateLesson(badMode)).toBe(false)
  })

  it('валидирует weight, флажок, относительную дату и attachments', () => {
    const withFields = screenshotLessonFixture()
    ;(withFields.steps[0] as Record<string, unknown>).weight = 2
    ;(withFields.steps[0] as Record<string, unknown>).expectedChecked = true
    ;(withFields.steps[0] as Record<string, unknown>).inputMatchMode = 'relativeDate'
    ;(withFields.steps[0] as Record<string, unknown>).relativeDateOffsetDays = 5
    ;(withFields.steps[0] as Record<string, unknown>).relativeDateFormat = 'YYYY-MM-DD'
    ;(withFields as Record<string, unknown>).attachments = [{
      id: 'att-1',
      name: 'brief.pdf',
      path: 'assets/attachments/brief.pdf',
      mimeType: 'application/pdf',
      size: 12,
    }]
    expect(validateLesson(withFields)).toBe(true)
    const parsed = migrateLesson(withFields)
    expect(parsed.steps[0]?.weight).toBe(2)
    expect(parsed.steps[0]?.expectedChecked).toBe(true)
    expect(parsed.steps[0]?.inputMatchMode).toBe('relativeDate')
    expect(parsed.attachments?.[0]?.path).toBe('assets/attachments/brief.pdf')

    const legacy = screenshotLessonFixture()
    expect(validateLesson(legacy)).toBe(true)
    expect(migrateLesson(legacy).steps[0]?.weight).toBeUndefined()
    expect(migrateLesson(legacy).attachments).toBeUndefined()

    const badWeight = screenshotLessonFixture()
    ;(badWeight.steps[0] as Record<string, unknown>).weight = -1
    expect(validateLesson(badWeight)).toBe(false)
    expect(() => migrateLesson(badWeight)).toThrow(/weight/)

    const badPath = screenshotLessonFixture()
    ;(badPath as Record<string, unknown>).attachments = [{ id: 'att-1', name: 'x', path: 'assets/attachments/../x.pdf' }]
    expect(() => migrateLesson(badPath)).toThrow(/assets\/attachments/)
  })

  it('валидирует derivedFrom и containsSensitiveData', () => {
    const withMeta = screenshotLessonFixture()
    ;(withMeta.meta as Record<string, unknown>).containsSensitiveData = true
    ;(withMeta.meta as Record<string, unknown>).derivedFrom = { op: 'merge', lessonIds: ['a-lesson', 'b-lesson'] }
    expect(validateLesson(withMeta)).toBe(true)
    expect(migrateLesson(withMeta).meta.derivedFrom).toEqual({ op: 'merge', lessonIds: ['a-lesson', 'b-lesson'] })
    expect(migrateLesson(withMeta).meta.containsSensitiveData).toBe(true)

    const badFlag = screenshotLessonFixture()
    ;(badFlag.meta as Record<string, unknown>).containsSensitiveData = 'yes'
    expect(validateLesson(badFlag)).toBe(false)

    const badDerived = screenshotLessonFixture()
    ;(badDerived.meta as Record<string, unknown>).derivedFrom = { op: 'join', lessonIds: ['a'] }
    expect(validateLesson(badDerived)).toBe(false)
  })

  it('валидирует importSource с масками и интервалами', () => {
    const withVideo = screenshotLessonFixture()
    ;(withVideo.meta as Record<string, unknown>).containsSensitiveData = false
    ;(withVideo.meta as Record<string, unknown>).importSource = {
      kind: 'video',
      fileName: 'clip.mp4',
      durationMs: 9000,
      width: 1280,
      height: 720,
      fps: 10,
      range: { startMs: 0, endMs: 9000 },
      masks: [
        { x: 8, y: 8, width: 100, height: 20, mode: 'fill', color: '#111111' },
        { x: 12, y: 40, width: 80, height: 16, mode: 'blur', startMs: 500, endMs: 2500 },
      ],
      hasAudio: false,
      frameTimestampsMs: [1000],
    }
    expect(validateLesson(withVideo)).toBe(true)
    expect(migrateLesson(withVideo).meta.importSource?.masks?.[1]).toMatchObject({
      mode: 'blur',
      startMs: 500,
      endMs: 2500,
    })

    const packed = screenshotLessonFixture()
    ;(packed.meta as Record<string, unknown>).importSource = {
      kind: 'video',
      durationMs: 9000,
      width: 1280,
      height: 720,
      fps: 10,
      range: { startMs: 0, endMs: 9000 },
      hasAudio: false,
      frameTimestampsMs: [1000],
    }
    expect(validateLesson(packed)).toBe(true)
    expect(migrateLesson(packed).meta.importSource?.fileName).toBeUndefined()

    const badInterval = screenshotLessonFixture()
    ;(badInterval.meta as Record<string, unknown>).importSource = {
      kind: 'video',
      durationMs: 9000,
      width: 1280,
      height: 720,
      fps: 10,
      range: { startMs: 0, endMs: 9000 },
      masks: [{ x: 1, y: 1, width: 10, height: 10, mode: 'fill', startMs: 4000, endMs: 1000 }],
      hasAudio: false,
      frameTimestampsMs: [1000],
    }
    expect(validateLesson(badInterval)).toBe(true)
    expect(() => migrateLesson(badInterval)).toThrow(/startMs < endMs/)

    const halfInterval = screenshotLessonFixture()
    ;(halfInterval.meta as Record<string, unknown>).importSource = {
      kind: 'video',
      durationMs: 9000,
      width: 1280,
      height: 720,
      fps: 10,
      range: { startMs: 0, endMs: 9000 },
      masks: [{ x: 1, y: 1, width: 10, height: 10, mode: 'blur', startMs: 100 }],
      hasAudio: false,
      frameTimestampsMs: [1000],
    }
    expect(validateLesson(halfInterval)).toBe(false)

    const badMode = screenshotLessonFixture()
    ;(badMode.meta as Record<string, unknown>).importSource = {
      kind: 'video',
      durationMs: 9000,
      width: 1280,
      height: 720,
      fps: 10,
      range: { startMs: 0, endMs: 9000 },
      masks: [{ x: 1, y: 1, width: 10, height: 10, mode: 'pixelate' }],
      hasAudio: false,
      frameTimestampsMs: [1000],
    }
    expect(validateLesson(badMode)).toBe(false)
  })
})
