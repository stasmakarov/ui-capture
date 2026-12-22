import { describe, expect, it } from 'vitest'
import { normalizeStartUrl, normalizeStudioStartUrl } from './startUrl.ts'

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

  it('в студии пустой адрес открывает пустую вкладку', () => {
    expect(normalizeStudioStartUrl('  ')).toEqual({ url: 'about:blank' })
    expect(normalizeStudioStartUrl('example.com')).toEqual({ url: 'https://example.com/' })
  })

  it('запрещённые схемы', () => {
    expect(normalizeStartUrl('javascript:alert(1)')).toEqual({ error: 'Поддерживаются адреса http:// и https://' })
    expect(normalizeStartUrl('javascript:1')).toEqual({ error: 'Поддерживаются адреса http:// и https://' })
    expect(normalizeStartUrl('vbscript:12')).toEqual({ error: 'Поддерживаются адреса http:// и https://' })
    expect(normalizeStartUrl('data:text/html,x')).toEqual({ error: 'Поддерживаются адреса http:// и https://' })
    expect(normalizeStartUrl('about:blank')).toEqual({ error: 'Поддерживаются адреса http:// и https://' })
    expect(normalizeStartUrl('file:///c:/x')).toEqual({ error: 'Поддерживаются адреса http:// и https://' })
    expect(normalizeStartUrl('ftp://x')).toEqual({ error: 'Поддерживаются адреса http:// и https://' })
  })

  it('host:port без схемы', () => {
    expect(normalizeStartUrl('localhost:8080/app')).toEqual({ url: 'https://localhost:8080/app' })
    expect(normalizeStartUrl('example.com:8443')).toEqual({ url: 'https://example.com:8443/' })
    expect(normalizeStartUrl('10.0.0.5:3000/x')).toEqual({ url: 'https://10.0.0.5:3000/x' })
    expect(normalizeStartUrl('[::1]:8080')).toEqual({ url: 'https://[::1]:8080/' })
    expect(normalizeStartUrl('myserver:8080')).toEqual({ url: 'https://myserver:8080/' })
    expect(normalizeStartUrl('intranet:80')).toEqual({ url: 'https://intranet:80/' })
  })
})
