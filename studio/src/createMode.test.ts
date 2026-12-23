import { describe, expect, it } from 'vitest'
import { parseCreateMode } from './createMode.ts'

describe('режим создания урока', () => {
  it('принимает три режима платформы и по умолчанию открывает запись', () => {
    expect(parseCreateMode('record')).toBe('record')
    expect(parseCreateMode('screenshots')).toBe('screenshots')
    expect(parseCreateMode('video')).toBe('video')
    expect(parseCreateMode(null)).toBe('record')
    expect(parseCreateMode('')).toBe('record')
    expect(parseCreateMode('unknown')).toBe('record')
  })
})
