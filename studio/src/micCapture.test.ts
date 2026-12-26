import { describe, expect, it } from 'vitest'
import { shouldActivateMic } from './micCapture.ts'

describe('shouldActivateMic', () => {
  it('не открывает микрофон на экране нового урока без проверки', () => {
    expect(shouldActivateMic({ muted: false, recording: false, testing: false })).toBe(false)
  })

  it('открывает микрофон только во время проверки или записи без «Без звука»', () => {
    expect(shouldActivateMic({ muted: false, recording: false, testing: true })).toBe(true)
    expect(shouldActivateMic({ muted: false, recording: true, testing: false })).toBe(true)
    expect(shouldActivateMic({ muted: true, recording: true, testing: false })).toBe(false)
    expect(shouldActivateMic({ muted: true, recording: false, testing: true })).toBe(true)
  })
})
