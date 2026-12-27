import { describe, expect, it } from 'vitest'
import {
  classifyUrl,
  googleDriveDownloadUrl,
  parseGoogleDriveFolderHtml,
  parseGoogleDriveUrl,
  parseYandexDiskUrl,
  resolveYandexDownloadUrl,
  yandexPublicApiUrl,
} from './cloudLinks.ts'

describe('разбор ссылок Яндекс Диска и Google Диска', () => {
  it('узнаёт публичные ссылки Яндекс Диска', () => {
    expect(parseYandexDiskUrl('https://disk.yandex.ru/d/AbCdEf')).toMatchObject({ kind: 'yandex' })
    expect(parseYandexDiskUrl('https://disk.yandex.com/i/xyz')).toMatchObject({ kind: 'yandex' })
    expect(parseYandexDiskUrl('https://yadi.sk/d/folder')).toMatchObject({ kind: 'yandex' })
    expect(parseYandexDiskUrl('https://example.com/file')).toBeNull()
    const api = yandexPublicApiUrl(parseYandexDiskUrl('https://disk.yandex.ru/d/AbCdEf')!, 'download')
    expect(api).toContain('https://cloud-api.yandex.net/v1/disk/public/resources/download')
    expect(api).toContain('public_key=')
  })

  it('узнаёт файлы и папки Google Диска', () => {
    expect(parseGoogleDriveUrl('https://drive.google.com/file/d/FILE123/view')).toEqual({
      kind: 'gdrive',
      id: 'FILE123',
      resource: 'file',
    })
    expect(parseGoogleDriveUrl('https://drive.google.com/open?id=FILE123')).toMatchObject({ id: 'FILE123', resource: 'file' })
    expect(parseGoogleDriveUrl('https://drive.google.com/uc?id=FILE123')).toMatchObject({ id: 'FILE123' })
    expect(parseGoogleDriveUrl('https://drive.google.com/drive/folders/FOLDER99')).toEqual({
      kind: 'gdrive',
      id: 'FOLDER99',
      resource: 'folder',
    })
    expect(googleDriveDownloadUrl('FILE123')).toContain('id=FILE123')
  })

  it('классифицирует видеохостинги отдельно от прямых ссылок', () => {
    expect(classifyUrl('https://youtu.be/abc').kind).toBe('hosting')
    expect(classifyUrl('https://rutube.ru/video/abc').kind).toBe('hosting')
    expect(classifyUrl('https://vk.com/video-1_2').kind).toBe('hosting')
    expect(classifyUrl('https://cdn.example/lesson.mp4').kind).toBe('direct')
  })

  it('читает список файлов из HTML публичной папки Google Диска', () => {
    const html = `
      <div class="flip-entry-title">shot-a.png</div>
      <a href="https://drive.google.com/file/d/AAAAAAAAAA1111111111/view">a</a>
      <div class="flip-entry-title">shot-b.jpg</div>
      <a href="https://drive.google.com/file/d/BBBBBBBBBB2222222222/view">b</a>
    `
    const items = parseGoogleDriveFolderHtml(html)
    expect(items.map((item) => item.id)).toEqual(['AAAAAAAAAA1111111111', 'BBBBBBBBBB2222222222'])
  })
})

describe('разрешение ссылки Яндекс Диска через API', () => {
  it('берёт href из ответа download API', async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input)
      if (url.includes('/download')) {
        return new Response(JSON.stringify({ href: 'https://downloader.disk.yandex.ru/disk/file.mp4' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ type: 'file', name: 'lesson.mp4' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    const resolved = await resolveYandexDownloadUrl(
      parseYandexDiskUrl('https://disk.yandex.ru/d/AbCdEf')!,
      {
        maxBytes: 1024 * 1024,
        allowLoopback: false,
        lookup: async () => ['87.250.250.3'],
        fetchImpl,
      },
    )
    expect(resolved.href).toContain('downloader.disk.yandex.ru')
    expect(resolved.name).toBe('lesson.mp4')
    expect(resolved.type).toBe('file')
  })
})
