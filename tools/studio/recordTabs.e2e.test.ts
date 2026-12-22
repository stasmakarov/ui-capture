import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { startStudio } from './server.ts'

const root = await mkdtemp(path.join(tmpdir(), 'ui-tabs-'))

describe('открыть браузер, выбрать вкладку, начать запись', () => {
  const previousHeadless = process.env.UITRAINER_HEADLESS

  afterAll(async () => {
    if (previousHeadless === undefined) delete process.env.UITRAINER_HEADLESS
    else process.env.UITRAINER_HEADLESS = previousHeadless
    await rm(root, { recursive: true, force: true })
  })

  it('пускает пустой адрес, отдаёт вкладки, пишет выбранную и закрывает браузер при отмене', async () => {
    process.env.UITRAINER_HEADLESS = '1'
    const siteDir = path.join(root, 'site')
    await mkdir(siteDir, { recursive: true })
    await writeFile(path.join(siteDir, 'index.html'), '<!DOCTYPE html><html><head><title>Вход</title></head><body><h1>Вход</h1></body></html>')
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
    const lessons = path.join(root, 'lessons')
    await mkdir(lessons, { recursive: true })
    const studio = await startStudio({
      port: 0,
      open: false,
      lessonsDir: lessons,
      capturesDir: path.join(root, 'captures'),
    })
    const origin = new URL(studio.url).origin
    const headers = { 'X-Studio-Secret': studio.secret, Origin: origin, 'Content-Type': 'application/json' }
    try {
      const opened = await fetch(`${studio.url}api/record/start`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          url: '',
          lessonName: 'Пустой адрес',
          browser: 'chromium',
          waitForStart: true,
        }),
      })
      expect(opened.status).toBe(200)
      const tabsResponse = await fetch(`${studio.url}api/record/tabs`)
      expect(tabsResponse.status).toBe(200)
      const listed = await tabsResponse.json() as { tabs: Array<{ id: string; title: string; url: string }>; state: string }
      expect(listed.state).toBe('waiting')
      expect(listed.tabs.length).toBeGreaterThan(0)
      expect(listed.tabs[0]?.id).toMatch(/^tab-/)

      const cancelled = await fetch(`${studio.url}api/record/stop`, { method: 'POST', headers })
      expect(cancelled.status).toBe(200)
      expect(await cancelled.json()).toEqual({ cancelled: true })
      const afterCancel = await fetch(`${studio.url}api/record/tabs`)
      expect(afterCancel.status).toBe(409)

      const started = await fetch(`${studio.url}api/record/start`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          url: site.url,
          lessonName: 'Выбор вкладки',
          browser: 'chromium',
          waitForStart: true,
        }),
      })
      expect(started.status).toBe(200)
      const readyTabs = await fetch(`${studio.url}api/record/tabs`)
      const payload = await readyTabs.json() as { tabs: Array<{ id: string; url: string }> }
      const target = payload.tabs.find((tab) => tab.url.includes('127.0.0.1')) ?? payload.tabs[0]
      expect(target).toBeTruthy()
      const begin = await fetch(`${studio.url}api/record/begin`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ tabId: target!.id }),
      })
      expect(begin.status).toBe(200)
      const stopped = await fetch(`${studio.url}api/record/stop`, { method: 'POST', headers })
      expect(stopped.status).toBe(200)
      const lesson = await stopped.json() as { id?: string }
      expect(lesson.id).toBeTruthy()
    } finally {
      await studio.close()
      await site.close()
    }
  }, 120000)
})
