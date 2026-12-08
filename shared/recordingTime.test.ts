import { describe, expect, it } from 'vitest'
import { recordingElapsedMs } from './recordingTime.ts'

describe('recordingElapsedMs', () => {
  it('на паузе не растёт', () => {
    expect(recordingElapsedMs(5000, 1200, null)).toBe(1200)
  })

  it('суммирует активный отрезок', () => {
    expect(recordingElapsedMs(5000, 1200, 4000)).toBe(2200)
  })
})
