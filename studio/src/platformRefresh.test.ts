import { describe, expect, it } from 'vitest'
import { shouldPollPlatformWhileDisconnected } from './platformRefresh.ts'

describe('shouldPollPlatformWhileDisconnected', () => {
  it('опрашивает платформу только пока нет подключения', () => {
    expect(shouldPollPlatformWhileDisconnected(false)).toBe(true)
    expect(shouldPollPlatformWhileDisconnected(true)).toBe(false)
  })
})