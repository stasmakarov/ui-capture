import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { chromium } from 'playwright'
import { startStudioDev } from './devStudio.ts'

const root = await mkdtemp(path.join(tmpdir(), 'ui-wait-ui-'))

describe('форма записи студии', () => {
  const previousHeadless = process.env.UITRAINER_HEADLESS

  afterAll(async () => {
    if (previousHeadless === undefined) delete process.env.UITRAINER_HEADLESS
    else process.env.UITRAINER_HEADLESS = previousHeadless
    await rm(root, { recursive: true, force: true })
  })

  it('открывает браузер, показывает вкладки и начинает запись с выбранной', async () => {
    process.env.UITRAINER_HEADLESS = '1'
    const siteDir = path.join(root, 'site')
    await mkdir(siteDir, { recursive: true })
    await writeFile(path.join(siteDir, 'index.html'), '<!DOCTYPE html><html><body><h1>Вход</h1></body></html>')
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
    const studio = await startStudioDev({
      port: 0,
      open: false,
      lessonsDir: lessons,
      capturesDir: path.join(root, 'captures'),
    })
    const browser = await chromium.launch({ headless: true })
    const page = await browser.newPage()
    try {
      await page.goto(studio.url)
      await page.getByRole('button', { name: 'Новый урок' }).click()
      expect(await page.getByRole('checkbox', { name: 'Постоянный профиль браузера' }).count()).toBe(0)
      expect(await page.getByRole('button', { name: 'Сбросить сессию браузера' }).count()).toBe(0)
      expect(await page.getByRole('checkbox', { name: 'Без звука' }).isVisible()).toBe(true)
      expect(await page.getByRole('button', { name: 'Проверить микрофон' }).isVisible()).toBe(true)
      expect(await page.locator('input[name="url"]').isVisible()).toBe(true)
      await page.getByRole('button', { name: 'Вкладка уже открытого браузера' }).click()
      expect(await page.locator('input[name="url"]').count()).toBe(0)
      expect(await page.getByText('chrome://extensions').isVisible()).toBe(true)
      expect(await page.getByText('edge://extensions').isVisible()).toBe(true)
      expect(await page.getByText('browser://extensions').isVisible()).toBe(true)
      await page.getByRole('button', { name: 'Запустить браузер из студии' }).click()
      await page.locator('input[name="lessonName"]').fill('Вход в систему')
      await page.locator('input[name="url"]').fill(site.url)
      await page.getByRole('button', { name: 'Открыть браузер' }).click()
      await page.getByText('Сначала войдите на портал в открывшемся браузере').waitFor({ timeout: 30000 })
      await page.getByRole('option').first().waitFor({ timeout: 30000 })
      await page.getByRole('button', { name: 'Обновить список' }).click()
      await page.getByRole('button', { name: 'Начать запись' }).click()
      await page.getByText('Сайт открыт в отдельном окне').waitFor({ timeout: 30000 })
      expect(await page.getByRole('button', { name: 'Пауза' }).isVisible()).toBe(true)
    } finally {
      await browser.close()
      await studio.close()
      await site.close()
    }
  }, 60000)
})
