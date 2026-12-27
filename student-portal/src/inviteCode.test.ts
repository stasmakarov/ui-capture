/** @vitest-environment jsdom */
import { describe, expect, it } from 'vitest'
import { normalizeInviteCode } from './inviteCode.ts'

describe('normalizeInviteCode', () => {
  it('читает код из ссылки и приводит к верхнему регистру', () => {
    expect(normalizeInviteCode(' ab-cd 12 ')).toBe('ABCD12')
    expect(normalizeInviteCode('https://portal.test/join/xyZ9k2mn')).toBe('XYZ9K2MN')
    expect(normalizeInviteCode('https://portal.test/join/ab12cd34?x=1')).toBe('AB12CD34')
  })
})
