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

  it('показывает паузу перед записью и кнопку «Начать запись»', async () => {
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
      const pause = page.getByRole('checkbox', { name: 'Пауза перед записью (для входа в систему)' })
      await pause.waitFor()
      expect(await pause.isChecked()).toBe(true)
      expect(await page.getByRole('checkbox', { name: 'Постоянный профиль браузера' }).isVisible()).toBe(true)
      expect(await page.getByRole('button', { name: 'Сбросить сессию браузера' }).isVisible()).toBe(true)
      await page.locator('input[name="lessonName"]').fill('Вход в систему')
      await page.locator('input[name="url"]').fill(site.url)
      await page.getByRole('button', { name: 'Начать запись' }).click()
      await page.getByText('Войдите в систему в открывшемся браузере и нажмите „Начать запись“').waitFor({ timeout: 30000 })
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
