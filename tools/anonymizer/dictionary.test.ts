import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { collectLessonFiles, exportLessonPackage, openPackage } from '../package/lessonPackage.ts'
import {
  UNCATEGORIZED_KEY,
  UNCATEGORIZED_TITLE,
  anonymizerDirFromLessons,
  dictionaryKeyForCourse,
  emptyDictionary,
  readDictionary,
  resolveDictionaryFile,
  sanitizeDictionaryKey,
  writeDictionary,
} from './dictionary.ts'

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
  }],
  meta: {
    generatedAt: '2026-12-19',
    generator: 'test',
    stepCount: 1,
    manuallyEditedSteps: 0,
    autoStepRatio: 1,
    fidelity: [],
    warnings: [],
    defaultRenderMode: 'dom',
  },
}

describe('словарь курса', () => {
  it('читает и пишет <dataDir>/anonymizer/<key>.json', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'ui-anon-dict-'))
    try {
      const dictionary = emptyDictionary('course-1', 'Бухгалтерия')
      dictionary.entries.push({
        real: 'Иванов Иван',
        fake: 'Соколов Пётр',
        category: 'person_fio',
        source: 'input',
        updatedAt: '2026-12-19T00:00:00.000Z',
        usedInLessons: ['demo-urok'],
      })
      const saved = await writeDictionary(dataDir, 'course-1', dictionary)
      expect(saved.courseId).toBe('course-1')
      const file = resolveDictionaryFile(dataDir, 'course-1')
      expect(file).toBe(path.join(dataDir, 'anonymizer', 'course-1.json'))
      const loaded = await readDictionary(dataDir, 'course-1')
      expect(loaded.entries).toHaveLength(1)
      expect(loaded.entries[0]?.fake).toBe('Соколов Пётр')
      expect(JSON.parse(await readFile(file, 'utf8')).version).toBe(1)
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })

  it('санитизирует courseId и не даёт выйти из каталога anonymizer', async () => {
    expect(sanitizeDictionaryKey('course-1')).toBe('course-1')
    expect(sanitizeDictionaryKey('Курс 1С')).toMatch(/^[a-f0-9]{64}$/)
    expect(sanitizeDictionaryKey('../secret')).toMatch(/^[a-f0-9]{64}$/)
    expect(dictionaryKeyForCourse(null)).toBe(UNCATEGORIZED_KEY)
    expect(dictionaryKeyForCourse('')).toBe(UNCATEGORIZED_KEY)
    const dataDir = await mkdtemp(path.join(tmpdir(), 'ui-anon-key-'))
    try {
      const hashed = sanitizeDictionaryKey('../secret')
      const file = resolveDictionaryFile(dataDir, '../secret')
      expect(file.startsWith(path.join(dataDir, 'anonymizer'))).toBe(true)
      expect(path.basename(file)).toBe(`${hashed}.json`)
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })

  it('для уроков без курса использует _uncategorized.json («Без курса»)', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'ui-anon-uncat-'))
    try {
      const key = dictionaryKeyForCourse(null)
      expect(key).toBe('_uncategorized')
      const empty = await readDictionary(dataDir, key)
      expect(empty.courseId).toBeNull()
      expect(empty.courseTitle).toBe(UNCATEGORIZED_TITLE)
      await writeDictionary(dataDir, key, emptyDictionary(null))
      expect(resolveDictionaryFile(dataDir, key)).toBe(path.join(dataDir, 'anonymizer', '_uncategorized.json'))
      const loaded = await readDictionary(dataDir, '_uncategorized')
      expect(loaded.courseTitle).toBe('Без курса')
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })

  it('ставит права 0o600 на файл словаря', async () => {
    if (process.platform === 'win32') return
    const dataDir = await mkdtemp(path.join(tmpdir(), 'ui-anon-mode-'))
    try {
      await writeDictionary(dataDir, 'course-1', emptyDictionary('course-1', 'Курс'))
      const file = resolveDictionaryFile(dataDir, 'course-1')
      const mode = (await stat(file)).mode & 0o777
      expect(mode).toBe(0o600)
      const dirMode = (await stat(path.join(dataDir, 'anonymizer'))).mode & 0o777
      expect(dirMode).toBe(0o700)
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })

  it('collectLessonFiles() не захватывает словарь ни для .lesson.zip, ни рядом с trainer.html', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ui-anon-pack-'))
    const lessonsDir = path.join(root, 'lessons')
    const lessonDir = path.join(lessonsDir, 'demo-urok')
    try {
      await mkdir(path.join(lessonDir, 'screens'), { recursive: true })
      await mkdir(path.join(lessonDir, 'original'), { recursive: true })
      await writeFile(path.join(lessonDir, 'lesson.json'), JSON.stringify(lesson))
      await writeFile(path.join(lessonDir, 'screens/s1.html'), '<p>экран</p>')
      await writeFile(path.join(lessonDir, 'original/s1.png'), Buffer.from([137, 80, 78, 71]))
      await writeFile(path.join(lessonsDir, 'trainer.html'), '<html>trainer</html>')
      const dictDir = anonymizerDirFromLessons(lessonsDir)
      await writeDictionary(root, UNCATEGORIZED_KEY, {
        ...emptyDictionary(null),
        entries: [{
          real: 'СекретноеФИО',
          fake: 'ВымышленноеФИО',
          category: 'person_fio',
          source: 'manual',
          updatedAt: '2026-12-19T00:00:00.000Z',
          usedInLessons: [],
        }],
      })
      await writeFile(path.join(lessonDir, '_uncategorized.json'), await readFile(path.join(dictDir, '_uncategorized.json')))
      const files = await collectLessonFiles(lessonDir)
      expect([...files.keys()].some((name) => name.includes('anonymizer') || name.includes('uncategorized') || name.endsWith('.json') && name !== 'lesson.json')).toBe(false)
      expect(files.has('lesson.json')).toBe(true)
      expect(files.has('screens/s1.html')).toBe(true)
      const packed = await exportLessonPackage(lessonDir)
      const opened = openPackage(packed)
      const packedText = [...opened.files.values()].map((bytes) => new TextDecoder().decode(bytes)).join('\n')
      expect(packedText).not.toContain('СекретноеФИО')
      expect(opened.files.has('_uncategorized.json')).toBe(false)
      const trainer = await readFile(path.join(lessonsDir, 'trainer.html'), 'utf8')
      expect(trainer).not.toContain('СекретноеФИО')
      expect(dictDir.startsWith(path.resolve(lessonsDir))).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
