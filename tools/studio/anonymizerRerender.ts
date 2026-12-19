import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import type { Browser, Page } from 'playwright'
import type { Lesson, LessonScreen } from '../../shared/lesson.ts'
import { restoreFrozenScroll } from '../../shared/frozenDom.ts'
import { serveLessons } from '../builder/staticServer.ts'
import { chromiumInstalled, detectBrowsers, launchHeadless } from './browsers.ts'

export type ScreenshotRerenderInput = {
  lessonDir: string
  workDir: string
  lesson: Lesson
}

export type ScreenshotRerenderer = (input: ScreenshotRerenderInput) => Promise<void>

let testRerenderer: ScreenshotRerenderer | null = null

/** Только для тестов: подменяет Playwright-перерисовку, чтобы CI `node` не требовал Chromium. */
export function setScreenshotRerendererForTests(rerenderer: ScreenshotRerenderer | null): void {
  testRerenderer = rerenderer
}

export function screensWithHtml(lesson: Lesson): LessonScreen[] {
  return lesson.screens.filter((screen) => typeof screen.html === 'string' && screen.html.trim() !== '')
}

export function canRerenderScreenshots(lesson: Lesson): boolean {
  return screensWithHtml(lesson).length > 0
}

async function shoot(page: Page, url: string, file: string, scroll?: { x: number; y: number }): Promise<void> {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 })
  await page.evaluate(() => Promise.race([
    document.fonts.ready,
    new Promise((resolve) => setTimeout(resolve, 2000)),
  ]))
  await page.evaluate(restoreFrozenScroll, scroll ?? null).catch(() => undefined)
  await page.waitForTimeout(250)
  await page.screenshot({ path: file, fullPage: false })
}

/**
 * Перерисовывает `original/sN.png` из уже обезличенного HTML в `workDir`.
 * Если Chromium и системные браузеры недоступны, бросает явную ошибку.
 */
export async function rerenderAnonymizedScreenshots(input: ScreenshotRerenderInput): Promise<void> {
  const screens = screensWithHtml(input.lesson)
  if (screens.length === 0) return
  if (testRerenderer) {
    await testRerenderer(input)
    return
  }
  const browsers = detectBrowsers()
  const chromiumReady = chromiumInstalled()
  const systemReady = browsers.some((item) => (item.id === 'chrome' || item.id === 'yandex') && item.available)
  if (!chromiumReady && !systemReady) {
    throw new Error('Не удалось перерисовать скриншоты: Chromium не установлен. Установите Chromium или отключите перерисовку.')
  }

  await mkdir(path.join(input.workDir, 'original'), { recursive: true })
  const preview = await serveLessons(input.workDir)
  let browser: Browser | null = null
  try {
    browser = await launchHeadless({}, browsers, chromiumReady)
    for (const screen of screens) {
      const htmlName = path.basename(screen.html)
      const shotName = path.basename(screen.screenshot || `${screen.id}.png`)
      const dest = path.join(input.workDir, 'original', shotName.endsWith('.png') ? shotName : `${screen.id}.png`)
      const page = await browser.newPage({
        viewport: screen.viewport,
        deviceScaleFactor: 1,
        locale: 'ru-RU',
      })
      try {
        await shoot(page, `${preview.url}/screens/${htmlName}`, dest, screen.scroll)
      } finally {
        await page.close()
      }
    }
  } finally {
    await browser?.close().catch(() => undefined)
    await preview.close()
  }
}
