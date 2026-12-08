import { describe, expect, it } from 'vitest'
import { mergeAutoNarrationBaseline, pendingForLesson } from './transcribeUi.ts'

describe('pendingForLesson', () => {
  it('берёт catalog.transcribing только без SSE-статусов', () => {
    expect(pendingForLesson(undefined, { transcribing: 3 })).toBe(3)
    expect(pendingForLesson({}, { transcribing: 3 })).toBe(3)
  })

  it('при SSE считает только queued/running', () => {
    expect(pendingForLesson({
      a: { status: 'done' },
      b: { status: 'skipped' },
      c: { status: 'error' },
    }, { transcribing: 5 })).toBe(0)
    expect(pendingForLesson({
      a: { status: 'queued' },
      b: { status: 'running' },
      c: { status: 'done' },
    }, { transcribing: 0 })).toBe(2)
  })
})

describe('mergeAutoNarrationBaseline', () => {
  const lesson = {
    id: 'lesson-a',
    steps: [
      { id: 'step-1', instruction: 'было', narration: '', hint: '', extra: 'x' },
    ],
  }

  it('обновляет только narration и подставленный hint, остальное из prev', () => {
    const baseline = JSON.stringify(lesson)
    const next = mergeAutoNarrationBaseline(baseline, 'lesson-a', 'step-1', {
      narration: 'голос',
      hint: 'голос',
    })
    const parsed = JSON.parse(next) as typeof lesson
    expect(parsed.steps[0]?.narration).toBe('голос')
    expect(parsed.steps[0]?.hint).toBe('голос')
    expect(parsed.steps[0]?.instruction).toBe('было')
    expect(parsed.steps[0]?.extra).toBe('x')
  })

  it('правка instruction остаётся грязной после done', () => {
    const baseline = JSON.stringify(lesson)
    const editor = {
      ...lesson,
      steps: [{ ...lesson.steps[0]!, instruction: 'правка автора', narration: 'голос', hint: 'голос' }],
    }
    const nextBaseline = mergeAutoNarrationBaseline(baseline, 'lesson-a', 'step-1', {
      narration: 'голос',
      hint: 'голос',
    })
    expect(JSON.stringify(editor)).not.toBe(nextBaseline)
    expect(JSON.parse(nextBaseline).steps[0].instruction).toBe('было')
  })
})
