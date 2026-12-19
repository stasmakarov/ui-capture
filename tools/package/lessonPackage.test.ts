import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { assertPackagePath, buildPackageBytes, exportLessonPackage, importLessonPackage, openPackage } from './lessonPackage.ts'
import { MAX_TOTAL_BYTES, zipStore } from './zipStore.ts'

const lesson = {
  schemaVersion: 1,
  id: 'demo-urok',
  title: 'Демо урок',
  description: 'Пакет',
  sourceSite: 'https://example.test',
  viewport: { width: 1280, height: 800 },
  screens: [{
    id: 's1',
    title: 'Экран',
    url: 'https://example.test',
    html: 'screens/s1.html',
    screenshot: 'original/s1.png',
    hotspots: [],
    viewport: { width: 1280, height: 800 },
  }],
  steps: [{
    id: 'step-1',
    index: 0,
    screenId: 's1',
    action: 'click',
    hotspotId: 'h1',
    expectedValue: '',
    confirm: null,
    nextScreenId: null,
    instruction: 'Нажмите',
    hint: '',
    errorText: '',
    audio: 'audio/step-1.wav',
  }],
  meta: {
    generatedAt: '2026-11-04',
    generator: 'test',
    stepCount: 1,
    manuallyEditedSteps: 0,
    autoStepRatio: 1,
    fidelity: [],
    warnings: [],
    defaultRenderMode: 'dom',
  },
}

const screenshotLesson = {
  ...lesson,
  id: 'screenshot-only',
  title: 'Только скриншоты',
  sourceSite: '',
  screens: [{
    id: 's1',
    title: 'Экран',
    url: '',
    html: '',
    screenshot: 'original/s1.png',
    hotspots: [],
    viewport: { width: 1280, height: 800 },
  }],
  steps: [{
    id: 'step-1',
    index: 0,
    screenId: 's1',
    action: 'click',
    hotspotId: 'h1',
    expectedValue: '',
    confirm: null,
    nextScreenId: null,
    instruction: 'Нажмите',
    hint: '',
    errorText: '',
  }],
  meta: {
    ...lesson.meta,
    generator: 'studio-screenshots',
    autoStepRatio: 0,
    defaultRenderMode: 'screenshot',
    sourceKind: 'screenshots',
  },
}

describe('пакет .lesson.zip', () => {
  it('собирает урок без screens/*.html', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ui-pack-shot-'))
    const source = path.join(root, 'screenshot-only')
    await mkdir(path.join(source, 'original'), { recursive: true })
    await writeFile(path.join(source, 'lesson.json'), JSON.stringify(screenshotLesson))
    await writeFile(path.join(source, 'original/s1.png'), Buffer.from([137, 80, 78, 71]))
    try {
      const packed = await exportLessonPackage(source)
      const opened = openPackage(packed)
      expect(opened.manifest.files.map((item) => item.path).sort()).toEqual([
        'lesson.json',
        'original/s1.png',
      ])
      const imported = await importLessonPackage(packed, path.join(root, 'in'))
      expect(imported.meta.sourceKind).toBe('screenshots')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('пишет манифест с хэшами и читает урок обратно', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ui-pack-'))
    const source = path.join(root, 'demo-urok')
    await mkdir(path.join(source, 'screens'), { recursive: true })
    await mkdir(path.join(source, 'original'), { recursive: true })
    await mkdir(path.join(source, 'audio'), { recursive: true })
    await mkdir(path.join(source, 'compare'), { recursive: true })
    await writeFile(path.join(source, 'lesson.json'), JSON.stringify(lesson))
    await writeFile(path.join(source, 'screens/s1.html'), '<p>экран</p>')
    await writeFile(path.join(source, 'original/s1.png'), Buffer.from([137, 80, 78, 71]))
    await writeFile(path.join(source, 'audio/step-1.wav'), Buffer.from('RIFF'))
    await writeFile(path.join(source, 'compare/skip.txt'), 'не паковать')
    try {
      const packed = await exportLessonPackage(source)
      const opened = openPackage(packed)
      expect(opened.manifest.format).toBe('ui-capture-lesson')
      expect(opened.manifest.files.map((item) => item.path).sort()).toEqual([
        'audio/step-1.wav',
        'lesson.json',
        'original/s1.png',
        'screens/s1.html',
      ])
      expect(opened.manifest.files.every((item) => item.sha256.length === 64)).toBe(true)
      expect(opened.files.has('compare/skip.txt')).toBe(false)
      const restored = path.join(root, 'in')
      const imported = await importLessonPackage(packed, restored)
      expect(imported.title).toBe('Демо урок')
      expect(await readFile(path.join(restored, 'demo-urok/screens/s1.html'), 'utf8')).toBe('<p>экран</p>')
      const broken = new Uint8Array(packed)
      broken[broken.length - 5] ^= 0xff
      expect(() => openPackage(broken)).toThrow()
      const files = new Map<string, Uint8Array>([['lesson.json', new TextEncoder().encode(JSON.stringify(lesson))]])
      expect(() => buildPackageBytes(files)).toThrow(/screens\/s1.html/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

const encoder = new TextEncoder()

function patchCentralSize(archive: Uint8Array, target: string, size: number): Uint8Array {
  const copy = new Uint8Array(archive)
  const view = new DataView(copy.buffer)
  let end = -1
  for (let index = copy.length - 22; index >= 0; index -= 1) {
    if (view.getUint32(index, true) === 0x06054b50) {
      end = index
      break
    }
  }
  if (end < 0) throw new Error('Нет конца каталога zip')
  const count = view.getUint16(end + 10, true)
  let cursor = view.getUint32(end + 16, true)
  const decoder = new TextDecoder()
  for (let index = 0; index < count; index += 1) {
    const nameLength = view.getUint16(cursor + 28, true)
    const name = decoder.decode(copy.subarray(cursor + 46, cursor + 46 + nameLength))
    const extra = view.getUint16(cursor + 30, true)
    const comment = view.getUint16(cursor + 32, true)
    if (name === target) {
      view.setUint32(cursor + 20, size, true)
      view.setUint32(cursor + 24, size, true)
      return copy
    }
    cursor += 46 + nameLength + extra + comment
  }
  throw new Error(`Нет записи ${target} в каталоге zip`)
}

describe('строгая проверка путей пакета', () => {
  it('разрешает только lesson.json, trainer.html и каталоги screens/, original/, assets/, audio/', () => {
    for (const good of ['lesson.json', 'trainer.html', 'screens/s1.html', 'original/s1.png', 'assets/a/b/c.css', 'audio/step-1.wav']) {
      expect(() => assertPackagePath(good), good).not.toThrow()
    }
    for (const bad of ['', '/lesson.json', 'screens\\s1.html', 'screens/./s1.html', 'screens/../lesson.json', 'screens//s1.html', 'screens/', 'manifest.json', 'readme.txt', 'compare/skip.txt']) {
      expect(() => assertPackagePath(bad), bad).toThrow()
    }
    expect(() => assertPackagePath('compare/skip.txt')).toThrow('Файл вне разрешённых каталогов')
    expect(() => assertPackagePath('screens\\s1.html')).toThrow('Недопустимый путь в пакете')
  })

  it('отклоняет недопустимые пути в архиве до чтения манифеста', () => {
    for (const bad of ['/etc/passwd', 'screens\\s1.html', 'screens/./s1.html', 'screens/../lesson.json', 'screens//s1.html', 'compare/skip.txt']) {
      const archive = zipStore([{ path: bad, bytes: encoder.encode('x') }])
      expect(() => openPackage(archive), bad).toThrow()
    }
  })

  it('отклоняет повтор файла в архиве', () => {
    const bytes = encoder.encode('{}')
    const archive = zipStore([{ path: 'lesson.json', bytes }, { path: 'lesson.json', bytes }])
    expect(() => openPackage(archive)).toThrow('Повтор файла в архиве: lesson.json')
  })

  it('отклоняет архив больше 300 МБ после распаковки', () => {
    const archive = zipStore([{ path: 'lesson.json', bytes: encoder.encode('{}') }])
    const huge = patchCentralSize(archive, 'lesson.json', MAX_TOTAL_BYTES + 1)
    expect(() => openPackage(huge)).toThrow('Пакет больше 300 МБ после распаковки')
  })

  it('открывает пакет с trainer.html в корне', () => {
    const files = new Map<string, Uint8Array>([
      ['lesson.json', encoder.encode(JSON.stringify(lesson))],
      ['screens/s1.html', encoder.encode('<p>экран</p>')],
      ['original/s1.png', new Uint8Array([137, 80, 78, 71])],
      ['audio/step-1.wav', encoder.encode('RIFF')],
      ['trainer.html', encoder.encode('<!doctype html>')],
    ])
    const opened = openPackage(buildPackageBytes(files))
    expect(opened.files.has('trainer.html')).toBe(true)
    expect(opened.manifest.files.some((item) => item.path === 'trainer.html')).toBe(true)
  })
})
