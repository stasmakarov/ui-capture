import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { afterAll, beforeAll, describe, it } from 'vitest'
import { chromium } from 'playwright'
import { PNG } from 'pngjs'
import { crc32 } from '../package/zipStore.ts'
import { checkFfmpegAvailability } from './ffmpeg.ts'
import { startStudioDev } from './devStudio.ts'

process.env.UITRAINER_HEADLESS = '1'
process.env.UITRAINER_ALLOW_LOOPBACK_DOWNLOAD = '1'
process.env.UITRAINER_YTDLP_AUTO_DOWNLOAD = '0'

const availability = await checkFfmpegAvailability()
const ffmpegAvailable = availability.available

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

function buildZip(entries: { path: string; bytes: Buffer }[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.path, 'utf8')
    const compressed = deflateRawSync(entry.bytes)
    const crc = crc32(entry.bytes)
    const local = Buffer.alloc(30 + name.length + compressed.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(8, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(entry.bytes.length, 22)
    local.writeUInt16LE(name.length, 26)
    name.copy(local, 30)
    compressed.copy(local, 30 + name.length)
    locals.push(local)
    const central = Buffer.alloc(46 + name.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(8, 10)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(compressed.length, 20)
    central.writeUInt32LE(entry.bytes.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    name.copy(central, 46)
    centrals.push(central)
    offset += local.length
  }
  const centralDir = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralDir.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, centralDir, end])
}

describe('создание уроков по URL (E2E)', () => {
  const rootPromise = mkdtemp(path.join(tmpdir(), 'ui-url-e2e-'))
  let root = ''
  let studio: Awaited<ReturnType<typeof startStudioDev>>
  let browser: Awaited<ReturnType<typeof chromium.launch>>
  let fileBase = ''
  let closeFiles: () => Promise<void> = async () => undefined

  beforeAll(async () => {
    root = await rootPromise
    const lessonsDir = path.join(root, 'lessons')
    await mkdir(lessonsDir, { recursive: true })
    const pngA = pngBuffer(80, 60, [200, 40, 40])
    const pngB = pngBuffer(80, 60, [40, 160, 40])
    const zip = buildZip([
      { path: 'one.png', bytes: pngA },
      { path: 'two.png', bytes: pngB },
    ])
    let videoBytes = Buffer.alloc(0)
    if (ffmpegAvailable) {
      const videoPath = path.join(root, 'clip.mp4')
      const result = spawnSync(availability.ffmpeg.path ?? 'ffmpeg', [
        '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=320x240:d=1:r=10', '-pix_fmt', 'yuv420p', videoPath,
      ], { encoding: 'utf8' })
      if (result.status !== 0) throw new Error(result.stderr)
      videoBytes = await readFile(videoPath)
    }
    const files = createServer((request, response) => {
      if (request.url === '/a.png') {
        response.writeHead(200, { 'Content-Type': 'image/png' })
        response.end(pngA)
        return
      }
      if (request.url === '/b.png') {
        response.writeHead(200, { 'Content-Type': 'image/png' })
        response.end(pngB)
        return
      }
      if (request.url === '/pack.zip') {
        response.writeHead(200, { 'Content-Type': 'application/zip' })
        response.end(zip)
        return
      }
      if (request.url === '/clip.mp4') {
        response.writeHead(200, { 'Content-Type': 'video/mp4' })
        response.end(videoBytes)
        return
      }
      response.writeHead(404)
      response.end()
    })
    await new Promise<void>((resolve) => files.listen(0, '127.0.0.1', resolve))
    const address = files.address()
    const port = typeof address === 'object' && address ? address.port : 0
    fileBase = `http://127.0.0.1:${port}`
    closeFiles = () => new Promise((resolve, reject) => files.close((error) => error ? reject(error) : resolve()))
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
    await closeFiles()
    delete process.env.UITRAINER_HEADLESS
    delete process.env.UITRAINER_ALLOW_LOOPBACK_DOWNLOAD
    delete process.env.UITRAINER_YTDLP_AUTO_DOWNLOAD
    await rm(root, { recursive: true, force: true })
  })

  it('создаёт урок из архива и списка картинок по ссылке', { timeout: 180_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'ru-RU' })
    await page.goto(studio.url)
    await page.getByRole('button', { name: 'Новый урок' }).click()
    await page.getByRole('tab', { name: /Собрать из скриншотов/ }).click()
    await page.getByRole('tab', { name: 'По ссылке (URL)' }).click()
    await page.locator('input[placeholder="Например: Поиск документа"]').fill('E2E урок из zip по ссылке')
    await page.getByPlaceholder(/Одна ссылка на архив/).fill(`${fileBase}/pack.zip`)
    await page.getByRole('button', { name: 'Создать урок' }).click()
    await page.getByRole('heading', { name: 'E2E урок из zip по ссылке' }).waitFor({ timeout: 60_000 })
  })

  it('создаёт урок из нескольких картинок по ссылке', { timeout: 180_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'ru-RU' })
    await page.goto(studio.url)
    await page.getByRole('button', { name: 'Новый урок' }).click()
    await page.getByRole('tab', { name: /Собрать из скриншотов/ }).click()
    await page.getByRole('tab', { name: 'По ссылке (URL)' }).click()
    await page.locator('input[placeholder="Например: Поиск документа"]').fill('E2E урок из картинок по ссылке')
    await page.getByPlaceholder(/Одна ссылка на архив/).fill(`${fileBase}/a.png\n${fileBase}/b.png`)
    await page.getByRole('button', { name: 'Создать урок' }).click()
    await page.getByRole('heading', { name: 'E2E урок из картинок по ссылке' }).waitFor({ timeout: 60_000 })
  })

  it.skipIf(!ffmpegAvailable)('создаёт видеосессию по ссылке', { timeout: 180_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'ru-RU' })
    await page.goto(studio.url)
    await page.getByRole('button', { name: 'Новый урок' }).click()
    await page.getByRole('tab', { name: /Из видео/ }).click()
    await page.getByRole('heading', { name: 'Из видео' }).waitFor()
    await page.getByRole('tab', { name: 'По ссылке (URL)' }).click()
    await page.getByPlaceholder('Прямая ссылка, Яндекс Диск, Google Диск, YouTube, Rutube или VK Видео').fill(`${fileBase}/clip.mp4`)
    await page.getByRole('button', { name: 'Скачать видео' }).click()
    await page.locator('p.meta').filter({ hasText: '320×240' }).waitFor({ timeout: 30_000 })
    await page.getByAltText('Предпросмотр кадра').waitFor()
  })
})
