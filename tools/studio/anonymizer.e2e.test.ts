import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PNG } from 'pngjs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { chromium, type Page } from 'playwright'
import { anonymizerDirFromLessons } from '../anonymizer/index.ts'
import { openPackage } from '../package/lessonPackage.ts'
import { platformFile } from './platformFile.ts'
import { startStudioDev } from './devStudio.ts'

process.env.UITRAINER_HEADLESS = '1'

const VIEW_W = 640
const VIEW_H = 480
const COURSE_ID = 'course-e2e-anon'
const COURSE_TITLE = 'Бухгалтерия E2E'
const LESSON_A = 'anon-e2e-buh-1'
const LESSON_B = 'anon-e2e-buh-2'
const LESSON_FREE = 'anon-e2e-free'
const TITLE_A = 'Карточка клиента E2E-A'
const TITLE_B = 'Карточка клиента E2E-B'
const TITLE_FREE = 'Карточка клиента без курса'
const EDITED_FIO_FAKE = 'Тестов Тест Тестович'
const ORIGINAL_MARKER: [number, number, number] = [255, 0, 255]
const HTML_BG: [number, number, number] = [26, 107, 60]

const SECRETS = {
  fio: 'Иванов Иван Иванович',
  initials: 'Иванов И. И.',
  email: 'ivan.petrov@romashka-client.ru',
  phone: '+7 (495) 123-45-67',
  inn: '1234567894',
  snils: '112-233-445 95',
  org: 'ООО "Ромашка & Ко"',
  org2: 'АО «Северсталь-Клиент»',
  client: 'Петрова Мария',
} as const

const SECRET_LIST = Object.values(SECRETS)

type CourseDictionaryFile = {
  courseId: string | null
  courseTitle: string | null
  entries: Array<{ real: string; fake: string }>
}

function pngBuffer(width: number, height: number, fill: [number, number, number]): Buffer {
  const png = new PNG({ width, height })
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (width * y + x) << 2
      png.data[idx] = fill[0]
      png.data[idx + 1] = fill[1]
      png.data[idx + 2] = fill[2]
      png.data[idx + 3] = 255
    }
  }
  return PNG.sync.write(png)
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function htmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function jsonEscape(value: string): string {
  return JSON.stringify(value).slice(1, -1)
}

function unicodeEscape(value: string): string {
  return [...value].map((ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`).join('')
}

function leakNeedles(value: string): string[] {
  return [...new Set([
    value,
    htmlEscape(value),
    jsonEscape(value),
    encodeURIComponent(value),
    unicodeEscape(value),
    unicodeEscape(value).toUpperCase(),
  ])].filter(Boolean)
}

function haystackHasSecret(haystack: string | Buffer, secret: string): boolean {
  const text = typeof haystack === 'string' ? haystack : haystack.toString('utf8')
  const latin1 = typeof haystack === 'string' ? haystack : haystack.toString('latin1')
  return leakNeedles(secret).some((needle) => text.includes(needle) || latin1.includes(needle))
}

function assertNoSecrets(label: string, haystack: string | Buffer, secrets: readonly string[] = SECRET_LIST): void {
  for (const secret of secrets) {
    expect(haystackHasSecret(haystack, secret), `${label} содержит «${secret}»`).toBe(false)
  }
}

function lessonJson(id: string, title: string) {
  return {
    schemaVersion: 1,
    id,
    title: `${title}: ${SECRETS.fio}`,
    description: `Клиент ${SECRETS.client}, ${SECRETS.org}, ${SECRETS.email}`,
    sourceSite: 'https://crm.romashka-client.test',
    viewport: { width: VIEW_W, height: VIEW_H },
    screens: [{
      id: 's1',
      title: `Карточка ${SECRETS.client}`,
      url: `https://crm.romashka-client.test/card?email=${encodeURIComponent(SECRETS.email)}`,
      html: 'screens/s1.html',
      screenshot: 'original/s1.png',
      hotspots: [{
        id: 'h-name',
        kind: 'input',
        label: 'ФИО',
        selector: '#name',
        box: { x: 16, y: 80, width: 240, height: 28 },
      }, {
        id: 'h-email',
        kind: 'input',
        label: 'Email',
        selector: '#email',
        box: { x: 16, y: 120, width: 240, height: 28 },
        inputType: 'email',
      }, {
        id: 'h-phone',
        kind: 'input',
        label: 'Телефон',
        selector: '#phone',
        box: { x: 16, y: 160, width: 240, height: 28 },
        inputType: 'tel',
      }, {
        id: 'h-inn',
        kind: 'input',
        label: 'ИНН',
        selector: '#inn',
        box: { x: 16, y: 200, width: 240, height: 28 },
      }, {
        id: 'h-snils',
        kind: 'input',
        label: 'СНИЛС',
        selector: '#snils',
        box: { x: 16, y: 240, width: 240, height: 28 },
      }, {
        id: 'h-org',
        kind: 'select',
        label: 'Организация',
        selector: '#org',
        box: { x: 16, y: 280, width: 240, height: 28 },
      }],
      viewport: { width: VIEW_W, height: VIEW_H },
    }, {
      id: 's2',
      title: `Список ${SECRETS.org}`,
      url: 'https://crm.romashka-client.test/list',
      html: 'screens/s2.html',
      screenshot: 'original/s2.png',
      hotspots: [],
      viewport: { width: VIEW_W, height: VIEW_H },
    }],
    steps: [{
      id: 'step-1',
      index: 0,
      screenId: 's1',
      action: 'input',
      hotspotId: 'h-name',
      expectedValue: SECRETS.fio,
      confirm: 'enter',
      nextScreenId: 's1',
      instruction: `Введите ${SECRETS.fio}`,
      hint: `Как в паспорте: ${SECRETS.initials}`,
      errorText: '',
    }, {
      id: 'step-2',
      index: 1,
      screenId: 's1',
      action: 'input',
      hotspotId: 'h-email',
      expectedValue: SECRETS.email,
      confirm: 'enter',
      nextScreenId: 's1',
      instruction: `Введите ${SECRETS.email}`,
      hint: '',
      errorText: '',
    }, {
      id: 'step-3',
      index: 2,
      screenId: 's1',
      action: 'input',
      hotspotId: 'h-phone',
      expectedValue: SECRETS.phone,
      confirm: 'enter',
      nextScreenId: 's1',
      instruction: `Введите ${SECRETS.phone}`,
      hint: '',
      errorText: '',
    }, {
      id: 'step-4',
      index: 3,
      screenId: 's1',
      action: 'input',
      hotspotId: 'h-inn',
      expectedValue: SECRETS.inn,
      confirm: 'enter',
      nextScreenId: 's1',
      instruction: `Введите ${SECRETS.inn}`,
      hint: '',
      errorText: '',
    }, {
      id: 'step-5',
      index: 4,
      screenId: 's1',
      action: 'input',
      hotspotId: 'h-snils',
      expectedValue: SECRETS.snils,
      confirm: 'enter',
      nextScreenId: 's1',
      instruction: `Введите ${SECRETS.snils}`,
      hint: '',
      errorText: '',
    }, {
      id: 'step-6',
      index: 5,
      screenId: 's1',
      action: 'select',
      hotspotId: 'h-org',
      expectedValue: SECRETS.org,
      expectedText: SECRETS.org,
      confirm: null,
      nextScreenId: 's2',
      instruction: `Выберите ${SECRETS.org}`,
      hint: '',
      errorText: '',
    }],
    meta: {
      generatedAt: '2026-12-19T00:00:00.000Z',
      generator: 'anonymizer-e2e',
      stepCount: 6,
      manuallyEditedSteps: 0,
      autoStepRatio: 1,
      fidelity: [],
      warnings: [],
      defaultRenderMode: 'dom',
    },
  }
}

function screenHtmlS1(): string {
  const orgAttr = htmlEscape(SECRETS.org)
  return `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>Карточка</title>
    <style>body{margin:0;background:#1a6b3c;color:#fff;font:20px/1.4 sans-serif;padding:16px}</style>
    </head><body>
    <h1 id="screen-client">${SECRETS.client}</h1>
    <p>Ответственный: ${SECRETS.initials}</p>
    <p title="${orgAttr}">Клиент ${SECRETS.org}</p>
    <p>Почта: <a href="mailto:${SECRETS.email}">${SECRETS.email}</a></p>
    <p>Телефон ${SECRETS.phone}</p>
    <p>ИНН ${SECRETS.inn}, СНИЛС ${SECRETS.snils}</p>
    <label for="name">ФИО</label>
    <input id="name" value="${SECRETS.fio}">
    <label for="email">Email</label>
    <input id="email" type="email" value="${SECRETS.email}">
    <label for="phone">Телефон</label>
    <input id="phone" type="tel" value="${SECRETS.phone}">
    <label for="inn">ИНН</label>
    <input id="inn" value="${SECRETS.inn}">
    <label for="snils">СНИЛС</label>
    <input id="snils" value="${SECRETS.snils}">
    <label for="org">Организация</label>
    <select id="org">
      <option value="${orgAttr}">${SECRETS.org}</option>
      <option value="${htmlEscape(SECRETS.org2)}">${SECRETS.org2}</option>
    </select>
  </body></html>`
}

function screenHtmlS2(): string {
  return `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>Список</title>
    <style>body{margin:0;background:#1a6b3c;color:#fff;font:20px/1.4 sans-serif;padding:16px}</style>
    </head><body>
    <h1>${SECRETS.org}</h1>
    <p id="screen-client">${SECRETS.client}</p>
    <p>${SECRETS.fio}</p>
    <p>${SECRETS.email}</p>
    <p>${SECRETS.phone}</p>
  </body></html>`
}

async function writeLessonFixture(lessonsDir: string, capturesDir: string, id: string, title: string): Promise<void> {
  const lessonDir = path.join(lessonsDir, id)
  await mkdir(path.join(lessonDir, 'screens'), { recursive: true })
  await mkdir(path.join(lessonDir, 'original'), { recursive: true })
  await mkdir(path.join(lessonDir, 'replay'), { recursive: true })
  await mkdir(path.join(lessonDir, 'compare'), { recursive: true })
  await writeFile(path.join(lessonDir, 'lesson.json'), JSON.stringify(lessonJson(id, title), null, 2))
  await writeFile(path.join(lessonDir, 'screens', 's1.html'), screenHtmlS1())
  await writeFile(path.join(lessonDir, 'screens', 's2.html'), screenHtmlS2())
  const original = pngBuffer(VIEW_W, VIEW_H, ORIGINAL_MARKER)
  await writeFile(path.join(lessonDir, 'original', 's1.png'), original)
  await writeFile(path.join(lessonDir, 'original', 's2.png'), original)
  await writeFile(path.join(lessonDir, 'replay', 's1.png'), original)
  await writeFile(path.join(lessonDir, 'compare', 's1.png'), original)
  const captureDir = path.join(capturesDir, id)
  await mkdir(path.join(captureDir, 'screens'), { recursive: true })
  await writeFile(path.join(captureDir, 'capture.json'), JSON.stringify({ id, secret: SECRETS.fio, email: SECRETS.email }))
  await writeFile(path.join(captureDir, 'screens', 's1.freeze.html'), `<p>${SECRETS.fio} ${SECRETS.client}</p>`)
  await writeFile(path.join(captureDir, 'screens', 's1.original.png'), original)
}

async function writeCourseLink(lessonsDir: string, courseId: string | null, courseTitle: string | null): Promise<void> {
  const file = platformFile(lessonsDir)
  if (courseId == null) {
    await rm(file, { force: true })
    return
  }
  await writeFile(file, JSON.stringify({
    server: 'http://127.0.0.1:9',
    token: 'e2e-token',
    username: 'trainer',
    displayName: 'Тренер',
    courseId,
    courseTitle,
    expiresAt: null,
    linkedAt: '2026-12-19T00:00:00.000Z',
  }, null, 2))
}

async function openStudio(page: Page, studioUrl: string): Promise<void> {
  await page.goto(studioUrl)
  await page.getByTestId('platform-status').waitFor()
  await page.getByRole('heading', { name: 'Уроки' }).waitFor()
}

async function openAnonymizer(page: Page, lessonId: string): Promise<void> {
  await page.getByTestId(`anonymize-${lessonId}`).click()
  await page.getByTestId('anonymizer-view').waitFor()
  await page.getByTestId('anonymizer-dictionary-title').waitFor()
}

async function acceptAllFormatHints(page: Page): Promise<void> {
  const accept = page.getByRole('button', { name: 'Принять' })
  for (let i = 0; i < 20; i += 1) {
    if (await accept.count() === 0) return
    await accept.first().click()
  }
}

async function suggestAll(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Предложить замены автоматически' }).click()
  await expect.poll(async () => page.getByRole('button', { name: 'Предложить замены автоматически' }).isEnabled(), { timeout: 20_000 }).toBe(true)
  await page.getByText(/Предложены замены:|Все строки уже заполнены/).waitFor({ timeout: 20_000 })
}

async function selectScreenText(page: Page, text: string): Promise<void> {
  await page.getByRole('tab', { name: 'Проверка на экранах' }).click()
  const iframe = page.locator('iframe.anon-frame')
  await iframe.waitFor()
  const handle = await iframe.elementHandle()
  const frame = await handle?.contentFrame()
  expect(frame).toBeTruthy()
  await frame!.waitForSelector('#screen-client')
  await frame!.evaluate((needle) => {
    const root = document.getElementById('screen-client') ?? document.body
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let node = walker.nextNode()
    while (node) {
      const value = node.nodeValue ?? ''
      const index = value.indexOf(needle)
      if (index >= 0) {
        const range = document.createRange()
        range.setStart(node, index)
        range.setEnd(node, index + needle.length)
        const selection = window.getSelection()
        selection?.removeAllRanges()
        selection?.addRange(range)
        root.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
        return
      }
      node = walker.nextNode()
    }
    throw new Error(`Не найден текст «${needle}»`)
  }, text)
  await page.getByRole('button', { name: 'Заменить' }).first().click()
  await page.getByText(/Найдено на/).waitFor({ timeout: 15_000 })
}

async function applyAnonymization(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'Предпросмотр и применение' }).click()
  await page.getByTestId('anonymize-apply').waitFor()
  await expect.poll(async () => page.getByText('Строю предпросмотр…').count(), { timeout: 30_000 }).toBe(0)
  await page.getByTestId('anonymize-apply').click()
  await page.getByRole('heading', { name: 'Применить обезличивание?' }).waitFor()
  await page.getByRole('button', { name: 'Применить', exact: true }).click()
  await page.getByRole('heading', { name: 'Уроки' }).waitFor({ timeout: 120_000 })
}

async function collectTableFakes(page: Page): Promise<string[]> {
  await page.getByRole('tab', { name: 'Таблица замен' }).click()
  const values = await page.locator('.anon-table input:not([type="checkbox"])').evaluateAll((inputs) => (
    inputs.map((input) => (input as HTMLInputElement).value.trim()).filter(Boolean)
  ))
  return [...new Set(values)]
}

async function readDictionary(lessonsDir: string, key: string): Promise<CourseDictionaryFile> {
  const file = path.join(anonymizerDirFromLessons(lessonsDir), `${key}.json`)
  return JSON.parse(await readFile(file, 'utf8')) as CourseDictionaryFile
}

function countMarkerPixels(png: PNG, marker: [number, number, number]): number {
  let count = 0
  for (let i = 0; i < png.data.length; i += 4) {
    if (png.data[i] === marker[0] && png.data[i + 1] === marker[1] && png.data[i + 2] === marker[2]) count += 1
  }
  return count
}

describe('обезличивание уроков (E2E)', () => {
  const rootPromise = mkdtemp(path.join(tmpdir(), 'ui-anon-e2e-'))
  let root = ''
  let lessonsDir = ''
  let capturesDir = ''
  let studio: Awaited<ReturnType<typeof startStudioDev>>
  let browser: Awaited<ReturnType<typeof chromium.launch>>
  let originalShotHash = ''

  beforeAll(async () => {
    root = await rootPromise
    lessonsDir = path.join(root, 'lessons')
    capturesDir = path.join(root, 'captures')
    await mkdir(lessonsDir, { recursive: true })
    await mkdir(capturesDir, { recursive: true })
    await writeCourseLink(lessonsDir, COURSE_ID, COURSE_TITLE)
    await writeLessonFixture(lessonsDir, capturesDir, LESSON_A, TITLE_A)
    await writeLessonFixture(lessonsDir, capturesDir, LESSON_B, TITLE_B)
    await writeLessonFixture(lessonsDir, capturesDir, LESSON_FREE, TITLE_FREE)
    originalShotHash = sha256(await readFile(path.join(lessonsDir, LESSON_A, 'original', 's1.png')))
    studio = await startStudioDev({ port: 0, open: false, lessonsDir, capturesDir })
    browser = await chromium.launch({ headless: true })
  })

  afterAll(async () => {
    await browser?.close()
    await studio?.close()
    delete process.env.UITRAINER_HEADLESS
    await rm(root, { recursive: true, force: true })
  })

  it('для необезличенного урока пакет, trainer.html и публикация открывают AnonymizeGuardDialog', { timeout: 120_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'ru-RU' })
    try {
      await openStudio(page, studio.url)
      await expect.poll(async () => page.getByTestId(`anonymize-status-${LESSON_A}`).innerText()).toContain('Не обезличен')

      const card = page.locator('.card').filter({ hasText: TITLE_A })
      await card.getByRole('button', { name: 'Пакет' }).click()
      await page.getByTestId('anonymize-guard').waitFor()
      await page.getByRole('heading', { name: 'Урок ещё не обезличен' }).waitFor()
      await page.getByTestId('anonymize-guard-now').waitFor()
      await page.getByTestId('anonymize-guard-as-is').waitFor()
      await page.getByRole('button', { name: 'Отмена' }).click()
      await page.getByTestId('anonymize-guard').waitFor({ state: 'hidden' })

      await card.getByRole('button', { name: 'Пакет' }).click()
      await page.getByTestId('anonymize-guard').waitFor()
      await page.getByRole('heading', { name: 'Урок ещё не обезличен' }).waitFor()
      await page.getByRole('button', { name: 'Отмена' }).click()
      await page.getByTestId('anonymize-guard').waitFor({ state: 'hidden' })

      await page.getByTestId(`publish-${LESSON_A}`).click()
      await page.getByTestId('anonymize-guard').waitFor()
      await page.getByRole('heading', { name: 'Урок ещё не обезличен' }).waitFor()
      await page.getByTestId('anonymize-guard-now').click()
      await page.getByTestId('anonymizer-view').waitFor()
      await page.getByRole('button', { name: 'Назад' }).click()
      await page.getByRole('heading', { name: 'Уроки' }).waitFor()
    } finally {
      await page.close()
    }
  })

  it('полный цикл: генерация, выделение на экране, применение, перерисовка и нулевые утечки', { timeout: 240_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'ru-RU' })
    try {
      await openStudio(page, studio.url)
      await page.getByRole('button', { name: 'Открыть' }).first().waitFor()
      const card = page.locator('.card').filter({ hasText: TITLE_A })
      await card.getByRole('button', { name: 'Открыть' }).click()
      await page.getByRole('heading', { name: 'Просмотр урока' }).waitFor()
      await page.getByRole('button', { name: 'К каталогу' }).click()
      await openAnonymizer(page, LESSON_A)
      await expect.poll(async () => page.getByTestId('anonymizer-dictionary-title').innerText()).toContain(COURSE_TITLE)
      await page.getByText(SECRETS.fio).first().waitFor()
      await page.getByText(SECRETS.email).first().waitFor()
      await page.getByText('Подсказки по формату').waitFor()

      await acceptAllFormatHints(page)
      await suggestAll(page)
      await selectScreenText(page, SECRETS.client)
      await page.getByRole('tab', { name: 'Таблица замен' }).click()
      await page.getByText(SECRETS.client).first().waitFor()
      await suggestAll(page)

      const fakes = await collectTableFakes(page)
      expect(fakes.length).toBeGreaterThan(4)
      for (const fake of fakes) {
        expect(SECRET_LIST.includes(fake as typeof SECRET_LIST[number])).toBe(false)
      }

      await applyAnonymization(page)
      await expect.poll(async () => page.getByTestId(`anonymize-status-${LESSON_A}`).innerText(), { timeout: 20_000 }).toContain('Обезличен')

      const lessonPath = path.join(lessonsDir, LESSON_A, 'lesson.json')
      const lessonRaw = await readFile(lessonPath, 'utf8')
      const lesson = JSON.parse(lessonRaw) as {
        title: string
        anonymization?: { status: string; updatedAt?: string; screenshotsRerendered?: boolean; dictionaryKey?: string }
      }
      expect(lesson.anonymization?.status).toBe('done')
      expect(lesson.anonymization?.updatedAt).toBeTruthy()
      expect(lesson.anonymization?.screenshotsRerendered).toBe(true)
      expect(lesson.anonymization?.dictionaryKey).toBe(COURSE_ID)
      assertNoSecrets('lesson.json', lessonRaw)

      const html1 = await readFile(path.join(lessonsDir, LESSON_A, 'screens', 's1.html'), 'utf8')
      const html2 = await readFile(path.join(lessonsDir, LESSON_A, 'screens', 's2.html'), 'utf8')
      assertNoSecrets('screens/s1.html', html1)
      assertNoSecrets('screens/s2.html', html2)

      const shot1 = await readFile(path.join(lessonsDir, LESSON_A, 'original', 's1.png'))
      const shot2 = await readFile(path.join(lessonsDir, LESSON_A, 'original', 's2.png'))
      expect(sha256(shot1)).not.toBe(originalShotHash)
      expect(shot1.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(true)
      const decoded1 = PNG.sync.read(shot1)
      const decoded2 = PNG.sync.read(shot2)
      expect(decoded1.width).toBe(VIEW_W)
      expect(decoded1.height).toBe(VIEW_H)
      expect(countMarkerPixels(decoded1, ORIGINAL_MARKER)).toBe(0)
      expect(countMarkerPixels(decoded2, ORIGINAL_MARKER)).toBe(0)
      expect(countMarkerPixels(decoded1, HTML_BG)).toBeGreaterThan(1000)
      expect(countMarkerPixels(decoded2, HTML_BG)).toBeGreaterThan(1000)
      assertNoSecrets('original/s1.png', shot1)
      assertNoSecrets('original/s2.png', shot2)

      expect(existsSync(path.join(lessonsDir, LESSON_A, 'replay'))).toBe(false)
      expect(existsSync(path.join(lessonsDir, LESSON_A, 'compare'))).toBe(false)
      expect(existsSync(path.join(capturesDir, LESSON_A))).toBe(false)

      const dictionary = await readDictionary(lessonsDir, COURSE_ID)
      expect(dictionary.courseId).toBe(COURSE_ID)
      expect(dictionary.entries.some((entry) => entry.real === SECRETS.fio && entry.fake && entry.fake !== SECRETS.fio)).toBe(true)
      expect(dictionary.entries.some((entry) => entry.real === SECRETS.client && entry.fake && entry.fake !== SECRETS.client)).toBe(true)
      const replacements = dictionary.entries.map((entry) => entry.fake).filter(Boolean)
      expect(replacements.length).toBeGreaterThan(4)
      for (const fake of replacements) {
        expect(lessonRaw.includes(fake) || html1.includes(fake) || html2.includes(fake) || html1.includes(htmlEscape(fake))).toBe(true)
      }

      await page.locator('.card').filter({ hasText: lesson.title }).getByRole('button', { name: 'Пакет' }).click()
      await expect.poll(async () => page.getByTestId('anonymize-guard').count(), { timeout: 3_000 }).toBe(0)
    } finally {
      await page.close()
    }

    const packed = await fetch(`${studio.url}api/lessons/${LESSON_A}/package`)
    expect(packed.ok).toBe(true)
    const zipBytes = Buffer.from(await packed.arrayBuffer())
    const opened = openPackage(zipBytes)
    expect([...opened.files.keys()].some((name) => name.includes('anonymizer') || name.endsWith('_uncategorized.json'))).toBe(false)
    for (const [name, bytes] of opened.files) {
      assertNoSecrets(`lesson.zip:${name}`, Buffer.from(bytes))
    }
    const packedLesson = Buffer.from(opened.files.get('lesson.json') ?? []).toString('utf8')
    const packedHtml = Buffer.from(opened.files.get('screens/s1.html') ?? []).toString('utf8')
    const dictionary = await readDictionary(lessonsDir, COURSE_ID)
    for (const entry of dictionary.entries) {
      if (!entry.fake) continue
      expect(
        packedLesson.includes(entry.fake)
        || packedHtml.includes(entry.fake)
        || packedHtml.includes(htmlEscape(entry.fake)),
      ).toBe(true)
    }

    const exportResponse = await fetch(`${studio.url}api/export`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: new URL(studio.url).origin,
        'X-Studio-Secret': (await (await fetch(`${studio.url}api/session`)).json() as { secret: string }).secret,
      },
      body: JSON.stringify({ ids: [LESSON_A] }),
    })
    expect(exportResponse.ok).toBe(true)
    const trainer = await readFile(path.join(lessonsDir, 'trainer.html'), 'utf8')
    assertNoSecrets('trainer.html', trainer)
    expect(trainer.includes(dictionary.entries.find((entry) => entry.real === SECRETS.fio)?.fake ?? '___missing___')).toBe(true)
    expect(existsSync(path.join(anonymizerDirFromLessons(lessonsDir), `${COURSE_ID}.json`))).toBe(true)
    expect(trainer.includes(COURSE_ID) && trainer.includes('"real"')).toBe(false)
  })

  it('правка и удаление записи словаря сохраняются и действуют на следующий урок', { timeout: 180_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'ru-RU' })
    try {
      await openStudio(page, studio.url)
      await openAnonymizer(page, LESSON_A)
      await page.getByRole('button', { name: 'Открыть словарь' }).click()
      const panel = page.getByTestId('anonymizer-dictionary')
      await panel.waitFor()
      const fioRow = panel.locator('tr').filter({ hasText: SECRETS.fio })
      await fioRow.locator('input').fill(EDITED_FIO_FAKE)
      const emailRow = panel.locator('tr').filter({ hasText: SECRETS.email })
      await emailRow.getByRole('button', { name: 'Удалить' }).click()
      await panel.getByRole('button', { name: 'Сохранить словарь' }).click()
      await expect.poll(async () => panel.getByRole('button', { name: 'Сохранить словарь' }).isEnabled(), { timeout: 15_000 }).toBe(true)

      const saved = await readDictionary(lessonsDir, COURSE_ID)
      expect(saved.entries.some((entry) => entry.real === SECRETS.fio && entry.fake === EDITED_FIO_FAKE)).toBe(true)
      expect(saved.entries.some((entry) => entry.real === SECRETS.email)).toBe(false)

      await page.getByRole('button', { name: 'Назад' }).click()
      await page.getByRole('heading', { name: 'Уроки' }).waitFor()
      await openAnonymizer(page, LESSON_B)
      await page.getByText(SECRETS.fio).first().waitFor()
      const fioInput = page.locator('tr').filter({ hasText: SECRETS.fio }).locator('input:not([type="checkbox"])').first()
      await expect.poll(async () => fioInput.inputValue(), { timeout: 15_000 }).toBe(EDITED_FIO_FAKE)
      const emailInput = page.locator('tr').filter({ hasText: SECRETS.email }).locator('input:not([type="checkbox"])').first()
      await expect.poll(async () => emailInput.inputValue(), { timeout: 15_000 }).toBe('')
      const clientRow = page.locator('tr').filter({ hasText: SECRETS.client })
      await clientRow.first().waitFor()
      const clientFake = await clientRow.locator('input:not([type="checkbox"])').first().inputValue()
      const dictionary = await readDictionary(lessonsDir, COURSE_ID)
      const clientEntry = dictionary.entries.find((entry) => entry.real === SECRETS.client)
      expect(clientEntry?.fake).toBeTruthy()
      expect(clientFake).toBe(clientEntry?.fake)
    } finally {
      await page.close()
    }
  })

  it('урок без курса использует словарь «Без курса» (_uncategorized.json)', { timeout: 240_000 }, async () => {
    await writeCourseLink(lessonsDir, null, null)
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'ru-RU' })
    try {
      await openStudio(page, studio.url)
      await openAnonymizer(page, LESSON_FREE)
      await expect.poll(async () => page.getByTestId('anonymizer-dictionary-title').innerText()).toContain('Без курса')
      const fioInput = page.locator('tr').filter({ hasText: SECRETS.fio }).locator('input:not([type="checkbox"])').first()
      await expect.poll(async () => fioInput.inputValue(), { timeout: 15_000 }).toBe('')
      await acceptAllFormatHints(page)
      await suggestAll(page)
      await selectScreenText(page, SECRETS.client)
      await page.getByRole('tab', { name: 'Таблица замен' }).click()
      await suggestAll(page)
      await applyAnonymization(page)
      await expect.poll(async () => page.getByTestId(`anonymize-status-${LESSON_FREE}`).innerText(), { timeout: 20_000 }).toContain('Обезличен')
    } finally {
      await page.close()
    }

    const uncategorized = path.join(anonymizerDirFromLessons(lessonsDir), '_uncategorized.json')
    expect(existsSync(uncategorized)).toBe(true)
    const dictionary = await readDictionary(lessonsDir, '_uncategorized')
    expect(dictionary.courseId).toBeNull()
    expect(dictionary.entries.some((entry) => entry.real === SECRETS.fio && entry.fake && entry.fake !== SECRETS.fio)).toBe(true)
    const lessonRaw = await readFile(path.join(lessonsDir, LESSON_FREE, 'lesson.json'), 'utf8')
    const lesson = JSON.parse(lessonRaw) as { anonymization?: { status: string; dictionaryKey?: string; updatedAt?: string } }
    expect(lesson.anonymization?.status).toBe('done')
    expect(lesson.anonymization?.dictionaryKey).toBe('_uncategorized')
    expect(lesson.anonymization?.updatedAt).toBeTruthy()
    assertNoSecrets('uncategorized lesson.json', lessonRaw)
    expect(existsSync(path.join(lessonsDir, COURSE_ID))).toBe(false)
  })

  it('после обезличивания пакет, trainer.html и публикация проходят без AnonymizeGuardDialog', { timeout: 180_000 }, async () => {
    await writeCourseLink(lessonsDir, COURSE_ID, COURSE_TITLE)
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'ru-RU' })
    try {
      await page.route('**/api/lessons/*/publish', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            lessonId: LESSON_A,
            externalId: 'ext-1',
            title: TITLE_A,
            status: 'draft',
            versionId: 'v1',
            versionNo: 1,
            newLesson: true,
            url: 'http://127.0.0.1:9/lessons/ext-1',
            adminUrl: 'http://127.0.0.1:9/admin',
          }),
        })
      })
      await openStudio(page, studio.url)
      await expect.poll(async () => page.getByTestId(`anonymize-status-${LESSON_A}`).innerText()).toContain('Обезличен')

      const downloadPromise = page.waitForEvent('download', { timeout: 30_000 })
      await page.locator('.card').filter({ hasText: TITLE_A }).getByRole('button', { name: 'Пакет' }).click()
      await expect.poll(async () => page.getByTestId('anonymize-guard').count(), { timeout: 3_000 }).toBe(0)
      const download = await downloadPromise
      const zipPath = path.join(root, 'after-anon.lesson.zip')
      await download.saveAs(zipPath)
      const opened = openPackage(await readFile(zipPath))
      for (const [name, bytes] of opened.files) {
        assertNoSecrets(`downloaded zip:${name}`, Buffer.from(bytes))
      }

      expect(await page.getByRole('button', { name: 'Скачать trainer.html' }).count()).toBe(0)
      const exported = await page.evaluate(async (lessonId) => {
        const session = await fetch('/api/session').then((response) => response.json()) as { secret: string }
        const response = await fetch('/api/export', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Studio-Secret': session.secret },
          body: JSON.stringify({ ids: [lessonId] }),
        })
        return { ok: response.ok, payload: await response.json() as { file?: string } }
      }, LESSON_A)
      expect(exported.ok).toBe(true)
      await expect.poll(async () => existsSync(path.join(lessonsDir, exported.payload.file ?? 'trainer.html')), { timeout: 15_000 }).toBe(true)
      assertNoSecrets('trainer.html after export', await readFile(path.join(lessonsDir, 'trainer.html'), 'utf8'))
      await openStudio(page, studio.url)
      await expect.poll(async () => page.getByTestId(`anonymize-status-${LESSON_A}`).innerText()).toContain('Обезличен')

      const publishWait = page.waitForResponse((response) => response.url().includes(`/api/lessons/${LESSON_A}/publish`), { timeout: 30_000 })
      await page.getByTestId(`publish-${LESSON_A}`).click()
      await expect.poll(async () => page.getByTestId('anonymize-guard').count(), { timeout: 3_000 }).toBe(0)
      expect((await publishWait).ok()).toBe(true)
    } finally {
      await page.close()
    }
  })
})
