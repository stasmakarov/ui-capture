import { afterEach, describe, expect, it, vi } from 'vitest'
import { isValidInn, isValidSnils } from './checksum.ts'
import { suggestReplacements } from './generate.ts'

describe('локальный генератор замен', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('сохраняет формат телефона, email, ИНН, СНИЛС, даты, ФИО и ОПФ', () => {
    const suggestions = suggestReplacements({
      items: [
        { real: '+7 (495) 123-45-67', category: 'phone' },
        { real: 'ivan.petrov@company.ru', category: 'email' },
        { real: '7707083893', category: 'inn' },
        { real: '500100732259', category: 'inn' },
        { real: '112-233-445 95', category: 'snils' },
        { real: '01.02.2026', category: 'date' },
        { real: '2026-02-01', category: 'date' },
        { real: '01/02/2026', category: 'date' },
        { real: 'Иванов Иван Иванович', category: 'person_fio' },
        { real: 'Иванов И. И.', category: 'person_initials' },
        { real: 'ООО «Ромашка»', category: 'org' },
        { real: 'ИП Петров А. В.', category: 'org' },
      ],
    })
    const byReal = Object.fromEntries(suggestions.map((item) => [item.real, item]))
    expect(byReal['+7 (495) 123-45-67']?.fake).toMatch(/^\+7 \(\d{3}\) \d{3}-\d{2}-\d{2}$/)
    expect(byReal['+7 (495) 123-45-67']?.fake).not.toBe('+7 (495) 123-45-67')
    expect(byReal['ivan.petrov@company.ru']?.fake).toMatch(/^[a-z0-9._-]+@(example\.ru|example\.com|test-org\.ru)$/)
    expect(byReal['7707083893']?.fake).toMatch(/^\d{10}$/)
    expect(isValidInn(byReal['7707083893']!.fake)).toBe(true)
    expect(byReal['500100732259']?.fake).toMatch(/^\d{12}$/)
    expect(isValidInn(byReal['500100732259']!.fake)).toBe(true)
    expect(byReal['112-233-445 95']?.fake).toMatch(/^\d{3}-\d{3}-\d{3} \d{2}$/)
    expect(isValidSnils(byReal['112-233-445 95']!.fake)).toBe(true)
    expect(byReal['01.02.2026']?.fake).toMatch(/^\d{2}\.\d{2}\.\d{4}$/)
    expect(byReal['2026-02-01']?.fake).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(byReal['01/02/2026']?.fake).toMatch(/^\d{2}\/\d{2}\/\d{4}$/)
    expect(byReal['Иванов Иван Иванович']?.fake.split(' ')).toHaveLength(3)
    expect(byReal['Иванов И. И.']?.fake).toMatch(/^[А-ЯЁ][а-яё]+ [А-ЯЁ]\. [А-ЯЁ]\.$/)
    expect(byReal['ООО «Ромашка»']?.fake).toMatch(/^ООО «.+»$/)
    expect(byReal['ИП Петров А. В.']?.fake).toMatch(/^ИП /)
  })

  it('держит уникальность внутри списка и словаря', () => {
    const items = Array.from({ length: 14 }, (_, index) => ({
      real: `Сотрудник ${index + 1} Тестов`,
      category: 'person_fio' as const,
      groupKey: 'owner',
    }))
    const suggestions = suggestReplacements({
      items,
      existingFakes: ['Соколов Пётр Иванович'],
    })
    const fakes = suggestions.map((item) => item.fake)
    expect(new Set(fakes).size).toBe(14)
    expect(fakes).not.toContain('Соколов Пётр Иванович')
    expect(suggestions.every((item) => item.fake !== item.real)).toBe(true)
  })

  it('не делает сетевых вызовов', () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('сеть запрещена')
    })
    vi.stubGlobal('fetch', fetchSpy)
    const xhr = vi.fn()
    vi.stubGlobal('XMLHttpRequest', xhr)
    const suggestions = suggestReplacements({
      items: [{ real: 'ООО «Ромашка»', category: 'org' }, { real: 'ivan@company.ru', category: 'email' }],
    })
    expect(suggestions).toHaveLength(2)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(xhr).not.toHaveBeenCalled()
  })
})
