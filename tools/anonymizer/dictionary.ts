import { createHash } from 'node:crypto'
import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { isInsideRoot } from '../studio/safePath.ts'
import { normalizeText } from './text.ts'
import {
  DATA_CATEGORIES,
  DICTIONARY_SOURCES,
  type CourseDictionary,
  type DataCategory,
  type DictionaryEntry,
  type DictionarySource,
} from './types.ts'

export const UNCATEGORIZED_KEY = '_uncategorized'
export const UNCATEGORIZED_TITLE = 'Без курса'

const SAFE_KEY = /^[a-zA-Z0-9_-]+$/
const tails = new Map<string, Promise<unknown>>()

export function dataDirFromLessons(lessonsDir: string): string {
  return path.dirname(path.resolve(lessonsDir))
}

/** Каталог словарей рядом с `.studio-platform.json`, строго вне `lessonsDir`. */
export function anonymizerDir(dataDir: string): string {
  return path.join(path.resolve(dataDir), 'anonymizer')
}

export function anonymizerDirFromLessons(lessonsDir: string): string {
  return anonymizerDir(dataDirFromLessons(lessonsDir))
}

/**
 * Ключ файла словаря: безопасный courseId как есть, иначе SHA-256.
 * `null` / пустая строка → `_uncategorized` («Без курса»).
 */
export function dictionaryKeyForCourse(courseId: string | null | undefined): string {
  if (courseId == null || courseId.trim() === '') return UNCATEGORIZED_KEY
  return sanitizeDictionaryKey(courseId)
}

export function sanitizeDictionaryKey(key: string): string {
  const trimmed = key.trim()
  if (!trimmed) return UNCATEGORIZED_KEY
  if (SAFE_KEY.test(trimmed) && trimmed !== '.' && trimmed !== '..') return trimmed
  return createHash('sha256').update(trimmed).digest('hex')
}

export function resolveDictionaryFile(dataDir: string, key: string): string {
  const safe = sanitizeDictionaryKey(key)
  const dir = anonymizerDir(dataDir)
  const file = path.resolve(dir, `${safe}.json`)
  if (!isInsideRoot(dir, file) || path.dirname(file) !== path.resolve(dir)) {
    throw new Error('Некорректный ключ словаря')
  }
  return file
}

export function emptyDictionary(courseId: string | null, courseTitle: string | null = null): CourseDictionary {
  return {
    version: 1,
    courseId,
    courseTitle: courseId == null ? (courseTitle ?? UNCATEGORIZED_TITLE) : courseTitle,
    updatedAt: new Date().toISOString(),
    entries: [],
  }
}

export function withDictionaryLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = tails.get(key) ?? Promise.resolve()
  const run = previous.then(fn, fn)
  tails.set(key, run.then(() => undefined, () => undefined))
  return run
}

export async function readDictionary(dataDir: string, key: string): Promise<CourseDictionary> {
  const file = resolveDictionaryFile(dataDir, key)
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8')) as unknown
    return parseCourseDictionary(parsed)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      const courseId = key === UNCATEGORIZED_KEY || sanitizeDictionaryKey(key) === UNCATEGORIZED_KEY ? null : key
      return emptyDictionary(courseId === UNCATEGORIZED_KEY ? null : courseId, courseId == null ? UNCATEGORIZED_TITLE : null)
    }
    throw error
  }
}

export async function writeDictionary(dataDir: string, key: string, dictionary: CourseDictionary): Promise<CourseDictionary> {
  const safe = sanitizeDictionaryKey(key)
  return withDictionaryLock(safe, async () => {
    const dir = anonymizerDir(dataDir)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    if (process.platform !== 'win32') await chmod(dir, 0o700).catch(() => undefined)
    const file = resolveDictionaryFile(dataDir, safe)
    const next: CourseDictionary = {
      ...parseCourseDictionary(dictionary),
      updatedAt: new Date().toISOString(),
    }
    const body = `${JSON.stringify(next, null, 2)}\n`
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
    if (process.platform === 'win32') {
      await writeFile(tmp, body)
    } else {
      await writeFile(tmp, body, { mode: 0o600 })
      await chmod(tmp, 0o600).catch(() => undefined)
    }
    try {
      await rename(tmp, file)
    } catch {
      await writeFile(file, body)
      await rm(tmp, { force: true }).catch(() => undefined)
    }
    if (process.platform !== 'win32') await chmod(file, 0o600).catch(() => undefined)
    return next
  })
}

export async function dictionaryFileMode(dataDir: string, key: string): Promise<number | null> {
  try {
    const info = await stat(resolveDictionaryFile(dataDir, key))
    return info.mode & 0o777
  } catch {
    return null
  }
}

export function parseCourseDictionary(value: unknown): CourseDictionary {
  if (!isRecord(value)) throw new Error('Словарь курса должен быть объектом')
  if (value.version !== 1) throw new Error('Неподдерживаемая версия словаря')
  if (value.courseId !== null && typeof value.courseId !== 'string') throw new Error('courseId словаря задан неверно')
  if (value.courseTitle !== null && typeof value.courseTitle !== 'string') throw new Error('courseTitle словаря задан неверно')
  if (typeof value.updatedAt !== 'string') throw new Error('updatedAt словаря задан неверно')
  if (!Array.isArray(value.entries)) throw new Error('entries словаря должны быть массивом')
  return {
    version: 1,
    courseId: value.courseId,
    courseTitle: value.courseTitle,
    updatedAt: value.updatedAt,
    entries: value.entries.map((entry, index) => parseDictionaryEntry(entry, index)),
  }
}

function parseDictionaryEntry(value: unknown, index: number): DictionaryEntry {
  if (!isRecord(value)) throw new Error(`Запись словаря ${index + 1} задана неверно`)
  if (typeof value.real !== 'string' || !value.real) throw new Error(`real записи ${index + 1} задан неверно`)
  if (typeof value.fake !== 'string' || !value.fake) throw new Error(`fake записи ${index + 1} задан неверно`)
  if (typeof value.category !== 'string' || !DATA_CATEGORIES.includes(value.category as DataCategory)) {
    throw new Error(`category записи ${index + 1} задана неверно`)
  }
  if (typeof value.source !== 'string' || !DICTIONARY_SOURCES.includes(value.source as DictionarySource)) {
    throw new Error(`source записи ${index + 1} задан неверно`)
  }
  if (typeof value.updatedAt !== 'string') throw new Error(`updatedAt записи ${index + 1} задан неверно`)
  if (!Array.isArray(value.usedInLessons) || value.usedInLessons.some((item) => typeof item !== 'string')) {
    throw new Error(`usedInLessons записи ${index + 1} задан неверно`)
  }
  return {
    real: value.real,
    fake: value.fake,
    category: value.category as DataCategory,
    source: value.source as DictionarySource,
    updatedAt: value.updatedAt,
    usedInLessons: value.usedInLessons as string[],
  }
}

export function findDictionaryEntry(dictionary: CourseDictionary, real: string): DictionaryEntry | undefined {
  const needle = normalizeText(real)
  return dictionary.entries.find((entry) => normalizeText(entry.real) === needle)
}

export function upsertDictionaryEntries(
  dictionary: CourseDictionary,
  updates: Array<Pick<DictionaryEntry, 'real' | 'fake' | 'category' | 'source'> & { lessonId?: string }>,
): CourseDictionary {
  const now = new Date().toISOString()
  const entries = [...dictionary.entries]
  for (const update of updates) {
    const real = normalizeText(update.real)
    const fake = update.fake
    if (!real || !fake) continue
    const index = entries.findIndex((entry) => normalizeText(entry.real) === real)
    if (index >= 0) {
      const current = entries[index]!
      const used = new Set(current.usedInLessons)
      if (update.lessonId) used.add(update.lessonId)
      entries[index] = {
        ...current,
        fake,
        category: update.category,
        source: update.source,
        updatedAt: now,
        usedInLessons: [...used],
      }
    } else {
      entries.push({
        real,
        fake,
        category: update.category,
        source: update.source,
        updatedAt: now,
        usedInLessons: update.lessonId ? [update.lessonId] : [],
      })
    }
  }
  return { ...dictionary, entries, updatedAt: now }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
