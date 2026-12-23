import { describe, expect, it } from 'vitest'
import { newLessonFieldHints, newLessonMissingFields } from './newLessonForm.ts'

describe('newLessonMissingFields', () => {
  it('требует название урока и файл для произвольного браузера', () => {
    expect(newLessonMissingFields('', 'custom', '')).toEqual(['название урока', 'файл браузера'])
    expect(newLessonMissingFields('Урок 1', 'chromium', '')).toEqual([])
  })

  it('подсвечивает нужные поля', () => {
    expect(newLessonFieldHints(['название урока'])).toEqual({ lessonName: true, customBrowser: false })
  })
})