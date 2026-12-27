import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { startStudio } from './server.ts'
import { hasDotSegment, isInsideRoot } from './safePath.ts'

const TOKEN = 'uicst_super-secret-token'
const EVIL_PATH = '/tmp/uitrainer-not-a-browser'

describe('путь внутри каталога', () => {
  it('не считает соседа с тем же префиксом внутренним файлом', () => {
    expect(isInsideRoot('/data/lessons', '/data/lessons/a.txt')).toBe(true)
    expect(isInsideRoot('/data/lessons', '/data/lessons')).toBe(true)
    expect(isInsideRoot('/data/lessons', '/data/lessons-secret/a.txt')).toBe(false)
    expect(isInsideRoot('/data/lessons', '/etc/passwd')).toBe(false)
    expect(hasDotSegment('/data/lessons', '/data/lessons/.studio-platform.json')).toBe(true)
    expect(hasDotSegment('/data/lessons', '/data/lessons/id/.hidden')).toBe(true)
    expect(hasDotSegment('/data/lessons', '/data/lessons/id/lesson.json')).toBe(false)
  })
})

describe('локальный сервер студии', () => {
  const data = mkdtemp(path.join(tmpdir(), 'ui-studio-sec-'))
  let root = ''
  let lessons = ''
  let base = ''
  let secret = ''
  let origin = ''
  let close: () => Promise<void> = async () => undefined

  afterAll(async () => {
    await close()
    if (root) await rm(root, { recursive: true, force: true })
  })

  it('требует секрет и непустой Origin на изменениях, не отдаёт токен и не выпускает из каталога', async () => {
    root = await data
    lessons = path.join(root, 'lessons')
    const sibling = path.join(root, 'lessons-secret')
    const staticDir = path.join(root, 'static')
    const staticSibling = path.join(root, 'static-secret')
    await mkdir(lessons, { recursive: true })
    await mkdir(path.join(lessons, 'topic'), { recursive: true })
    await mkdir(sibling, { recursive: true })
    await mkdir(staticDir, { recursive: true })
    await mkdir(staticSibling, { recursive: true })
    await writeFile(path.join(lessons, 'visible.txt'), 'visible')
    await writeFile(path.join(lessons, 'topic', 'note.txt'), 'note')
    await writeFile(path.join(sibling, 'secret.txt'), 'sibling-secret')
    await writeFile(path.join(staticDir, 'app.js'), 'app-js')
    await writeFile(path.join(staticDir, 'index.html'), '<p>index</p>')
    await writeFile(path.join(staticSibling, 'secret.txt'), 'static-sibling-secret')
    await writeFile(path.join(lessons, '.studio-platform.json'), JSON.stringify({
      server: 'http://127.0.0.1:9',
      token: TOKEN,
      username: 't',
      displayName: null,
      courseId: null,
      courseTitle: null,
      expiresAt: null,
      linkedAt: '2020-01-01T00:00:00.000Z',
    }))
    await writeFile(path.join(lessons, '.studio-settings.json'), JSON.stringify({ browser: 'custom', executablePath: '/opt/saved-browser' }))
    await mkdir(path.join(lessons, 'demo'), { recursive: true })
    await writeFile(path.join(lessons, 'demo', 'keep.txt'), 'keep')

    const studio = await startStudio({
      port: 0,
      open: false,
      lessonsDir: lessons,
      capturesDir: path.join(root, 'captures'),
      staticDir,
    })
    close = studio.close
    base = studio.url
    secret = studio.secret
    origin = new URL(base).origin

    const moved = JSON.parse(await readFile(path.join(root, '.studio-platform.json'), 'utf8')) as { token: string }
    expect(moved.token).toBe(TOKEN)
    await expect(readFile(path.join(lessons, '.studio-platform.json'), 'utf8')).rejects.toThrow()

    const session = await fetch(`${base}api/session`)
    expect(session.status).toBe(200)
    expect(await session.json()).toEqual({ secret })
    const foreignSession = await fetch(`${base}api/session`, { headers: { Origin: 'http://evil.example' } })
    expect(foreignSession.status).toBe(403)
    expect(await foreignSession.text()).not.toContain(secret)

    expect((await fetch(`${base}api/lessons`)).status).toBe(200)

    const mutating = [
      ['POST', 'api/import'],
      ['POST', 'api/lessons/from-screenshots'],
      ['POST', 'api/lessons/from-screenshots-url'],
      ['POST', 'api/video-sessions'],
      ['POST', 'api/video-sessions/from-url'],
      ['POST', 'api/video-sessions/123e4567-e89b-42d3-a456-426614174000/slice'],
      ['POST', 'api/video-sessions/123e4567-e89b-42d3-a456-426614174000/cancel'],
      ['POST', 'api/video-sessions/123e4567-e89b-42d3-a456-426614174000/lesson'],
      ['POST', 'api/video-sessions/123e4567-e89b-42d3-a456-426614174000/frame'],
      ['DELETE', 'api/video-sessions/123e4567-e89b-42d3-a456-426614174000'],
      ['POST', 'api/lessons/demo/screens'],
      ['PUT', 'api/lessons/demo/screens/s1/image'],
      ['DELETE', 'api/lessons/demo/screens/s1'],
      ['DELETE', 'api/lessons/demo'],
      ['POST', 'api/lessons/demo/publish'],
      ['POST', 'api/platform/link'],
      ['POST', 'api/record/start'],
      ['POST', 'api/record/begin'],
      ['POST', 'api/record/stop'],
      ['POST', 'api/record/recoveries/demo/restore'],
      ['DELETE', 'api/record/recoveries/demo'],
    ] as const
    for (const [method, pathname] of mutating) {
      const denied = await fetch(`${base}${pathname}`, { method, headers: { Origin: origin } })
      expect(denied.status, pathname).toBe(403)
      expect(await denied.json()).toMatchObject({ error: 'Нужен секрет этой студии' })
    }
    await expect(readFile(path.join(lessons, 'demo', 'keep.txt'), 'utf8')).resolves.toBe('keep')

    for (const badOrigin of [undefined, '', 'null', 'Null'] as const) {
      const headers: Record<string, string> = { 'X-Studio-Secret': secret }
      if (badOrigin !== undefined) headers.Origin = badOrigin
      const denied = await fetch(`${base}api/lessons/demo`, { method: 'DELETE', headers })
      expect(denied.status, `origin ${badOrigin}`).toBe(403)
      expect(await denied.json()).toMatchObject({ error: 'Запрос на изменение без Origin отклонён' })
    }
    await expect(readFile(path.join(lessons, 'demo', 'keep.txt'), 'utf8')).resolves.toBe('keep')

    const removed = await fetch(`${base}api/lessons/demo`, {
      method: 'DELETE',
      headers: { 'X-Studio-Secret': secret, Origin: origin },
    })
    expect(removed.status).toBe(200)
    await expect(readFile(path.join(lessons, 'demo', 'keep.txt'), 'utf8')).rejects.toThrow()

    const mismatch = await fetch(`${base}api/platform/link`, {
      method: 'POST',
      headers: { 'X-Studio-Secret': secret, Origin: 'http://evil.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ server: 'http://127.0.0.1:9', ticket: 'uictk_x' }),
    })
    expect(mismatch.status).toBe(403)
    expect(await mismatch.text()).toContain('evil.example')

    const fromStudio = await fetch(`${base}api/platform/link`, {
      method: 'POST',
      headers: { 'X-Studio-Secret': secret, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ server: 'http://127.0.0.1:1', ticket: 'uictk_x' }),
      signal: AbortSignal.timeout(3000),
    })
    expect(fromStudio.status).not.toBe(403)
    expect(await fromStudio.text()).not.toContain(TOKEN)

    const savedSettings = path.join(lessons, '.studio-settings.json')
    const evilStart = await fetch(`${base}api/record/start`, {
      method: 'POST',
      headers: { 'X-Studio-Secret': secret, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.com', browser: 'custom', executablePath: EVIL_PATH }),
    })
    expect(evilStart.status).toBe(400)
    expect(await evilStart.text()).toContain('нельзя передать')
    expect(await readFile(savedSettings, 'utf8')).not.toContain(EVIL_PATH)
    expect(JSON.parse(await readFile(savedSettings, 'utf8'))).toMatchObject({ executablePath: '/opt/saved-browser' })

    const evilBrowser = await fetch(`${base}api/record/start`, {
      method: 'POST',
      headers: { 'X-Studio-Secret': secret, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.com', browser: 'chrome', executablePath: EVIL_PATH }),
    })
    expect(evilBrowser.status).toBe(400)
    expect(await readFile(savedSettings, 'utf8')).not.toContain(EVIL_PATH)

    const evilGost = await fetch(`${base}api/record/start`, {
      method: 'POST',
      headers: { 'X-Studio-Secret': secret, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: '', browser: 'chromium-gost', executablePath: EVIL_PATH }),
    })
    expect(evilGost.status).toBe(400)
    expect(await evilGost.text()).toContain('нельзя передать')
    expect(await readFile(savedSettings, 'utf8')).not.toContain(EVIL_PATH)

    const evilBegin = await fetch(`${base}api/record/begin`, {
      method: 'POST',
      headers: { 'X-Studio-Secret': secret, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tabId: 'tab-1', executablePath: EVIL_PATH }),
    })
    expect(evilBegin.status).toBe(400)
    expect(await evilBegin.text()).toContain('нельзя передать')

    const evilBeginProfile = await fetch(`${base}api/record/begin`, {
      method: 'POST',
      headers: { 'X-Studio-Secret': secret, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tabId: 'tab-1', profilePath: EVIL_PATH }),
    })
    expect(evilBeginProfile.status).toBe(400)
    expect(await evilBeginProfile.text()).toContain('профил')

    const dotfile = await fetch(`${base}lessons/.studio-platform.json`)
    expect(dotfile.status).toBe(404)
    const settingsFile = await fetch(`${base}lessons/.studio-settings.json`)
    expect(settingsFile.status).toBe(404)
    expect(await settingsFile.text()).not.toContain('saved-browser')
    await writeFile(path.join(lessons, '.studio-platform.json'), `leaked ${TOKEN}`)
    await writeFile(path.join(lessons, 'topic', '.hidden'), 'hidden-dot')
    const planted = await fetch(`${base}lessons/.studio-platform.json`)
    expect(planted.status).toBe(404)
    expect(await planted.text()).not.toContain(TOKEN)
    const nestedDot = await fetch(`${base}lessons/topic/.hidden`)
    expect(nestedDot.status).toBe(404)
    const encodedDot = await fetch(`${base}lessons/%2estudio-platform.json`)
    expect(encodedDot.status).toBe(404)
    expect(await encodedDot.text()).not.toContain(TOKEN)

    expect(await (await fetch(`${base}lessons/visible.txt`)).text()).toBe('visible')
    expect(await (await fetch(`${base}lessons/topic/note.txt`)).text()).toBe('note')

    const escaped = await fetch(`${base}lessons/%2e%2e%2flessons-secret/secret.txt`)
    expect(escaped.status).toBe(404)
    expect(await escaped.text()).not.toContain('sibling-secret')
    const tokenEscape = await fetch(`${base}lessons/%2e%2e%2f.studio-platform.json`)
    expect(tokenEscape.status).toBe(404)
    expect(await tokenEscape.text()).not.toContain(TOKEN)
    const nestedEscape = await fetch(`${base}lessons/topic/%2e%2e%2f%2e%2e%2flessons-secret/secret.txt`)
    expect(nestedEscape.status).toBe(404)
    expect(await nestedEscape.text()).not.toContain('sibling-secret')

    expect(await (await fetch(`${base}app.js`)).text()).toBe('app-js')
    const staticEncoded = await fetch(`${base}%2e%2e%2fstatic-secret/secret.txt`)
    expect(staticEncoded.status).toBe(404)
    expect(await staticEncoded.text()).not.toContain('static-sibling-secret')
  })
})

describe('видеосессии: идентификатор, traversal и контейнер', () => {
  it('отклоняет неверный UUID, traversal и недопустимое расширение', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ui-studio-video-sec-'))
    const lessons = path.join(root, 'lessons')
    await mkdir(lessons, { recursive: true })
    const studio = await startStudio({
      port: 0,
      open: false,
      lessonsDir: lessons,
      capturesDir: path.join(root, 'captures'),
    })
    const origin = new URL(studio.url).origin
    const auth = { 'X-Studio-Secret': studio.secret, Origin: origin }
    try {
      const badId = await fetch(`${studio.url}api/video-sessions/not-a-uuid`)
      expect(badId.status).toBe(400)

      const traversal = await fetch(`${studio.url}api/video-sessions/..%2F..%2Flessons`)
      expect(traversal.status).toBe(400)
      expect(await traversal.text()).not.toContain('studio-settings')

      const unknown = await fetch(`${studio.url}api/video-sessions/123e4567-e89b-42d3-a456-426614174000`)
      expect(unknown.status).toBe(404)

      const disallowed = await fetch(`${studio.url}api/video-sessions?filename=payload.exe`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/octet-stream' },
        body: Buffer.from('not-a-video'),
      })
      expect(disallowed.status).toBe(400)

      const traversalName = await fetch(`${studio.url}api/video-sessions?filename=..%2Fsecret.mp4`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/octet-stream' },
        body: Buffer.from('not-a-video'),
      })
      expect(traversalName.status).toBe(400)
    } finally {
      await studio.close()
      await rm(root, { recursive: true, force: true })
    }
  })
})
