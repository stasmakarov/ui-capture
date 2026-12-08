import { describe, expect, it } from 'vitest'
import { normalizeStartUrl } from './startUrl.ts'

describe('normalizeStartUrl', () => {
  it('добавляет https', () => {
    expect(normalizeStartUrl('example.com')).toEqual({ url: 'https://example.com/' })
  })

  it('не меняет http', () => {
    expect(normalizeStartUrl('http://x.ru')).toEqual({ url: 'http://x.ru/' })
  })

  it('протокол-relative', () => {
    expect(normalizeStartUrl('//host/a')).toEqual({ url: 'https://host/a' })
  })

  it('localhost с портом', () => {
    expect(normalizeStartUrl('localhost:8080/app')).toEqual({ url: 'https://localhost:8080/app' })
  })

  it('обрезает пробелы', () => {
    expect(normalizeStartUrl('  example.com/x  ')).toEqual({ url: 'https://example.com/x' })
  })

  it('пусто', () => {
    expect(normalizeStartUrl('  ')).toEqual({ error: 'Укажите адрес сайта' })
  })

  it('запрещённые схемы', () => {
    expect(normalizeStartUrl('javascript:alert(1)')).toEqual({ error: 'Поддерживаются адреса http:// и https://' })
    expect(normalizeStartUrl('file:///c:/x')).toEqual({ error: 'Поддерживаются адреса http:// и https://' })
    expect(normalizeStartUrl('ftp://x')).toEqual({ error: 'Поддерживаются адреса http:// и https://' })
  })
})
