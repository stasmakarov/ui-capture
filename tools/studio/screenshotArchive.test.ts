import { deflateRawSync } from 'node:zlib'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  naturalComparePaths,
  orderByIndexFile,
  parseIndexFile,
} from '../../shared/screenshotOrder.ts'
import { crc32 } from '../package/zipStore.ts'
import {
  MAX_ARCHIVE_ENTRIES,
  MAX_LESSON_IMAGE_BYTES,
  MAX_SCREENSHOT_FILE_BYTES,
  ScreenshotLessonError,
  detectArchiveKind,
  readScreenshotArchive,
  readScreenshotFolder,
} from './screenshotLesson.ts'
import {
  buildRar4,
  buildRar5,
  rar5EncryptedExtra,
  rar5SymlinkExtra,
} from './rarTestFixtures.ts'
import { startStudio } from './server.ts'

function minimalPng(width: number, height: number): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const chunk = Buffer.alloc(25)
  chunk.writeUInt32BE(13, 0)
  chunk.write('IHDR', 4)
  chunk.writeUInt32BE(width, 8)
  chunk.writeUInt32BE(height, 12)
  chunk[16] = 8
  chunk[17] = 2
  chunk.writeUInt32BE(0, 21)
  return Buffer.concat([signature, chunk])
}

function minimalJpeg(width: number, height: number): Buffer {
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

type TestZipEntry = {
  path: string
  bytes: Uint8Array
  method?: 0 | 8
  flags?: number
  versionMadeBy?: number
  externalAttrs?: number
}

function buildZip(entries: TestZipEntry[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.path, 'utf8')
    const method = entry.method ?? 8
    const flags = entry.flags ?? 0x0800
    const uncompressed = Buffer.from(entry.bytes)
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

    const versionMadeBy = entry.versionMadeBy ?? 20
    const externalAttrs = entry.externalAttrs ?? 0
    const central = Buffer.alloc(46 + name.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(versionMadeBy, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(flags, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(compressed.length, 20)
    central.writeUInt32LE(uncompressed.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(externalAttrs, 38)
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

function pngPart(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer
}

describe('orderByIndexFile и натуральная сортировка', () => {
  it('сортирует 2.png раньше 10.png', () => {
    expect(naturalComparePaths('2.png', '10.png')).toBeLessThan(0)
    const ordered = orderByIndexFile(
      [{ path: '10.png' }, { path: '2.png' }, { path: '1.png' }],
      (item) => item.path,
    )
    expect(ordered.ordered.map((item) => item.path)).toEqual(['1.png', '2.png', '10.png'])
  })

  it('разбирает index.txt: BOM, CRLF, комментарии, пустые строки и повторы', () => {
    const text = '\uFEFF# порядок\r\n\r\n  10.png  \r\nsub/2.png\r\n# skip\r\n10.png\r\n1.png\r\n'
    expect(parseIndexFile(text)).toEqual(['10.png', 'sub/2.png', '1.png'])
  })

  it('ставит неперечисленные в конец и сообщает unlisted/missing', () => {
    const items = [
      { path: 'pack/10.png' },
      { path: 'pack/2.png' },
      { path: 'pack/extra.png' },
    ]
    const result = orderByIndexFile(items, (item) => item.path, '10.png\nmissing.png\n2.png\n', 'pack')
    expect(result.ordered.map((item) => item.path)).toEqual(['pack/10.png', 'pack/2.png', 'pack/extra.png'])
    expect(result.warnings).toEqual([
      { kind: 'missing', path: 'missing.png' },
      { kind: 'unlisted', path: 'pack/extra.png' },
    ])
  })
})

describe('readScreenshotArchive', () => {
  it('импортирует PNG/JPG из вложенных папок в натуральном порядке', async () => {
    const archive = buildZip([
      { path: 'shots/10.png', bytes: minimalPng(10, 10) },
      { path: 'shots/2.jpg', bytes: minimalJpeg(8, 8) },
      { path: 'shots/1.png', bytes: minimalPng(4, 4) },
    ])
    const parsed = await readScreenshotArchive(archive)
    const ordered = orderByIndexFile(parsed.images, (item) => item.path, parsed.indexText, parsed.rootPrefix)
    expect(ordered.ordered.map((item) => item.path)).toEqual(['shots/1.png', 'shots/2.jpg', 'shots/10.png'])
  })

  it('пропускает мусор и не считает корневой index.txt пропущенным', async () => {
    const archive = buildZip([
      { path: 'index.txt', bytes: Buffer.from('2.png\n1.png\n') },
      { path: '1.png', bytes: minimalPng(3, 3) },
      { path: '2.png', bytes: minimalPng(3, 3) },
      { path: '__MACOSX/1.png', bytes: minimalPng(3, 3) },
      { path: '.hidden.png', bytes: minimalPng(3, 3) },
      { path: 'Thumbs.db', bytes: Buffer.from('junk') },
      { path: 'notes.txt', bytes: Buffer.from('text') },
      { path: 'fake.png', bytes: Buffer.from('not-an-image') },
      { path: 'nested/index.txt', bytes: Buffer.from('nope.png\n') },
    ])
    const parsed = await readScreenshotArchive(archive)
    expect(parsed.images.map((item) => item.path).sort()).toEqual(['1.png', '2.png'])
    expect(parsed.indexText).toContain('2.png')
    expect(parsed.skipped.map((item) => item.path).sort()).toEqual([
      '.hidden.png',
      'Thumbs.db',
      '__MACOSX/1.png',
      'fake.png',
      'notes.txt',
    ])
    expect(parsed.skipped.some((item) => item.path.endsWith('index.txt'))).toBe(false)
    const ordered = orderByIndexFile(parsed.images, (item) => item.path, parsed.indexText, parsed.rootPrefix)
    expect(ordered.ordered.map((item) => item.path)).toEqual(['2.png', '1.png'])
    expect(parsed.skipped.some((item) => item.path === 'index.txt')).toBe(false)
  })

  it('использует index.txt в корне обёртки и игнорирует index.txt в подпапке', async () => {
    const archive = buildZip([
      { path: 'pack/index.txt', bytes: Buffer.from('b.png\na.png\n') },
      { path: 'pack/a.png', bytes: minimalPng(2, 2) },
      { path: 'pack/b.png', bytes: minimalPng(2, 2) },
      { path: 'pack/sub/index.txt', bytes: Buffer.from('a.png\n') },
    ])
    const parsed = await readScreenshotArchive(archive)
    const ordered = orderByIndexFile(parsed.images, (item) => item.path, parsed.indexText, parsed.rootPrefix)
    expect(parsed.rootPrefix).toBe('pack')
    expect(ordered.ordered.map((item) => item.path)).toEqual(['pack/b.png', 'pack/a.png'])
  })

  it('отклоняет zip-bomb, traversal, лимиты и не-zip', async () => {
    const bomb = buildZip([{ path: 'bomb.png', bytes: Buffer.alloc(64 * 1024, 0), method: 8 }])
    await expect(readScreenshotArchive(bomb)).rejects.toThrow(/коэффициент сжатия/)

    await expect(readScreenshotArchive(buildZip([
      { path: '../evil.png', bytes: minimalPng(2, 2) },
    ]))).rejects.toThrow(ScreenshotLessonError)

    await expect(readScreenshotArchive(buildZip([
      { path: '/abs.png', bytes: minimalPng(2, 2) },
    ]))).rejects.toThrow(/Абсолютный путь/)

    const tooMany = buildZip(Array.from({ length: MAX_ARCHIVE_ENTRIES + 1 }, (_, index) => ({
      path: `f${index}.txt`,
      bytes: Buffer.from('x'),
      method: 0 as const,
    })))
    await expect(readScreenshotArchive(tooMany)).rejects.toThrow(/больше 500/)

    const huge = Buffer.alloc(MAX_SCREENSHOT_FILE_BYTES + 1, 1)
    huge[0] = 0x89
    huge[1] = 0x50
    huge[2] = 0x4e
    huge[3] = 0x47
    await expect(readScreenshotArchive(buildZip([{ path: 'huge.png', bytes: huge, method: 0 }]))).rejects.toThrow(/больше/)

    await expect(readScreenshotArchive(Buffer.from('not-a-zip'))).rejects.toThrow(/не zip/)
    await expect(readScreenshotArchive(buildZip([{ path: 'readme.txt', bytes: Buffer.from('hi') }]))).rejects.toThrow(/нет PNG/)
  })

  it('пропускает симлинки, шифрованные записи и вложенные архивы', async () => {
    const archive = buildZip([
      { path: 'ok.png', bytes: minimalPng(2, 2) },
      {
        path: 'link.png',
        bytes: Buffer.from('ok.png'),
        versionMadeBy: 0x0314,
        externalAttrs: (0o120777 << 16) >>> 0,
      },
      { path: 'secret.png', bytes: minimalPng(2, 2), flags: 0x0801 },
      { path: 'inner.zip', bytes: buildZip([{ path: 'x.png', bytes: minimalPng(1, 1) }]) },
    ])
    const parsed = await readScreenshotArchive(archive)
    expect(parsed.images.map((item) => item.path)).toEqual(['ok.png'])
    expect(parsed.skipped).toEqual(expect.arrayContaining([
      { path: 'link.png', reason: 'симлинк' },
      { path: 'secret.png', reason: 'зашифрованная запись' },
      { path: 'inner.zip', reason: 'вложенный архив' },
    ]))
  })

  it('отклоняет сумму распакованных байт больше 200 МБ', async () => {
    const chunk = Buffer.alloc(MAX_SCREENSHOT_FILE_BYTES, 7)
    const count = Math.floor(MAX_LESSON_IMAGE_BYTES / MAX_SCREENSHOT_FILE_BYTES) + 1
    const entries = Array.from({ length: count }, (_, index) => ({
      path: `part-${index}.bin`,
      bytes: chunk,
      method: 0 as const,
    }))
    await expect(readScreenshotArchive(buildZip(entries))).rejects.toThrow(/Суммарный размер|200/)
  })
})

describe('readScreenshotArchive rar', () => {
  it('определяет RAR4 и RAR5 по magic bytes', () => {
    expect(detectArchiveKind(buildRar4([{ path: 'a.png', bytes: minimalPng(2, 2) }]))).toBe('rar')
    expect(detectArchiveKind(buildRar5([{ path: 'a.png', bytes: minimalPng(2, 2) }]))).toBe('rar')
    expect(detectArchiveKind(buildZip([{ path: 'a.png', bytes: minimalPng(2, 2) }]))).toBe('zip')
  })

  it('импортирует PNG/JPG, index.txt и пропускает мусор из RAR4 и RAR5', async () => {
    for (const build of [buildRar4, buildRar5]) {
      const archive = build([
        { path: 'index.txt', bytes: Buffer.from('2.jpg\n1.png\n') },
        { path: '1.png', bytes: minimalPng(3, 3) },
        { path: '2.jpg', bytes: minimalJpeg(4, 4) },
        { path: '__MACOSX/1.png', bytes: minimalPng(3, 3) },
        { path: '.hidden.png', bytes: minimalPng(3, 3) },
        { path: 'Thumbs.db', bytes: Buffer.from('junk') },
        { path: 'notes.txt', bytes: Buffer.from('text') },
        { path: 'nested/index.txt', bytes: Buffer.from('1.png\n') },
        { path: 'inner.rar', bytes: Buffer.from('not-unpacked-as-image') },
      ])
      const parsed = await readScreenshotArchive(archive)
      expect(parsed.images.map((item) => item.path).sort()).toEqual(['1.png', '2.jpg'])
      expect(parsed.indexText).toContain('2.jpg')
      expect(parsed.skipped.map((item) => item.path).sort()).toEqual([
        '.hidden.png',
        'Thumbs.db',
        '__MACOSX/1.png',
        'inner.rar',
        'notes.txt',
      ])
      const ordered = orderByIndexFile(parsed.images, (item) => item.path, parsed.indexText, parsed.rootPrefix)
      expect(ordered.ordered.map((item) => item.path)).toEqual(['2.jpg', '1.png'])
    }
  })

  it('пропускает зашифрованные записи и симлинки в RAR', async () => {
    const rar4 = await readScreenshotArchive(buildRar4([
      { path: 'ok.png', bytes: minimalPng(2, 2) },
      { path: 'secret.png', bytes: minimalPng(2, 2), flags: 0x0004 },
      { path: 'link.png', bytes: Buffer.from('ok.png'), attr: 0xa1ff },
    ]))
    expect(rar4.images.map((item) => item.path)).toEqual(['ok.png'])
    expect(rar4.skipped).toEqual(expect.arrayContaining([
      { path: 'secret.png', reason: 'зашифрованная запись' },
      { path: 'link.png', reason: 'симлинк' },
    ]))

    const rar5 = await readScreenshotArchive(buildRar5([
      { path: 'ok.png', bytes: minimalPng(2, 2) },
      { path: 'secret.png', bytes: minimalPng(2, 2), extra: rar5EncryptedExtra() },
      { path: 'link.png', bytes: Buffer.from('ok.png'), extra: rar5SymlinkExtra('ok.png'), attr: 0xa1ff },
    ]))
    expect(rar5.images.map((item) => item.path)).toEqual(['ok.png'])
    expect(rar5.skipped).toEqual(expect.arrayContaining([
      { path: 'secret.png', reason: 'зашифрованная запись' },
      { path: 'link.png', reason: 'симлинк' },
    ]))
  })

  it('отклоняет traversal, лимиты и повреждённый RAR', async () => {
    await expect(readScreenshotArchive(buildRar4([
      { path: '../evil.png', bytes: minimalPng(2, 2) },
    ]))).rejects.toThrow(ScreenshotLessonError)
    await expect(readScreenshotArchive(buildRar5([
      { path: '/abs.png', bytes: minimalPng(2, 2) },
    ]))).rejects.toThrow(/Абсолютный путь/)

    const tooMany = buildRar4(Array.from({ length: MAX_ARCHIVE_ENTRIES + 1 }, (_, index) => ({
      path: `f${index}.txt`,
      bytes: Buffer.from('x'),
    })))
    await expect(readScreenshotArchive(tooMany)).rejects.toThrow(/больше 500/)

    const huge = Buffer.alloc(MAX_SCREENSHOT_FILE_BYTES + 1, 1)
    huge[0] = 0x89
    huge[1] = 0x50
    huge[2] = 0x4e
    huge[3] = 0x47
    await expect(readScreenshotArchive(buildRar5([{ path: 'huge.png', bytes: huge }]))).rejects.toThrow(/больше/)

    const corrupted = Buffer.from(buildRar4([{ path: 'a.png', bytes: minimalPng(2, 2) }]))
    corrupted[24] = (corrupted[24] ?? 0) ^ 0xff
    await expect(readScreenshotArchive(corrupted)).rejects.toThrow(/Повреждён|rar|архив/)
    await expect(readScreenshotArchive(buildRar5([{ path: 'readme.txt', bytes: Buffer.from('hi') }]))).rejects.toThrow(/нет PNG/)
  })

  it('отклоняет сумму распакованных байт RAR больше 200 МБ', async () => {
    const chunk = Buffer.alloc(MAX_SCREENSHOT_FILE_BYTES, 7)
    const count = Math.floor(MAX_LESSON_IMAGE_BYTES / MAX_SCREENSHOT_FILE_BYTES) + 1
    const entries = Array.from({ length: count }, (_, index) => ({
      path: `part-${index}.bin`,
      bytes: chunk,
    }))
    await expect(readScreenshotArchive(buildRar4(entries))).rejects.toThrow(/Суммарный размер|200/)
  })
})

describe('readScreenshotFolder', () => {
  it('упорядочивает по paths[] и читает index.txt', async () => {
    const parsed = await readScreenshotFolder(
      [
        { name: '10.png', bytes: minimalPng(10, 10) },
        { name: '2.png', bytes: minimalPng(2, 2) },
        { name: 'skip.txt', bytes: Buffer.from('nope') },
      ],
      ['dir/10.png', 'dir/2.png', 'dir/skip.txt'],
      '2.png\n',
    )
    const ordered = orderByIndexFile(parsed.images, (item) => item.path, parsed.indexText, parsed.rootPrefix)
    expect(ordered.ordered.map((item) => item.path)).toEqual(['dir/2.png', 'dir/10.png'])
    expect(ordered.warnings).toEqual([{ kind: 'unlisted', path: 'dir/10.png' }])
    expect(parsed.skipped).toEqual([{ path: 'dir/skip.txt', reason: 'не PNG/JPEG' }])
  })

  it('отклоняет traversal в paths[]', async () => {
    await expect(readScreenshotFolder(
      [{ name: 'a.png', bytes: minimalPng(2, 2) }],
      ['../a.png'],
      null,
    )).rejects.toThrow(ScreenshotLessonError)
  })
})

describe('HTTP: импорт папки и zip', () => {
  const data = mkdtemp(path.join(tmpdir(), 'ui-shot-archive-'))
  let root = ''
  let lessons = ''
  let base = ''
  let secret = ''
  let origin = ''
  let close: () => Promise<void> = async () => undefined

  beforeAll(async () => {
    root = await data
    lessons = path.join(root, 'lessons')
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
    await rm(root, { recursive: true, force: true })
  })

  function authHeaders(): Record<string, string> {
    return { 'X-Studio-Secret': secret, Origin: origin }
  }

  it('создаёт урок из папки: paths[] задаёт порядок, имена не попадают на диск', async () => {
    const form = new FormData()
    form.append('title', 'Папка скриншотов')
    form.append('files', new Blob([pngPart(minimalPng(10, 8))], { type: 'image/png' }), '10.png')
    form.append('files', new Blob([pngPart(minimalPng(6, 4))], { type: 'image/png' }), '2.png')
    form.append('paths[]', 'album/10.png')
    form.append('paths[]', 'album/2.png')
    form.append('index', new Blob(['2.png\n10.png\n']), 'index.txt')

    const created = await fetch(`${base}api/lessons/from-screenshots`, {
      method: 'POST',
      headers: authHeaders(),
      body: form,
    })
    expect(created.status).toBe(201)
    const body = await created.json() as {
      lesson: { id: string; screens: { screenshot: string; viewport: { width: number } }[] }
      imported: number
      skipped: unknown[]
      warnings: unknown[]
    }
    expect(body.imported).toBe(2)
    expect(body.lesson.screens.map((screen) => screen.viewport.width)).toEqual([6, 10])
    expect(body.lesson.screens.map((screen) => screen.screenshot)).toEqual(['original/s1.png', 'original/s2.png'])
    const stored = await readdir(path.join(lessons, body.lesson.id, 'original'))
    expect(stored.sort()).toEqual(['s1.png', 's2.png'])
    expect(stored.some((name) => name.includes('album') || name === '2.png' || name === '10.png')).toBe(false)
  })

  it('создаёт урок из zip и добавляет экраны из архива', async () => {
    const archive = buildZip([
      { path: '10.png', bytes: minimalPng(10, 10) },
      { path: '2.png', bytes: minimalPng(2, 2) },
      { path: 'notes.txt', bytes: Buffer.from('skip me') },
      { path: 'index.txt', bytes: Buffer.from('# start\n2.png\n') },
    ])
    const form = new FormData()
    form.append('title', 'Zip урок')
    form.append('archive', new Blob([pngPart(archive)], { type: 'application/zip' }), 'shots.zip')
    const created = await fetch(`${base}api/lessons/from-screenshots`, {
      method: 'POST',
      headers: authHeaders(),
      body: form,
    })
    expect(created.status).toBe(201)
    const body = await created.json() as {
      lesson: { id: string; screens: { viewport: { width: number } }[] }
      imported: number
      skipped: { path: string; reason: string }[]
      warnings: { kind: string; path: string }[]
    }
    expect(body.imported).toBe(2)
    expect(body.lesson.screens.map((screen) => screen.viewport.width)).toEqual([2, 10])
    expect(body.skipped).toEqual([{ path: 'notes.txt', reason: 'не PNG/JPEG' }])
    expect(body.warnings).toEqual([{ kind: 'unlisted', path: '10.png' }])

    const add = new FormData()
    add.append('archive', new Blob([pngPart(buildZip([
      { path: 'more/1.png', bytes: minimalPng(3, 3) },
    ]))], { type: 'application/zip' }), 'more.zip')
    const added = await fetch(`${base}api/lessons/${body.lesson.id}/screens`, {
      method: 'POST',
      headers: authHeaders(),
      body: add,
    })
    expect(added.status).toBe(200)
    const after = await added.json() as { lesson: { screens: unknown[] }; imported: number }
    expect(after.imported).toBe(1)
    expect(after.lesson.screens).toHaveLength(3)
  })

  it('создаёт урок из RAR4/RAR5 и отклоняет повреждённый rar по HTTP', async () => {
    for (const [label, archive] of [
      ['rar4', buildRar4([
        { path: '10.png', bytes: minimalPng(10, 10) },
        { path: '2.png', bytes: minimalPng(2, 2) },
        { path: 'notes.txt', bytes: Buffer.from('skip me') },
        { path: 'index.txt', bytes: Buffer.from('# start\n2.png\n') },
      ])],
      ['rar5', buildRar5([
        { path: '10.png', bytes: minimalPng(10, 10) },
        { path: '2.png', bytes: minimalPng(2, 2) },
        { path: 'notes.txt', bytes: Buffer.from('skip me') },
        { path: 'index.txt', bytes: Buffer.from('# start\n2.png\n') },
      ])],
    ] as const) {
      const form = new FormData()
      form.append('title', `RAR урок ${label}`)
      form.append('archive', new Blob([pngPart(archive)], { type: 'application/x-rar-compressed' }), `shots-${label}.rar`)
      const created = await fetch(`${base}api/lessons/from-screenshots`, {
        method: 'POST',
        headers: authHeaders(),
        body: form,
      })
      expect(created.status).toBe(201)
      const body = await created.json() as {
        lesson: { id: string; screens: { viewport: { width: number }; screenshot: string }[] }
        imported: number
        skipped: { path: string; reason: string }[]
        warnings: { kind: string; path: string }[]
      }
      expect(body.imported).toBe(2)
      expect(body.lesson.screens.map((screen) => screen.viewport.width)).toEqual([2, 10])
      expect(body.lesson.screens.map((screen) => screen.screenshot)).toEqual(['original/s1.png', 'original/s2.png'])
      expect(body.skipped).toEqual([{ path: 'notes.txt', reason: 'не PNG/JPEG' }])
      expect(body.warnings).toEqual([{ kind: 'unlisted', path: '10.png' }])
    }

    const add = new FormData()
    add.append('archive', new Blob([pngPart(buildRar5([
      { path: 'more/1.png', bytes: minimalPng(3, 3) },
    ]))], { type: 'application/x-rar-compressed' }), 'more.rar')
    const first = await fetch(`${base}api/lessons/from-screenshots`, {
      method: 'POST',
      headers: authHeaders(),
      body: (() => {
        const form = new FormData()
        form.append('title', 'RAR add')
        form.append('archive', new Blob([pngPart(buildRar4([{ path: '1.png', bytes: minimalPng(2, 2) }]))]), 'one.rar')
        return form
      })(),
    })
    const created = await first.json() as { lesson: { id: string } }
    const added = await fetch(`${base}api/lessons/${created.lesson.id}/screens`, {
      method: 'POST',
      headers: authHeaders(),
      body: add,
    })
    expect(added.status).toBe(200)
    const after = await added.json() as { lesson: { screens: unknown[] }; imported: number }
    expect(after.imported).toBe(1)
    expect(after.lesson.screens).toHaveLength(2)

    const bad = new FormData()
    bad.append('title', 'Битый rar')
    bad.append('archive', new Blob([pngPart(Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00, 0x00]))]), 'broken.rar')
    const rejected = await fetch(`${base}api/lessons/from-screenshots`, {
      method: 'POST',
      headers: authHeaders(),
      body: bad,
    })
    expect(rejected.status).toBe(400)
  })

  it('отклоняет zip с path traversal по HTTP', async () => {
    const form = new FormData()
    form.append('title', 'Плохой zip')
    form.append('archive', new Blob([pngPart(buildZip([
      { path: '../evil.png', bytes: minimalPng(2, 2) },
    ]))], { type: 'application/zip' }), 'evil.zip')
    const created = await fetch(`${base}api/lessons/from-screenshots`, {
      method: 'POST',
      headers: authHeaders(),
      body: form,
    })
    expect(created.status).toBe(400)
  })
})
