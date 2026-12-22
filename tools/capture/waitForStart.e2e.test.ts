import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { recordInteractive, type RecordingControls } from './interactive.ts'

const root = await mkdtemp(path.join(tmpdir(), 'ui-wait-'))

function siteServer(dir: string): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer(async (request, response) => {
    const name = (request.url ?? '/').split('?')[0] ?? '/'
    const file = name === '/' ? 'index.html' : name.replace(/^\//, '')
    try {
      response.setHeader('Content-Type', 'text/html; charset=utf-8')
      response.end(await readFile(path.join(dir, file)))
    } catch {
      response.statusCode = 404
      response.end('no')
    }
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      resolve({ url: `http://127.0.0.1:${port}`, close: () => new Promise((done) => server.close(() => done())) })
    })
  })
}

describe('пауза перед записью', () => {
  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('игнорирует действия до beginRecording и снимает s1 с активной вкладки', async () => {
    const site = path.join(root, 'site')
    await mkdir(site)
    await writeFile(path.join(site, 'index.html'), `<!DOCTYPE html><html lang="ru"><body>
      <button type="button" id="login">Войти</button>
      <a href="app.html" target="_blank" id="go">В кабинет</a>
    </body></html>`)
    await writeFile(path.join(site, 'app.html'), `<!DOCTYPE html><html lang="ru"><body>
      <h1>Кабинет</h1>
      <button type="button" id="work">Создать</button>
    </body></html>`)
    const server = await siteServer(site)
    let controls: RecordingControls | null = null
    try {
      const captureDir = await recordInteractive({
        url: `${server.url}/index.html`,
        lessonName: 'Вход',
        lessonId: 'vhod',
        mode: 'dom',
        capturesDir: path.join(root, 'captures'),
        headless: true,
        waitForStart: true,
        onSession: (value) => {
          controls = value
        },
        onReady: async (page) => {
          await page.getByRole('button', { name: 'Войти' }).click()
          const popupPromise = page.waitForEvent('popup')
          await page.getByRole('link', { name: 'В кабинет' }).click()
          const popup = await popupPromise
          await popup.getByRole('heading', { name: 'Кабинет' }).waitFor()
          await popup.bringToFront()
          await page.waitForTimeout(400)
          if (!controls) throw new Error('нет управления записью')
          await controls.beginRecording()
          await controls.beginRecording()
          await popup.getByRole('button', { name: 'Создать' }).click()
          await popup.waitForTimeout(1200)
          await popup.close()
          await page.close()
        },
      })
      const bundle = JSON.parse(await readFile(path.join(captureDir, 'capture.json'), 'utf8')) as {
        screens: Array<{ id: string; url: string }>
        actions: Array<{ label: string }>
      }
      expect(bundle.screens.filter((screen) => screen.id === 's1')).toHaveLength(1)
      expect(bundle.screens[0]?.url).toContain('app.html')
      const labels = bundle.actions.map((action) => action.label)
      expect(labels).toContain('Создать')
      expect(labels).not.toContain('Войти')
      expect(labels).not.toContain('В кабинет')
    } finally {
      await server.close()
    }
  })

  it('начинает запись с выбранной вкладки без перезагрузки и без адреса', async () => {
    const site = path.join(root, 'tabs')
    await mkdir(site)
    await writeFile(path.join(site, 'login.html'), `<!DOCTYPE html><html lang="ru"><body>
      <h1>Вход</h1>
      <a href="cabinet.html" target="_blank" id="go">Кабинет</a>
    </body></html>`)
    await writeFile(path.join(site, 'cabinet.html'), `<!DOCTYPE html><html lang="ru"><body>
      <h1>Кабинет</h1>
      <button type="button" id="work">Создать</button>
    </body></html>`)
    const server = await siteServer(site)
    let controls: RecordingControls | null = null
    try {
      const captureDir = await recordInteractive({
        url: '',
        lessonName: 'Вкладки',
        lessonId: 'vkladki',
        mode: 'dom',
        capturesDir: path.join(root, 'captures-tabs'),
        headless: true,
        waitForStart: true,
        onSession: (value) => {
          controls = value
        },
        onReady: async (page) => {
          await page.goto(`${server.url}/login.html`)
          const popupPromise = page.waitForEvent('popup')
          await page.getByRole('link', { name: 'Кабинет' }).click()
          const popup = await popupPromise
          await popup.getByRole('heading', { name: 'Кабинет' }).waitFor()
          await popup.evaluate(() => {
            ;(window as Window & { stayed?: boolean }).stayed = true
          })
          if (!controls) throw new Error('нет управления записью')
          const tabs = await controls.listTabs()
          const cabinet = tabs.find((tab) => tab.url.includes('cabinet.html'))
          expect(cabinet).toBeTruthy()
          expect(tabs.some((tab) => tab.url === 'about:blank')).toBe(false)
          await controls.beginRecording(cabinet!.id)
          expect(await popup.evaluate(() => (window as Window & { stayed?: boolean }).stayed)).toBe(true)
          await popup.getByRole('button', { name: 'Создать' }).click()
          await popup.waitForTimeout(1200)
          await popup.close()
          await page.close()
        },
      })
      const bundle = JSON.parse(await readFile(path.join(captureDir, 'capture.json'), 'utf8')) as {
        screens: Array<{ id: string; url: string }>
        actions: Array<{ label: string }>
        startUrl: string
      }
      expect(bundle.screens[0]?.url).toContain('cabinet.html')
      expect(bundle.startUrl).toContain('cabinet.html')
      expect(bundle.actions.map((action) => action.label)).toContain('Создать')
    } finally {
      await server.close()
    }
  })

  it('закрытие браузера до beginRecording не пишет урок и не падает', async () => {
    const site = path.join(root, 'closed')
    await mkdir(site)
    await writeFile(path.join(site, 'index.html'), '<!DOCTYPE html><html><body><button type="button">Войти</button></body></html>')
    const server = await siteServer(site)
    try {
      const captureDir = await recordInteractive({
        url: `${server.url}/index.html`,
        lessonName: 'Закрыто',
        lessonId: 'zakryto',
        mode: 'dom',
        capturesDir: path.join(root, 'captures'),
        headless: true,
        waitForStart: true,
        onReady: async (page) => {
          await page.getByRole('button', { name: 'Войти' }).click()
          await page.waitForTimeout(300)
          await page.close()
        },
      })
      await expect(readFile(path.join(captureDir, 'capture.json'), 'utf8')).rejects.toThrow()
    } finally {
      await server.close()
    }
  })
})
