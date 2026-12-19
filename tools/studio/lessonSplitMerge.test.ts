import Ajv2020 from 'ajv/dist/2020.js'
import { describe, expect, it } from 'vitest'
import { lessonJsonSchema } from '../../lesson-schema/src/schema.ts'
import { parseLesson, type Lesson, type LessonMeta } from '../../shared/lesson.ts'
import {
  LessonSplitMergeError,
  mergedContainsSensitiveData,
  planMerge,
  planSplit,
} from './lessonSplitMerge.ts'

const ajv = new Ajv2020({ allErrors: true, strict: true })
const validateLesson = ajv.compile(lessonJsonSchema)

function screen(id: string, hotspotId = `hs-${id}-1`) {
  return {
    id,
    title: `Экран ${id}`,
    url: `https://example.test/${id}`,
    html: `screens/${id}.html`,
    screenshot: `original/${id}.png`,
    hotspots: [{
      id: hotspotId,
      kind: 'button' as const,
      label: 'Далее',
      selector: '#go',
      box: { x: 1, y: 2, width: 10, height: 10 },
    }],
    viewport: { width: 1280, height: 800 },
  }
}

function step(index: number, screenId: string, nextScreenId: string | null, hotspotId = `hs-${screenId}-1`) {
  return {
    id: `step-${index + 1}`,
    index,
    screenId,
    action: 'click' as const,
    hotspotId,
    expectedValue: '',
    confirm: null,
    nextScreenId,
    instruction: `Шаг ${index + 1}`,
    hint: '',
    errorText: '',
    audio: `audio/step-${index + 1}.wav`,
  }
}

function makeLesson(id: string, screens: number, extra: { title?: string; anonymization?: Lesson['anonymization']; meta?: Partial<LessonMeta> } = {}): Lesson {
  const screenList = Array.from({ length: screens }, (_, index) => screen(`s${index + 1}`))
  const steps = screenList.map((item, index) => step(
    index,
    item.id,
    index === screenList.length - 1 ? null : screenList[index + 1]!.id,
  ))
  return parseLesson({
    schemaVersion: 1,
    id,
    title: extra.title ?? id,
    description: '',
    sourceSite: 'https://example.test',
    viewport: { width: 1280, height: 800 },
    screens: screenList,
    steps,
    anonymization: extra.anonymization,
    meta: {
      generatedAt: '2026-12-19T00:00:00.000Z',
      generator: 'test',
      stepCount: steps.length,
      manuallyEditedSteps: 0,
      autoStepRatio: 1,
      fidelity: screenList.map((item) => ({
        screenId: item.id,
        chosen: 'freeze',
        rrwebSimilarity: 1,
        freezeSimilarity: 1,
        chosenSimilarity: 1,
      })),
      warnings: [],
      defaultRenderMode: 'dom',
      sourceKind: 'recording',
      courseId: 'course-1',
      containsSensitiveData: false,
      passThresholdPercent: 80,
      autoRenderMatchThreshold: 90,
      ...extra.meta,
    },
  })
}

function expectSchema(lesson: Lesson) {
  expect(validateLesson(lesson), ajv.errorsText(validateLesson.errors)).toBe(true)
  expect(parseLesson(lesson).id).toBe(lesson.id)
}

describe('planSplit', () => {
  it('переиндексирует экраны, шаги, хотспоты и nextScreenId', () => {
    const lesson = makeLesson('source-lesson', 4)
    const [first, second] = planSplit(lesson, [2], { generatedAt: '2026-12-19T12:00:00.000Z', ids: ['part-a', 'part-b'] })
    expect(first!.lesson.screens.map((item) => item.id)).toEqual(['s1', 's2'])
    expect(second!.lesson.screens.map((item) => item.id)).toEqual(['s1', 's2'])
    expect(first!.lesson.steps.map((item) => item.id)).toEqual(['step-1', 'step-2'])
    expect(first!.lesson.steps[0]?.nextScreenId).toBe('s2')
    expect(first!.lesson.steps[1]?.nextScreenId).toBeNull()
    expect(second!.lesson.steps[0]?.screenId).toBe('s1')
    expect(second!.lesson.steps[1]?.nextScreenId).toBeNull()
    expect(first!.lesson.screens[0]?.hotspots[0]?.id).toBe('hs-s1-1')
    expect(first!.lesson.steps[0]?.hotspotId).toBe('hs-s1-1')
    expect(first!.lesson.steps[0]?.audio).toBe('audio/step-1.wav')
    expect(first!.copies.some((item) => item.from === 'original/s1.png' && item.to === 'original/s1.png')).toBe(true)
    expect(second!.copies.some((item) => item.from === 'original/s3.png' && item.to === 'original/s1.png')).toBe(true)
    expect(second!.copies.some((item) => item.from === 'audio/step-3.wav' && item.to === 'audio/step-1.wav')).toBe(true)
    expect(first!.lesson.meta.derivedFrom).toEqual({ op: 'split', lessonIds: ['source-lesson'] })
    expect(first!.lesson.meta.courseId).toBe('course-1')
    expect(first!.lesson.meta.passThresholdPercent).toBe(80)
    expect(first!.lesson.meta.fidelity.map((item) => item.screenId)).toEqual(['s1', 's2'])
    expectSchema(first!.lesson)
    expectSchema(second!.lesson)
  })

  it('режет на несколько частей и отклоняет пустые части и неверные границы', () => {
    const lesson = makeLesson('multi-split', 5)
    const parts = planSplit(lesson, [1, 3], { ids: ['p1', 'p2', 'p3'] })
    expect(parts).toHaveLength(3)
    expect(parts.map((part) => part.lesson.steps.length)).toEqual([1, 2, 2])
    expect(parts[0]?.lesson.title).toBe('multi-split — часть 1')
    expect(() => planSplit(lesson, [0])).toThrow(LessonSplitMergeError)
    expect(() => planSplit(lesson, [5])).toThrow(/границ/)
    expect(() => planSplit(lesson, [2, 2])).toThrow(/повторяться/)
    try {
      planSplit(lesson, [])
    } catch (error) {
      expect(error).toBeInstanceOf(LessonSplitMergeError)
      expect((error as LessonSplitMergeError).status).toBe(400)
    }
  })

  it('сохраняет финальный экран последней части и режет frameTimestampsMs', () => {
    const lesson = makeLesson('video-lesson', 3, {
      meta: {
        sourceKind: 'screenshots',
        importSource: {
          kind: 'video',
          fileName: 'clip.mp4',
          durationMs: 9000,
          width: 1280,
          height: 720,
          fps: 10,
          range: { startMs: 0, endMs: 9000 },
          hasAudio: false,
          frameTimestampsMs: [0, 3000, 6000],
        },
      },
    })
    lesson.screens.push({
      ...screen('s4'),
      html: 'screens/s4.html',
    })
    lesson.steps[2]!.nextScreenId = 's4'
    lesson.meta.importSource!.frameTimestampsMs = [0, 3000, 6000, 8000]
    const parsed = parseLesson(lesson)
    const [first, second] = planSplit(parsed, [2], { ids: ['v1', 'v2'] })
    expect(first!.lesson.meta.importSource?.frameTimestampsMs).toEqual([0, 3000])
    expect(second!.lesson.screens.map((item) => item.id)).toEqual(['s1', 's2'])
    expect(second!.lesson.steps[0]?.nextScreenId).toBe('s2')
    expect(second!.lesson.meta.importSource?.frameTimestampsMs).toEqual([6000, 8000])
    expectSchema(second!.lesson)
  })
})

describe('planMerge', () => {
  it('склеивает уроки, чинит стык nextScreenId и сбрасывает настройки', () => {
    const left = makeLesson('left-lesson', 2, { meta: { containsSensitiveData: false, passThresholdPercent: 70 } })
    const right = makeLesson('right-lesson', 2, { meta: { containsSensitiveData: false } })
    const planned = planMerge([left, right], {
      title: 'Вместе',
      id: 'merged-lesson',
      generatedAt: '2026-12-19T12:00:00.000Z',
    })
    expect(planned.lesson.screens.map((item) => item.id)).toEqual(['s1', 's2', 's3', 's4'])
    expect(planned.lesson.steps).toHaveLength(4)
    expect(planned.lesson.steps[1]?.nextScreenId).toBe('s3')
    expect(planned.lesson.steps[3]?.nextScreenId).toBeNull()
    expect(planned.lesson.meta.derivedFrom).toEqual({ op: 'merge', lessonIds: ['left-lesson', 'right-lesson'] })
    expect(planned.lesson.meta.passThresholdPercent).toBeUndefined()
    expect(planned.lesson.meta.autoRenderMatchThreshold).toBeUndefined()
    expect(planned.lesson.meta.importSource).toBeUndefined()
    expect(planned.lesson.meta.containsSensitiveData).toBe(false)
    expect(planned.copies.some((item) => item.sourceLessonId === 'right-lesson' && item.from === 'original/s1.png' && item.to === 'original/s3.png')).toBe(true)
    expectSchema(planned.lesson)
  })

  it('считает конфиденциальность по правилу true/undefined/false', () => {
    expect(mergedContainsSensitiveData([{ meta: { containsSensitiveData: false } }, { meta: { containsSensitiveData: false } }])).toBe(false)
    expect(mergedContainsSensitiveData([{ meta: { containsSensitiveData: false } }, { meta: { containsSensitiveData: true } }])).toBe(true)
    expect(mergedContainsSensitiveData([{ meta: { containsSensitiveData: false } }, { meta: {} }])).toBe(true)
    const open = makeLesson('open-a', 1, { meta: { containsSensitiveData: false } })
    const unknown = makeLesson('open-b', 1)
    delete unknown.meta.containsSensitiveData
    const merged = planMerge([open, parseLesson(unknown)], { title: 'Секрет', id: 'secret-merge' })
    expect(merged.lesson.meta.containsSensitiveData).toBe(true)
  })

  it('отклоняет разные типы, короткий список и превышение 100 экранов', () => {
    const recording = makeLesson('rec-lesson', 2)
    const shots = makeLesson('shot-lesson', 2, { meta: { sourceKind: 'screenshots', defaultRenderMode: 'screenshot' } })
    expect(() => planMerge([recording, shots], { title: 'Смесь' })).toThrow(/одного типа/)
    expect(() => planMerge([recording], { title: 'Один' })).toThrow(/двух уроков/)
    const bigA = makeLesson('big-a', 60, { meta: { sourceKind: 'screenshots' } })
    const bigB = makeLesson('big-b', 41, { meta: { sourceKind: 'screenshots' } })
    try {
      planMerge([bigA, bigB], { title: 'Слишком много' })
      throw new Error('ожидали 413')
    } catch (error) {
      expect(error).toBeInstanceOf(LessonSplitMergeError)
      expect((error as LessonSplitMergeError).status).toBe(413)
      expect((error as LessonSplitMergeError).message).toMatch(/превышение на 1/)
    }
  })

  it('оставляет anonymization=done только если все исходники обезличены', () => {
    const doneA = makeLesson('done-a', 1, { anonymization: { status: 'done' }, meta: { containsSensitiveData: false } })
    const doneB = makeLesson('done-b', 1, { anonymization: { status: 'done' }, meta: { containsSensitiveData: false } })
    const pending = makeLesson('pending-c', 1, { anonymization: { status: 'pending' }, meta: { containsSensitiveData: false } })
    expect(planMerge([doneA, doneB], { title: 'Чисто', id: 'clean-merge' }).lesson.anonymization?.status).toBe('done')
    expect(planMerge([doneA, pending], { title: 'Черновик', id: 'dirty-merge' }).lesson.anonymization?.status).toBe('pending')
  })
})
