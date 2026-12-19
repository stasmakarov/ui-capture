import { describe, expect, it } from 'vitest'
import {
  COURSE_FLAG_UNSET_NOTE,
  courseSensitivityNote,
  defaultLessonSensitive,
  formatTimecode,
  maskIntervalError,
  maskToPayload,
  masksAreValid,
  needsSensitiveExportWarning,
  parseTimecode,
  rangeError,
  sensitivityToMinStableMs,
  videoFileIssue,
  type VideoUiMask,
} from './videoStudio.ts'

describe('таймкоды видео', () => {
  it('форматирует mm:ss и часы', () => {
    expect(formatTimecode(0)).toBe('00:00')
    expect(formatTimecode(65_000)).toBe('01:05')
    expect(formatTimecode(3_661_000)).toBe('1:01:01')
    expect(formatTimecode(1500, true)).toBe('00:01.500')
  })

  it('разбирает mm:ss, часы и миллисекунды', () => {
    expect(parseTimecode('01:05')).toBe(65_000)
    expect(parseTimecode('1:01:01')).toBe(3_661_000)
    expect(parseTimecode('00:01.500')).toBe(1500)
    expect(parseTimecode('1500')).toBe(1500)
    expect(parseTimecode('abc')).toBeNull()
    expect(parseTimecode('01:99')).toBeNull()
  })
})

describe('отрезок и интервал маски', () => {
  it('проверяет один отрезок от — до', () => {
    expect(rangeError(0, 1000, 5000)).toBeNull()
    expect(rangeError(2000, 1000, 5000)).toMatch(/раньше/)
    expect(rangeError(0, 6000, 5000)).toMatch(/длительность/)
  })

  it('принимает маску на весь отрезок и отклоняет кривой интервал', () => {
    const range = { startMs: 1000, endMs: 8000 }
    expect(maskIntervalError({ wholeRange: true, startMs: 0, endMs: 0 }, range)).toBeNull()
    expect(maskIntervalError({ wholeRange: false, startMs: 2000, endMs: 4000 }, range)).toBeNull()
    expect(rangeError(1000, 8000, 10_000)).toBeNull()
    expect(maskIntervalError({ wholeRange: false, startMs: 4000, endMs: 2000 }, range)).toMatch(/раньше/)
    expect(maskIntervalError({ wholeRange: false, startMs: 0, endMs: 2000 }, range)).toMatch(/внутри/)
    const mask: VideoUiMask = {
      id: 'm1',
      x: 1,
      y: 2,
      width: 10,
      height: 12,
      mode: 'fill',
      color: '#112233',
      wholeRange: false,
      startMs: 2000,
      endMs: 3500,
    }
    expect(maskToPayload(mask)).toEqual({
      x: 1, y: 2, width: 10, height: 12, mode: 'fill', color: '#112233', startMs: 2000, endMs: 3500,
    })
    expect(maskToPayload({ ...mask, wholeRange: true }).startMs).toBeUndefined()
    expect(masksAreValid([{ ...mask, startMs: 9000, endMs: 9500 }], range)).toMatch(/Маска 1/)
  })
})

describe('конфиденциальность курса и предупреждение экспорта', () => {
  it('для курса без флага включает флажок и показывает пояснение', () => {
    expect(defaultLessonSensitive({ containsSensitiveData: true })).toBe(true)
    expect(defaultLessonSensitive({ containsSensitiveData: false })).toBe(false)
    expect(defaultLessonSensitive({ containsSensitiveData: null })).toBe(true)
    expect(defaultLessonSensitive(undefined)).toBe(true)
    expect(courseSensitivityNote({ containsSensitiveData: null })).toBe(COURSE_FLAG_UNSET_NOTE)
    expect(courseSensitivityNote({ containsSensitiveData: true })).toBeNull()
  })

  it('предупреждает только для скриншотов и видео с флагом не false', () => {
    expect(needsSensitiveExportWarning({ sourceKind: 'screenshots' })).toBe(true)
    expect(needsSensitiveExportWarning({ sourceKind: 'screenshots', containsSensitiveData: true })).toBe(true)
    expect(needsSensitiveExportWarning({ sourceKind: 'screenshots', containsSensitiveData: false })).toBe(false)
    expect(needsSensitiveExportWarning({ sourceKind: 'recording', importSourceKind: 'video' })).toBe(true)
    expect(needsSensitiveExportWarning({ sourceKind: 'recording' })).toBe(false)
  })

  it('переводит чувствительность в minStableMs и проверяет файл', () => {
    expect(sensitivityToMinStableMs(0)).toBe(2000)
    expect(sensitivityToMinStableMs(100)).toBe(300)
    expect(videoFileIssue({ name: 'clip.mkv', size: 10 })).toBeNull()
    expect(videoFileIssue({ name: 'clip.exe', size: 10 })).toMatch(/MKV/)
  })
})
