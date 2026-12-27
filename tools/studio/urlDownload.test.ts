import { createServer } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  UrlDownloadError,
  assertPublicHttpUrl,
  detectKindFromBytes,
  downloadUrlToBuffer,
  downloadUrlToFile,
  isBlockedIp,
  kindFromHints,
  parseHttpUrl,
  parseUrlList,
} from './urlDownload.ts'

const temps: string[] = []

afterEach(async () => {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('проверка URL и SSRF', () => {
  it('принимает только http и https', () => {
    expect(parseHttpUrl('https://example.com/a.mp4').hostname).toBe('example.com')
    expect(() => parseHttpUrl('file:///etc/passwd')).toThrow(UrlDownloadError)
    expect(() => parseHttpUrl('ftp://example.com/a')).toThrow(/http и https/)
    expect(() => parseHttpUrl('javascript:alert(1)')).toThrow(UrlDownloadError)
  })

  it('блокирует loopback, link-local, RFC1918 и IPv6 ULA', () => {
    expect(isBlockedIp('127.0.0.1', false)).toBe(true)
    expect(isBlockedIp('10.1.2.3', false)).toBe(true)
    expect(isBlockedIp('192.168.0.10', false)).toBe(true)
    expect(isBlockedIp('172.16.5.1', false)).toBe(true)
    expect(isBlockedIp('169.254.1.1', false)).toBe(true)
    expect(isBlockedIp('8.8.8.8', false)).toBe(false)
    expect(isBlockedIp('::1', false)).toBe(true)
    expect(isBlockedIp('fc00::1', false)).toBe(true)
    expect(isBlockedIp('fe80::1', false)).toBe(true)
    expect(isBlockedIp('::ffff:127.0.0.1', false)).toBe(true)
    expect(isBlockedIp('127.0.0.1', true)).toBe(false)
  })

  it('отклоняет hostname, который резолвится во внутренний адрес', async () => {
    await expect(assertPublicHttpUrl('https://intranet.example/video.mp4', {
      allowLoopback: false,
      lookup: async () => ['10.0.0.8'],
    })).rejects.toThrow(/внутренний или локальный/)
  })

  it('разрешает loopback только через тестовый флаг', async () => {
    await expect(assertPublicHttpUrl('http://127.0.0.1/file.png', { allowLoopback: false })).rejects.toThrow(/локальн|внутренний/)
    await expect(assertPublicHttpUrl('http://127.0.0.1/file.png', { allowLoopback: true })).resolves.toMatchObject({ hostname: '127.0.0.1' })
  })
})

describe('определение типа файла', () => {
  it('читает magic bytes PNG, ZIP и MP4', () => {
    expect(detectKindFromBytes(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('png')
    expect(detectKindFromBytes(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe('zip')
    const mp4 = Buffer.alloc(12)
    mp4.write('ftyp', 4)
    mp4.write('isom', 8)
    expect(detectKindFromBytes(mp4)).toBe('mp4')
  })

  it('учитывает Content-Disposition и путь URL', () => {
    expect(kindFromHints({ fileName: 'shot.JPG' })).toBe('jpeg')
    expect(kindFromHints({ url: 'https://cdn.example/pack.zip' })).toBe('zip')
    expect(kindFromHints({ contentType: 'video/webm' })).toBe('webm')
  })

  it('разбирает список ссылок', () => {
    expect(parseUrlList(' https://a.example/1.png \n\nhttps://a.example/2.png ')).toEqual([
      'https://a.example/1.png',
      'https://a.example/2.png',
    ])
  })
})

describe('скачивание с локального сервера', () => {
  it('скачивает файл, ограничивает размер и чистит временный файл при ошибке', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
    const server = createServer((request, response) => {
      if (request.url === '/ok.png') {
        response.writeHead(200, {
          'Content-Type': 'image/png',
          'Content-Disposition': 'attachment; filename="shot.png"',
        })
        response.end(png)
        return
      }
      if (request.url === '/big.bin') {
        response.writeHead(200, { 'Content-Length': '100' })
        response.end(Buffer.alloc(100, 1))
        return
      }
      if (request.url === '/redir') {
        response.writeHead(302, { Location: '/ok.png' })
        response.end()
        return
      }
      response.writeHead(404)
      response.end()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    const port = typeof address === 'object' && address ? address.port : 0
    const dir = await mkdtemp(path.join(tmpdir(), 'ui-url-dl-'))
    temps.push(dir)
    try {
      const downloaded = await downloadUrlToBuffer(`http://127.0.0.1:${port}/redir`, {
        maxBytes: 1024,
        allowLoopback: true,
      })
      expect(downloaded.fileName).toBe('shot.png')
      expect(downloaded.bytes.equals(png)).toBe(true)

      await expect(downloadUrlToBuffer(`http://127.0.0.1:${port}/big.bin`, {
        maxBytes: 10,
        allowLoopback: true,
      })).rejects.toThrow(/слишком большой/)

      const dest = path.join(dir, 'out.bin')
      await downloadUrlToFile(`http://127.0.0.1:${port}/ok.png`, dest, {
        maxBytes: 1024,
        allowLoopback: true,
      })
      expect((await readFile(dest)).equals(png)).toBe(true)
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
    }
  })

  it('проверяет SSRF на редиректе', async () => {
    const server = createServer((_request, response) => {
      response.writeHead(302, { Location: 'http://127.0.0.1/secret' })
      response.end()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    const port = typeof address === 'object' && address ? address.port : 0
    try {
      await expect(downloadUrlToBuffer(`http://example.test:${port}/start`, {
        maxBytes: 1024,
        allowLoopback: false,
        lookup: async (hostname) => hostname === 'example.test' ? ['8.8.8.8'] : ['127.0.0.1'],
        fetchImpl: async () => new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1/secret' } }),
      })).rejects.toThrow(/локальн|внутренний/)
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
    }
  })
})
