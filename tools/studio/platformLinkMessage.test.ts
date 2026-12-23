import { describe, expect, it } from 'vitest'
import { platformLinkErrorMessage } from './platformLinkMessage.ts'

describe('platformLinkErrorMessage', () => {
  it('возвращает текст сервера', () => {
    expect(platformLinkErrorMessage(403, { error: 'Тикет уже использован' })).toBe('Тикет уже использован')
  })

  it('подсказывает про истёкший тикет при ошибке 500', () => {
    expect(platformLinkErrorMessage(500, null)).toMatch(/истёк|использован/i)
  })
})