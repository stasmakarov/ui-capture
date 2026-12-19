import { deflateRawSync } from 'node:zlib'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PNG } from 'pngjs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Page, chromium } from 'playwright'
import { lessonIdFromName } from '../capture/interactive.ts'
import { crc32 } from '../package/zipStore.ts'
import { startStudioDev } from './devStudio.ts'

const VIEW_W = 400
const VIEW_H = 300
const LESSON_TITLE = 'E2E урок из скриншотов'
const INPUT_VALUE = 'secret-e2e-42'
const STEP2_INSTRUCTION = 'Введите ожидаемое значение в поле'

process.env.UITRAINER_HEADLESS = '1'

function pngBuffer(width: number, height: number, fill: [number, number, number] = [70, 130, 180]): Buffer {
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

function jpegBuffer(width: number, height: number): Buffer {
  return Buffer.from([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x0b,
    0x08,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x01, 0x11, 0x00,
    0xff, 0xd9,
  ])
}

type ZipEntry = { path: string; bytes: Buffer; method?: 0 | 8 }

function buildZip(entries: ZipEntry[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.path, 'utf8')
    const method = entry.method ?? 8
    const flags = 0x0800
    const uncompressed = entry.bytes
    const compressed = method === 0 ? uncompressed : deflateRawSync(uncompressed)
    const crc = crc32(uncompressed)
    const local = Buffer.alloc(30 + name.length + compressed.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(uncompressed.length, 22)
    local.writeUInt16LE(name.length, 26)
    name.copy(local, 30)
    compressed.copy(local, 30 + name.length)
    locals.push(local)

    const central = Buffer.alloc(46 + name.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(flags, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(compressed.length, 20)
    central.writeUInt32LE(uncompressed.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    name.copy(central, 46)
    centrals.push(central)
    offset += local.length
  }
  const centralSize = centrals.reduce((sum, item) => sum + item.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, ...centrals, end])
}

function fieldInput(page: Page, label: string) {
  return page.locator('label.field').filter({
    has: page.locator('span', { hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }),
  }).locator('input, textarea').first()
}

async function drawZone(page: Page, fromX: number, fromY: number, toX: number, toY: number) {
  const layer = page.locator('.shot-zone-layer').first()
  await layer.waitFor({ state: 'visible' })
  const box = await layer.boundingBox()
  expect(box).toBeTruthy()
  const rect = box!
  await page.mouse.move(rect.x + fromX, rect.y + fromY)
  await page.mouse.down()
  await page.mouse.move(rect.x + toX, rect.y + toY, { steps: 8 })
  await page.mouse.up()
  await expect.poll(
    async () => await page.locator('.shot-zone-meta .meta').first().innerText(),
    { timeout: 10_000 },
  ).not.toContain('Нарисуйте')
}

async function expectContains(locator: ReturnType<Page['locator']>, text: string) {
  await expect.poll(async () => await locator.innerText(), { timeout: 15_000 }).toContain(text)
}

async function selectStep(page: Page, stepNumber: number) {
  await page.locator('.step-list .step-select').nth(stepNumber - 1).click()
}

async function mockPlatformConnected(page: Page) {
  await page.route('**/api/platform', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          connected: true,
          server: 'http://127.0.0.1:8090',
          username: 'trainer',
          courseId: null,
          courseTitle: 'Курс E2E',
          expiresAt: null,
        }),
      })
      return
    }
    await route.continue()
  })
}

describe('урок из скриншотов (E2E)', () => {
  const rootPromise = mkdtemp(path.join(tmpdir(), 'ui-shot-lesson-e2e-'))
  let root = ''
  let lessonsDir = ''
  let assetsDir = ''
  let zipPath = ''
  let studio: Awaited<ReturnType<typeof startStudioDev>>
  let browser: Awaited<ReturnType<typeof chromium.launch>>

  beforeAll(async () => {
    root = await rootPromise
    lessonsDir = path.join(root, 'lessons')
    assetsDir = path.join(root, 'assets')
    await mkdir(lessonsDir, { recursive: true })
    await mkdir(assetsDir, { recursive: true })

    const pngA = pngBuffer(VIEW_W, VIEW_H, [200, 80, 80])
    const pngB = pngBuffer(VIEW_W, VIEW_H, [80, 160, 80])
    const jpgB = jpegBuffer(VIEW_W, VIEW_H)
    const jpgReplace = jpegBuffer(VIEW_W, VIEW_H)

    await writeFile(path.join(assetsDir, '2-shot.png'), pngA)
    await writeFile(path.join(assetsDir, '10-shot.png'), pngB)
    await writeFile(path.join(assetsDir, 'step-b.jpg'), jpgB)
    await writeFile(path.join(assetsDir, 'replace-step2.jpg'), jpgReplace)

    zipPath = path.join(assetsDir, 'import.zip')
    await writeFile(zipPath, buildZip([
      {
        path: 'index.txt',
        bytes: Buffer.from('2-shot.png\n10-shot.png\nstep-b.jpg\nmissing-asset.png\n', 'utf8'),
        method: 0,
      },
      { path: '2-shot.png', bytes: pngA },
      { path: '10-shot.png', bytes: pngB },
      { path: 'step-b.jpg', bytes: jpgB },
      { path: 'readme.txt', bytes: Buffer.from('not an image', 'utf8'), method: 0 },
      { path: '__MACOSX/._2-shot.png', bytes: Buffer.from('junk', 'utf8'), method: 0 },
      { path: 'fake.png', bytes: Buffer.from('not-png', 'utf8'), method: 0 },
    ]))

    studio = await startStudioDev({
      port: 0,
      open: false,
      lessonsDir,
      capturesDir: path.join(root, 'captures'),
    })
    browser = await chromium.launch({ headless: true })
  })

  afterAll(async () => {
    await browser?.close()
    await studio?.close()
    delete process.env.UITRAINER_HEADLESS
    await rm(root, { recursive: true, force: true })
  })

  it('zip, редактор, плеер и напоминание перед публикацией', { timeout: 300_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'ru-RU' })
    await mockPlatformConnected(page)
    await page.goto(studio.url)
    await page.getByRole('button', { name: 'Новый урок' }).click()
    await page.getByRole('button', { name: 'Собрать из скриншотов' }).click()
    await page.getByRole('heading', { name: 'Собрать из скриншотов' }).waitFor()

    await page.locator('.shot-drop input[accept=".zip,.rar,application/zip,application/vnd.rar,application/x-rar-compressed"]').setInputFiles(zipPath)
    const report = page.locator('.import-report')
    await report.waitFor()
    await expectContains(report, 'Принято скриншотов: 3')
    await expectContains(report, 'Пропущен readme.txt')
    await expectContains(report, 'Пропущен fake.png')
    await expectContains(report, 'В index.txt нет картинки: missing-asset.png')

    const beforeReorder = await page.locator('.shot-filmstrip strong').allTextContents()
    expect(beforeReorder.map((line) => line.replace(/^\d+\.\s*/, ''))).toEqual([
      '2-shot.png',
      '10-shot.png',
      'step-b.jpg',
    ])

    await page.locator('.shot-filmstrip li').last().getByLabel('Переместить выше').click()
    await page.locator('.shot-filmstrip li').nth(1).getByLabel('Переместить выше').click()
    const afterReorder = await page.locator('.shot-filmstrip strong').allTextContents()
    expect(afterReorder[0]).toContain('step-b.jpg')

    await page.locator('input[placeholder="Например: Поиск документа"]').fill(LESSON_TITLE)
    await page.getByRole('button', { name: 'Создать урок' }).click()
    await page.getByRole('heading', { name: LESSON_TITLE }).waitFor({ timeout: 60_000 })

    const lessonId = lessonIdFromName(LESSON_TITLE)

    await selectStep(page, 1)
    await page.locator('.shot-zone img').first().waitFor({ state: 'visible' })
    await drawZone(page, 30, 30, 140, 110)

    await selectStep(page, 2)
    await page.getByRole('radio', { name: 'Ввод текста' }).check()
    await drawZone(page, 40, 50, 260, 100)
    await fieldInput(page, 'Инструкция').fill(STEP2_INSTRUCTION)
    await fieldInput(page, 'Ожидаемый ввод').fill(INPUT_VALUE)

    const boxBeforeReplace = await page.locator('.shot-zone-meta .meta').first().innerText()

    await selectStep(page, 3)
    await page.locator('.shot-zone img').first().waitFor({ state: 'visible' })
    await drawZone(page, 20, 20, 320, 220)
    await page.getByRole('radio', { name: 'Выбор из списка' }).check()
    await page.getByRole('button', { name: 'Добавить вариант' }).click()
    const optionRows = page.locator('.select-options li')
    await optionRows.nth(0).locator('label').nth(1).locator('input').fill('Первый')
    await optionRows.nth(1).locator('label').nth(1).locator('input').fill('Второй')
    await optionRows.nth(2).locator('label').nth(1).locator('input').fill('Третий')
    await page.locator('.select-options li').nth(2).getByRole('radio', { name: 'Правильный вариант' }).check()

    await selectStep(page, 2)
    await page.locator('input[type="file"][accept="image/png,image/jpeg"]').setInputFiles(path.join(assetsDir, 'replace-step2.jpg'))
    await page.locator('.shot-zone img').first().waitFor({ state: 'visible' })
    expect(await fieldInput(page, 'Инструкция').inputValue()).toBe(STEP2_INSTRUCTION)
    expect(await fieldInput(page, 'Ожидаемый ввод').inputValue()).toBe(INPUT_VALUE)
    const boxAfterReplace = await page.locator('.shot-zone-meta .meta').first().innerText()
    expect(boxAfterReplace).toBe(boxBeforeReplace)

    await page.getByRole('button', { name: 'Сохранить' }).click()
    await page.getByText('Есть несохранённые изменения').waitFor({ state: 'hidden' })

    const saved = JSON.parse(await readFile(path.join(lessonsDir, lessonId, 'lesson.json'), 'utf8')) as {
      steps: Array<{ action: string; expectedValue: string; instruction: string }>
      screens: Array<{ hotspots: Array<{ box: { width: number } }> }>
    }
    const inputStep = saved.steps.find((step) => step.action === 'input')
    expect(inputStep?.expectedValue).toBe(INPUT_VALUE)
    expect(inputStep?.instruction).toBe(STEP2_INSTRUCTION)
    expect(saved.steps.some((step) => step.action === 'select' && step.expectedValue === 'Третий')).toBe(true)
    expect(saved.screens.some((screen) => screen.hotspots.some((hotspot) => hotspot.box.width >= 12))).toBe(true)

    await page.getByRole('button', { name: 'К просмотру' }).click()
    await page.getByRole('heading', { name: 'Просмотр урока' }).waitFor()
    const frame = page.frameLocator('iframe.preview-frame')
    await frame.locator('.frame img').first().waitFor({ timeout: 30_000 })
    expect(await frame.getByRole('button', { name: 'Разметка' }).count()).toBe(0)
    await frame.getByText('Режим: скриншот').waitFor({ state: 'visible' })

    await frame.getByText('Шаг 1 из 3').waitFor()
    const clickSpot = frame.locator('button.spot-on').first()
    await clickSpot.waitFor({ state: 'visible' })
    await clickSpot.click({ force: true })
    await expect.poll(
      async () => await frame.locator('.now .kicker').innerText(),
      { timeout: 15_000 },
    ).toContain('Шаг 2')

    const input = frame.locator('input.shot-input')
    await input.waitFor({ state: 'visible', timeout: 15_000 })
    await input.fill(INPUT_VALUE)
    await expect.poll(
      async () => await frame.locator('.now .kicker').innerText(),
      { timeout: 15_000 },
    ).toContain('Шаг 3')

    await frame.locator('select.shot-input').selectOption({ label: 'Третий' })
    await frame.getByText('Урок пройден').waitFor({ timeout: 20_000 })

    await page.getByRole('button', { name: 'К каталогу' }).click()
    await page.getByRole('button', { name: 'Новый урок' }).waitFor()

    await page.getByTestId(`publish-${lessonId}`).click()
    await page.getByRole('heading', { name: 'Проверьте скриншоты перед отправкой' }).waitFor()
    await page.getByText('Проверьте, что на скриншотах нет реальных данных').waitFor()
    await page.getByRole('button', { name: 'Вернуться к редактированию' }).click()
    await page.getByRole('heading', { name: LESSON_TITLE }).waitFor()
    await page.getByRole('button', { name: 'К просмотру' }).click()
    await page.getByRole('button', { name: 'К каталогу' }).click()
    const card = page.locator('.card').filter({ hasText: LESSON_TITLE })
    await card.getByRole('button', { name: 'Пакет' }).click()
    await page.getByRole('heading', { name: 'Проверьте скриншоты перед отправкой' }).waitFor()
    await page.getByRole('button', { name: 'Вернуться к редактированию' }).click()
    await page.getByRole('button', { name: 'К просмотру' }).click()
    await page.getByRole('button', { name: 'К каталогу' }).click()
    await page.getByRole('button', { name: 'Новый урок' }).waitFor()

    const cardAgain = page.locator('.card').filter({ hasText: LESSON_TITLE })
    await cardAgain.locator('input[type="checkbox"]').check()
    await page.getByRole('button', { name: 'Скачать trainer.html' }).click()
    await page.getByRole('heading', { name: 'Проверьте скриншоты перед отправкой' }).waitFor()
    await page.getByRole('button', { name: 'Вернуться к редактированию' }).click()
    await page.close()
  })

  it('импорт папки показывает порядок и пропуски', { timeout: 120_000 }, async () => {
    const folderDir = path.join(assetsDir, 'shots-import')
    await mkdir(folderDir, { recursive: true })
    await writeFile(path.join(folderDir, '10-shot.png'), pngBuffer(VIEW_W, VIEW_H, [120, 120, 120]))
    await writeFile(path.join(folderDir, '2-shot.png'), pngBuffer(VIEW_W, VIEW_H, [90, 90, 90]))
    await writeFile(path.join(folderDir, 'notes.txt'), 'skip me')

    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'ru-RU' })
    await page.goto(studio.url)
    await page.getByRole('button', { name: 'Новый урок' }).click()
    await page.getByRole('button', { name: 'Собрать из скриншотов' }).click()

    await page.locator('.shot-drop input[type="file"][webkitdirectory]').setInputFiles(folderDir)
    await page.locator('.import-report').waitFor()
    await expectContains(page.locator('.import-report'), 'Принято скриншотов: 2')
    await expectContains(page.locator('.import-report'), 'Пропущен shots-import/notes.txt')
    const names = await page.locator('.shot-filmstrip strong').allTextContents()
    expect(names.map((line) => line.replace(/^\d+\.\s*/, ''))).toEqual(['2-shot.png', '10-shot.png'])
    await page.close()
  })
})