import { createServer, type IncomingMessage } from 'node:http'
import { cp, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { hostname, tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openPackage } from '../package/lessonPackage.ts'
import { exchangeTicket, listPlatformCourses, parseContainsSensitiveData, parsePlatformCourse, parsePlatformCourses, publicLink, publishLesson, readPlatformLink, savePlatformLink } from './platform.ts'
import { fetchPlatformVersion } from './apiVersion.ts'
import { platformFile } from './platformFile.ts'

type Seen = { url: string; headers: IncomingMessage['headers']; body: Buffer }

describe('студия ↔ платформа', () => {
  const seen: Seen[] = []
  let root = ''
  let lessonsDir = ''
  let server = ''
  let close: () => Promise<void> = async () => undefined

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'ui-platform-'))
    lessonsDir = path.join(root, 'lessons')
    await mkdir(lessonsDir, { recursive: true })
    await cp(path.resolve('lessons', 'spisok-zadach'), path.join(lessonsDir, 'spisok-zadach'), { recursive: true })
    const http = createServer((request, response) => {
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('end', () => {
        const body = Buffer.concat(chunks)
        seen.push({ url: request.url ?? '', headers: request.headers, body })
        response.setHeader('Content-Type', 'application/json')
        if (request.url === '/api/studio/exchange') {
          const parsed = JSON.parse(body.toString()) as { ticket: string; existingToken?: string }
          if (parsed.ticket !== 'uictk_good') { response.statusCode = 403; response.end(JSON.stringify({ error: 'Тикет уже использован' })); return }
          const token = parsed.existingToken?.trim() || 'uicst_secret-token'
          response.end(JSON.stringify({ token, username: 'trainer', displayName: 'Тренер Иванова', courseId: 'c-1', courseTitle: 'Демо', containsSensitiveData: true, expiresAt: null }))
          return
        }
        if (request.url === '/api/studio/courses') {
          if (request.headers.authorization !== 'Bearer uicst_secret-token') { response.statusCode = 401; response.end(JSON.stringify({ error: 'Нужен токен' })); return }
          response.end(JSON.stringify([
            { id: 'c-1', title: 'Демо', code: 'demo', description: null, containsSensitiveData: true },
            { id: 'c-legacy', title: 'Старый', code: 'old', containsSensitiveData: null },
            { id: 'c-open', title: 'Открытый', code: 'open', containsSensitiveData: false },
          ]))
          return
        }
        if (request.url === '/api/studio/courses/c-1') {
          response.end(JSON.stringify({ id: 'c-1', title: 'Демо', code: 'demo', containsSensitiveData: true }))
          return
        }
        if (request.url === '/api/lessons/import') {
          response.statusCode = 201
          response.end(JSON.stringify({ lessonId: 'l-1', externalId: 'spisok-zadach', title: 'T', status: 'DRAFT', versionId: 'v-1', versionNo: 1, newLesson: true, url: '/lessons/l-1' }))
          return
        }
        response.statusCode = 404
        response.end('{}')
      })
    })
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', () => resolve()))
    const address = http.address()
    server = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
    close = () => new Promise((resolve) => http.close(() => resolve()))
  })

  afterAll(async () => {
    await close()
    await rm(root, { recursive: true, force: true })
  })

  it('обменивает тикет на токен и хранит его только локально (0600)', async () => {
    await expect(exchangeTicket(lessonsDir, server, 'uictk_bad')).rejects.toThrow('Тикет уже использован')
    const link = await exchangeTicket(lessonsDir, `${server}/`, 'uictk_good', 'c-1')
    expect(link.server).toBe(server)
    expect(link.courseId).toBe('c-1')
    expect(link.containsSensitiveData).toBe(true)
    const stored = await readPlatformLink(lessonsDir)
    expect(stored?.token).toBe('uicst_secret-token')
    expect(stored?.displayName).toBe('Тренер Иванова')
    expect(platformFile(lessonsDir)).toBe(path.join(root, '.studio-platform.json'))
    if (process.platform !== 'win32') {
      expect((await stat(platformFile(lessonsDir))).mode & 0o777).toBe(0o600)
    }
    await expect(stat(path.join(lessonsDir, '.studio-platform.json'))).rejects.toThrow()
    const published = publicLink(stored)
    expect(JSON.stringify(published)).not.toContain('secret-token')
    expect(JSON.stringify(published)).not.toContain('tokenPrefix')
    expect(published).toMatchObject({ connected: true, displayName: 'Тренер Иванова', username: 'trainer', containsSensitiveData: true })
  })

  it('читает containsSensitiveData курса и отдаёт список курсов платформы', async () => {
    expect(parseContainsSensitiveData(true)).toBe(true)
    expect(parseContainsSensitiveData(false)).toBe(false)
    expect(parseContainsSensitiveData(null)).toBeNull()
    expect(parseContainsSensitiveData(undefined)).toBeNull()
    expect(parsePlatformCourse({ id: 'c-legacy', title: 'Старый', containsSensitiveData: null }).containsSensitiveData).toBeNull()
    expect(parsePlatformCourses({ courses: [{ id: 'c-open', title: 'Открытый', containsSensitiveData: false }] })[0]?.containsSensitiveData).toBe(false)
    const stored = await readPlatformLink(lessonsDir)
    expect(stored?.containsSensitiveData).toBe(true)
    const courses = await listPlatformCourses(lessonsDir)
    expect(courses).toEqual([
      { id: 'c-1', title: 'Демо', code: 'demo', description: null, containsSensitiveData: true },
      { id: 'c-legacy', title: 'Старый', code: 'old', description: null, containsSensitiveData: null },
      { id: 'c-open', title: 'Открытый', code: 'open', description: null, containsSensitiveData: false },
    ])
    const request = seen.find((item) => item.url === '/api/studio/courses')
    expect(request?.headers.authorization).toBe('Bearer uicst_secret-token')
  })

  it('«Опубликовать на сервер» отправляет проверяемый .lesson.zip с Bearer-токеном и курсом', async () => {
    const result = await publishLesson(lessonsDir, 'spisok-zadach', { withTrainer: false })
    expect(result.status).toBe('DRAFT')
    expect(result.adminUrl).toBe(`${server}/lessons/l-1`)
    const request = seen.find((item) => item.url === '/api/lessons/import')!
    expect(request.headers.authorization).toBe('Bearer uicst_secret-token')
    expect(request.headers['x-course-id']).toBe('c-1')
    expect(request.headers['content-type']).toBe('application/zip')
    const opened = openPackage(new Uint8Array(request.body))
    expect(opened.lesson.id).toBe('spisok-zadach')
    expect(opened.manifest.files.length).toBeGreaterThan(1)
  })

  it('переносит токен из каталога уроков в папку данных и удаляет старую копию', async () => {
    const home = path.join(root, 'moved')
    const lessons = path.join(home, 'lessons')
    await mkdir(lessons, { recursive: true })
    const legacy = path.join(lessons, '.studio-platform.json')
    await writeFile(legacy, JSON.stringify({
      server: 'http://127.0.0.1:9',
      token: 'uicst_legacy',
      username: 't',
      displayName: null,
      courseId: null,
      courseTitle: null,
      expiresAt: null,
      linkedAt: '2020-01-01T00:00:00.000Z',
    }))
    const link = await readPlatformLink(lessons)
    expect(link?.token).toBe('uicst_legacy')
    expect(platformFile(lessons)).toBe(path.join(home, '.studio-platform.json'))
    await expect(stat(legacy)).rejects.toThrow()
    if (process.platform !== 'win32') {
      expect((await stat(platformFile(lessons))).mode & 0o777).toBe(0o600)
    }
  })

  it('если токен уже в папке данных, файл в каталоге уроков удаляется', async () => {
    const home = path.join(root, 'both')
    const lessons = path.join(home, 'lessons')
    await mkdir(lessons, { recursive: true })
    const legacy = path.join(lessons, '.studio-platform.json')
    const body = (token: string) => JSON.stringify({
      server: 'http://127.0.0.1:9',
      token,
      username: 't',
      displayName: null,
      courseId: null,
      courseTitle: null,
      expiresAt: null,
      linkedAt: '2020-01-01T00:00:00.000Z',
    })
    await writeFile(platformFile(lessons), body('uicst_new'))
    await writeFile(legacy, body('uicst_old'))
    expect((await readPlatformLink(lessons))?.token).toBe('uicst_new')
    await expect(stat(legacy)).rejects.toThrow()
  })

  it('при обмене тикета передаёт deviceName и existingToken того же сервера', async () => {
    const home = path.join(root, 'device-link')
    const lessons = path.join(home, 'lessons')
    await mkdir(lessons, { recursive: true })
    const exchanges = () => seen.filter((item) => item.url === '/api/studio/exchange')
    const before = exchanges().length
    await exchangeTicket(lessons, server, 'uictk_good')
    const first = JSON.parse(exchanges()[before]!.body.toString()) as { ticket: string; deviceName?: string; existingToken?: string }
    expect(first.ticket).toBe('uictk_good')
    expect(first.deviceName).toBe(hostname())
    expect(first.existingToken).toBeUndefined()
    expect(JSON.stringify(first)).not.toContain('secret-token')

    await exchangeTicket(lessons, `${server}/`, 'uictk_good')
    const second = JSON.parse(exchanges()[before + 1]!.body.toString()) as { ticket: string; deviceName?: string; existingToken?: string }
    expect(second.deviceName).toBe(hostname())
    expect(second.existingToken).toBe('uicst_secret-token')
    expect((await readPlatformLink(lessons))?.token).toBe('uicst_secret-token')
  })

  it('не передаёт existingToken, если сохранённая связь относится к другому серверу', async () => {
    const home = path.join(root, 'other-server')
    const lessons = path.join(home, 'lessons')
    await mkdir(lessons, { recursive: true })
    await savePlatformLink(lessons, {
      server: 'http://127.0.0.1:9',
      token: 'uicst_other-server',
      username: 'trainer',
      displayName: 'Тренер',
      courseId: null,
      courseTitle: null,
      containsSensitiveData: null,
      expiresAt: null,
      linkedAt: '2020-01-01T00:00:00.000Z',
    })
    const before = seen.filter((item) => item.url === '/api/studio/exchange').length
    await exchangeTicket(lessons, server, 'uictk_good')
    const body = JSON.parse(seen.filter((item) => item.url === '/api/studio/exchange')[before]!.body.toString()) as { deviceName?: string; existingToken?: string }
    expect(body.deviceName).toBe(hostname())
    expect(body.existingToken).toBeUndefined()
    expect(JSON.stringify(body)).not.toContain('uicst_other-server')
  })

  it('хранит и мигрирует .studio-platform.json в UITRAINER_PLATFORM_DIR (вне папки данных)', async () => {
    const prevEnv = process.env.UITRAINER_PLATFORM_DIR
    const appData = path.join(root, 'appdata-roaming')
    const docsDir = path.join(root, 'documents-data')
    const lessons = path.join(docsDir, 'lessons')
    await mkdir(lessons, { recursive: true })
    const oldInDocs = path.join(docsDir, '.studio-platform.json')
    await writeFile(oldInDocs, JSON.stringify({
      server: 'http://127.0.0.1:9',
      token: 'uicst_from_docs',
      username: 't',
      displayName: 'Тренер',
      courseId: null,
      courseTitle: null,
      containsSensitiveData: null,
      expiresAt: null,
      linkedAt: '2026-01-01T00:00:00.000Z',
    }))
    try {
      process.env.UITRAINER_PLATFORM_DIR = appData
      expect(platformFile(lessons)).toBe(path.join(appData, '.studio-platform.json'))
      const migrated = await readPlatformLink(lessons)
      expect(migrated?.token).toBe('uicst_from_docs')
      expect((await stat(path.join(appData, '.studio-platform.json'))).isFile()).toBe(true)
      await expect(stat(oldInDocs)).rejects.toThrow()

      // Если прежний каталог вообще отсутствует/недоступен, сохранение в UITRAINER_PLATFORM_DIR все равно работает
      const missingLessons = path.join(root, 'nonexistent-docs', 'lessons')
      await savePlatformLink(missingLessons, {
        server: 'http://127.0.0.1:10',
        token: 'uicst_in_appdata',
        username: 't',
        displayName: 'Тренер',
        courseId: null,
        courseTitle: null,
        containsSensitiveData: null,
        expiresAt: null,
        linkedAt: '2026-01-01T00:00:00.000Z',
      })
      const saved = await readPlatformLink(missingLessons)
      expect(saved?.token).toBe('uicst_in_appdata')
      await expect(stat(path.join(root, 'nonexistent-docs'))).rejects.toThrow()
    } finally {
      if (prevEnv === undefined) delete process.env.UITRAINER_PLATFORM_DIR
      else process.env.UITRAINER_PLATFORM_DIR = prevEnv
    }
  })

  it('fetchPlatformVersion не зависает по таймауту, а exchangeTicket не блокируется на /api/version', async () => {
    const stalledSockets: import('node:http').ServerResponse[] = []
    const stalledHttp = createServer((req, res) => {
      if (req.url === '/api/version') {
        stalledSockets.push(res)
        return
      }
      if (req.url === '/api/studio/exchange') {
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({
          token: 'uicst_fast',
          username: 'trainer',
          displayName: 'Тренер',
          courseId: null,
          courseTitle: null,
          containsSensitiveData: null,
          expiresAt: null,
        }))
        return
      }
      res.statusCode = 404
      res.end('{}')
    })
    await new Promise<void>((resolve) => stalledHttp.listen(0, '127.0.0.1', () => resolve()))
    const addr = stalledHttp.address()
    const stalledServer = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`
    const home = path.join(root, 'stalled-version')
    const lessons = path.join(home, 'lessons')
    await mkdir(lessons, { recursive: true })
    try {
      const startedVersion = Date.now()
      const versionInfo = await fetchPlatformVersion(stalledServer, 120)
      expect(versionInfo).toBeNull()
      expect(Date.now() - startedVersion).toBeLessThan(1500)

      const startedExchange = Date.now()
      const link = await exchangeTicket(lessons, stalledServer, 'uictk_good')
      expect(link.token).toBe('uicst_fast')
      expect(Date.now() - startedExchange).toBeLessThan(1500)
      expect((await readPlatformLink(lessons))?.token).toBe('uicst_fast')
    } finally {
      for (const res of stalledSockets) res.destroy()
      await new Promise<void>((resolve) => stalledHttp.close(() => resolve()))
    }
  })
})
