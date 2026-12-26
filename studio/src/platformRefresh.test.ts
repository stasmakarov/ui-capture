import { describe, expect, it } from 'vitest'
import { PLATFORM_CONNECTED_POLL_MS, PLATFORM_DISCONNECTED_POLL_MS, platformPollIntervalMs, shouldPollPlatformWhileDisconnected } from './platformRefresh.ts'

describe('shouldPollPlatformWhileDisconnected', () => {
  it('опрашивает платформу только пока нет подключения', () => {
    expect(shouldPollPlatformWhileDisconnected(false)).toBe(true)
    expect(shouldPollPlatformWhileDisconnected(true)).toBe(false)
  })
})

describe('platformPollIntervalMs', () => {
  it('чаще обновляет бейдж, пока платформа не подключена', () => {
    expect(platformPollIntervalMs(false)).toBe(PLATFORM_DISCONNECTED_POLL_MS)
    expect(platformPollIntervalMs(true)).toBe(PLATFORM_CONNECTED_POLL_MS)
  })
})