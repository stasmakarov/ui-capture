import { afterEach, describe, expect, it } from 'vitest'
import { consumeCreateMode, rememberCreateMode, resetCreateMode } from './launchIntent.ts'

describe('режим запуска студии', () => {
  afterEach(() => resetCreateMode())

  it('запоминает режим с платформы и отдаёт его один раз', () => {
    expect(rememberCreateMode('video')).toBe('video')
    expect(consumeCreateMode()).toBe('video')
    expect(consumeCreateMode()).toBeNull()
  })

  it('без режима открывает запись', () => {
    expect(rememberCreateMode(undefined)).toBe('record')
  })
})
