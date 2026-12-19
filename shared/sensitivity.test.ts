import { describe, expect, it } from 'vitest'
import { canUseExternalAi, resolveEffectiveSensitivity } from './sensitivity.ts'

describe('resolveEffectiveSensitivity', () => {
  const lesson = (containsSensitiveData?: boolean) => ({
    meta: containsSensitiveData === undefined ? {} : { containsSensitiveData },
  })

  it.each([
    { lessonFlag: true, courseFlag: true, expected: true },
    { lessonFlag: true, courseFlag: false, expected: true },
    { lessonFlag: true, courseFlag: null, expected: true },
    { lessonFlag: true, courseFlag: undefined, expected: true },
    { lessonFlag: false, courseFlag: true, expected: false },
    { lessonFlag: false, courseFlag: false, expected: false },
    { lessonFlag: false, courseFlag: null, expected: false },
    { lessonFlag: false, courseFlag: undefined, expected: false },
    { lessonFlag: undefined, courseFlag: true, expected: true },
    { lessonFlag: undefined, courseFlag: false, expected: false },
    { lessonFlag: undefined, courseFlag: null, expected: true },
    { lessonFlag: undefined, courseFlag: undefined, expected: true },
  ] as const)(
    'урок=$lessonFlag курс=$courseFlag → $expected',
    ({ lessonFlag, courseFlag, expected }) => {
      const course = courseFlag === undefined ? undefined : { containsSensitiveData: courseFlag }
      expect(resolveEffectiveSensitivity(lesson(lessonFlag), course)).toBe(expected)
    },
  )

  it('без курса и без флага урока считает данные конфиденциальными', () => {
    expect(resolveEffectiveSensitivity({ meta: {} })).toBe(true)
    expect(resolveEffectiveSensitivity({ meta: {} }, null)).toBe(true)
  })
})

describe('canUseExternalAi', () => {
  it.each([
    { sensitive: false, kind: 'cloud' as const, allowedForSensitive: false, expected: true },
    { sensitive: false, kind: 'cloud' as const, allowedForSensitive: true, expected: true },
    { sensitive: false, kind: 'corporate' as const, allowedForSensitive: false, expected: true },
    { sensitive: false, kind: 'corporate' as const, allowedForSensitive: true, expected: true },
    { sensitive: true, kind: 'cloud' as const, allowedForSensitive: false, expected: false },
    { sensitive: true, kind: 'cloud' as const, allowedForSensitive: true, expected: false },
    { sensitive: true, kind: 'corporate' as const, allowedForSensitive: false, expected: false },
    { sensitive: true, kind: 'corporate' as const, allowedForSensitive: true, expected: true },
  ])(
    'sensitive=$sensitive $kind allowed=$allowedForSensitive → $expected',
    ({ sensitive, kind, allowedForSensitive, expected }) => {
      expect(canUseExternalAi(sensitive, { kind, allowedForSensitive })).toBe(expected)
    },
  )

  it('для курса без флага блокирует облачный ИИ и неразрешённый корпоративный', () => {
    const sensitive = resolveEffectiveSensitivity({ meta: {} }, { containsSensitiveData: null })
    expect(sensitive).toBe(true)
    expect(canUseExternalAi(sensitive, { kind: 'cloud', allowedForSensitive: true })).toBe(false)
    expect(canUseExternalAi(sensitive, { kind: 'corporate', allowedForSensitive: false })).toBe(false)
    expect(canUseExternalAi(sensitive, { kind: 'corporate', allowedForSensitive: true })).toBe(true)
  })
})
