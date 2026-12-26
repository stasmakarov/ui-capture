import { describe, expect, it } from 'vitest'
import { newLessonFieldHints, newLessonMissingFields, shouldValidateStartUrl, showStartUrlField } from './newLessonForm.ts'

describe('newLessonMissingFields', () => {
  it('требует название урока и файл для произвольного браузера', () => {
    expect(newLessonMissingFields('', 'custom', '')).toEqual(['название урока', 'файл браузера'])
    expect(newLessonMissingFields('Урок 1', 'chromium', '')).toEqual([])
  })

  it('подсвечивает нужные поля', () => {
    expect(newLessonFieldHints(['название урока'])).toEqual({ lessonName: true, customBrowser: false })
  })

  it('показывает и проверяет стартовую страницу только для браузера студии', () => {
    expect(showStartUrlField('launch')).toBe(true)
    expect(shouldValidateStartUrl('launch')).toBe(true)
    expect(showStartUrlField('tab')).toBe(false)
    expect(shouldValidateStartUrl('tab')).toBe(false)
  })
})