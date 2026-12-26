import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { savePlatformLink } from './platform.ts'
import { startStudio } from './server.ts'

describe('каталог lessons на свежей установке', () => {
  const roots: string[] = []

  afterAll(async () => {
    for (const root of roots) await rm(root, { recursive: true, force: true })
  })

  it('пишет настройки и не падает с ENOENT, если lessons ещё нет', async () => {
    const previousHeadless = process.env.UITRAINER_HEADLESS
    process.env.UITRAINER_HEADLESS = '1'
    const root = await mkdtemp(path.join(tmpdir(), 'ui-fresh-lessons-'))
    roots.push(root)
    const lessons = path.join(root, 'lessons')
    expect(existsSync(lessons)).toBe(false)
    const studio = await startStudio({
      port: 0,
      open: false,
      lessonsDir: lessons,
      capturesDir: path.join(root, 'captures'),
    })
    const origin = new URL(studio.url).origin
    const headers = { 'X-Studio-Secret': studio.secret, Origin: origin, 'Content-Type': 'application/json' }
    try {
      expect(existsSync(lessons)).toBe(true)
      await rm(lessons, { recursive: true, force: true })
      expect(existsSync(lessons)).toBe(false)

      const saved = await fetch(`${studio.url}api/settings`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ browser: 'chromium' }),
      })
      expect(saved.ok).toBe(true)
      const settingsFile = path.join(lessons, '.studio-settings.json')
      expect(existsSync(settingsFile)).toBe(true)
      expect(JSON.parse(await readFile(settingsFile, 'utf8'))).toMatchObject({ browser: 'chromium', persistentProfile: true })

      await rm(lessons, { recursive: true, force: true })
      const started = await fetch(`${studio.url}api/record/start`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ url: '', lessonName: 'Пробный урок', browser: 'chromium', waitForStart: true }),
      })
      const payload = await started.json() as { error?: string }
      expect(payload.error ?? '').not.toMatch(/ENOENT/)
      expect(existsSync(path.join(lessons, '.studio-settings.json'))).toBe(true)
      if (started.ok) {
        await fetch(`${studio.url}api/record/stop`, { method: 'POST', headers })
      }
    } finally {
      await studio.close()
      if (previousHeadless === undefined) delete process.env.UITRAINER_HEADLESS
      else process.env.UITRAINER_HEADLESS = previousHeadless
    }
  })

  it('сохраняет связь с платформой и отдаёт её после перезапуска', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ui-platform-persist-'))
    roots.push(root)
    const lessons = path.join(root, 'lessons')
    await savePlatformLink(lessons, {
      server: 'https://learn.example',
      token: 'uicst_persist',
      username: 'trainer',
      displayName: 'Тренер',
      courseId: 'c-1',
      courseTitle: 'Демо',
      containsSensitiveData: false,
      expiresAt: null,
      linkedAt: '2026-12-26T00:00:00.000Z',
    })
    const first = await startStudio({
      port: 0,
      open: false,
      lessonsDir: lessons,
      capturesDir: path.join(root, 'captures'),
    })
    try {
      const linked = await fetch(`${first.url}api/platform`)
      expect(await linked.json()).toMatchObject({ connected: true, server: 'https://learn.example', username: 'trainer' })
    } finally {
      await first.close()
    }
    const second = await startStudio({
      port: 0,
      open: false,
      lessonsDir: lessons,
      capturesDir: path.join(root, 'captures'),
    })
    try {
      const linked = await fetch(`${second.url}api/platform`)
      expect(await linked.json()).toMatchObject({ connected: true, displayName: 'Тренер', courseTitle: 'Демо' })
    } finally {
      await second.close()
    }
  })
})
