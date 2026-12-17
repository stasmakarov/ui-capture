import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startStudio } from './server.ts'
import { studioBrowserProfileDir } from './studioPaths.ts'

const root = await mkdtemp(path.join(tmpdir(), 'ui-profile-e2e-'))

describe('сброс постоянного профиля', () => {
  let base = ''
  let secret = ''
  let origin = ''
  let close: () => Promise<void> = async () => undefined
  const previousHeadless = process.env.UITRAINER_HEADLESS

  beforeAll(async () => {
    process.env.UITRAINER_HEADLESS = '1'
    const lessons = path.join(root, 'lessons')
    await mkdir(lessons, { recursive: true })
    const studio = await startStudio({
      port: 0,
      open: false,
      lessonsDir: lessons,
      capturesDir: path.join(root, 'captures'),
    })
    close = studio.close
    base = studio.url
    secret = studio.secret
    origin = new URL(base).origin
  })

  afterAll(async () => {
    await close()
    if (previousHeadless === undefined) delete process.env.UITRAINER_HEADLESS
    else process.env.UITRAINER_HEADLESS = previousHeadless
    await rm(root, { recursive: true, force: true })
  })

  function headers(): Record<string, string> {
    return { 'X-Studio-Secret': secret, Origin: origin, 'Content-Type': 'application/json' }
  }

  it('не сбрасывает профиль во время записи и удаляет его после', async () => {
    const siteDir = path.join(root, 'site')
    await mkdir(siteDir, { recursive: true })
    await writeFile(path.join(siteDir, 'index.html'), '<!DOCTYPE html><html><body><p>Вход</p></body></html>')
    const site = await new Promise<{ url: string; close: () => Promise<void> }>((resolve) => {
      const server = createServer(async (_request, response) => {
        response.setHeader('Content-Type', 'text/html; charset=utf-8')
        response.end(await readFile(path.join(siteDir, 'index.html')))
      })
      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        const port = typeof address === 'object' && address ? address.port : 0
        resolve({ url: `http://127.0.0.1:${port}/`, close: () => new Promise((done) => server.close(() => done())) })
      })
    })
    const profile = studioBrowserProfileDir(root)
    try {
      const started = await fetch(`${base}api/record/start`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({
          url: site.url,
          lessonName: 'Профиль',
          browser: 'chromium',
          waitForStart: true,
          persistentProfile: true,
        }),
      })
      expect(started.status).toBe(200)
      const entries = await readdir(profile)
      expect(entries.length).toBeGreaterThan(0)

      const blocked = await fetch(`${base}api/record/profile/reset`, { method: 'POST', headers: headers() })
      expect(blocked.status).toBe(409)
      expect((await readdir(profile)).length).toBeGreaterThan(0)

      const stopped = await fetch(`${base}api/record/stop`, { method: 'POST', headers: headers() })
      expect(stopped.status).toBe(200)
      expect(await stopped.json()).toEqual({ cancelled: true })

      const reset = await fetch(`${base}api/record/profile/reset`, { method: 'POST', headers: headers() })
      expect(reset.status).toBe(200)
      await expect(stat(profile)).rejects.toThrow()
    } finally {
      await site.close()
    }
  })
})
