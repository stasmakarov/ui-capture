import { existsSync } from 'node:fs'
import { cp, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  anonymizationStatusOf,
  lessonHasAudio,
  parseLesson,
  type Lesson,
} from '../../shared/lesson.ts'
import {
  DATA_CATEGORIES,
  DICTIONARY_SOURCES,
  applyReplacementsToLesson,
  countOccurrences,
  dataDirFromLessons,
  dictionaryKeyForCourse,
  emptyDictionary,
  parseCourseDictionary,
  previewLessonReplacement,
  readDictionary,
  resolveDictionaryFile,
  sanitizeDictionaryKey,
  scanLesson,
  suggestReplacements,
  upsertDictionaryEntries,
  writeDictionary,
  type CourseDictionary,
  type DataCategory,
  type DictionaryEntry,
  type DictionarySource,
  type ReplaceRule,
  type ScreenHtmlMap,
  type SuggestItem,
} from '../anonymizer/index.ts'
import { writeCatalog } from '../builder/build.ts'
import { lessonFile, withLessonLock, writeLessonAtomic } from './lessonLock.ts'
import { readPlatformLink } from './platform.ts'
import { resolveCaptureDir } from './recovery.ts'
import { hasDotSegment, isInsideRoot } from './safePath.ts'
import {
  canRerenderScreenshots,
  rerenderAnonymizedScreenshots,
} from './anonymizerRerender.ts'

export class AnonymizerHttpError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'AnonymizerHttpError'
    this.status = status
  }
}

export type ApplyRule = ReplaceRule & {
  category?: DataCategory
  source?: DictionarySource
}

type LoadedLesson = {
  lesson: Lesson
  lessonDir: string
  screens: ScreenHtmlMap
}

type ActiveDictionary = {
  key: string
  courseId: string | null
  courseTitle: string | null
  dictionary: CourseDictionary
}

const LESSON_ID = /^[a-z0-9-]{2,48}$/

export function parseJsonBody(raw: string): unknown {
  if (!raw.trim()) return {}
  try {
    return JSON.parse(raw) as unknown
  } catch {
    throw new AnonymizerHttpError(400, 'Тело запроса должно быть JSON')
  }
}

export async function scanAnonymizeLesson(input: {
  lessonsDir: string
  capturesDir: string
  lessonId: string
}): Promise<{
  status: ReturnType<typeof anonymizationStatusOf>
  dictionaryKey: string
  courseTitle: string | null
  hasAudio: boolean
  hasRawCapture: boolean
  candidates: ReturnType<typeof scanLesson>['candidates']
  selectGroups: ReturnType<typeof scanLesson>['selectGroups']
  dictionaryHits: ReturnType<typeof scanLesson>['dictionaryHits']
  formatHints: ReturnType<typeof scanLesson>['formatHints']
}> {
  const loaded = await loadLessonBundle(input.lessonsDir, input.lessonId)
  const active = await loadActiveDictionary(input.lessonsDir)
  const scanned = scanLesson(loaded.lesson, loaded.screens, active.dictionary)
  return {
    status: anonymizationStatusOf(loaded.lesson),
    dictionaryKey: active.key,
    courseTitle: active.courseTitle,
    hasAudio: lessonHasAudio(loaded.lesson),
    hasRawCapture: await hasRawCapture(input.capturesDir, input.lessonId),
    ...scanned,
  }
}

export async function findAnonymizeOccurrences(input: {
  lessonsDir: string
  lessonId: string
  body: unknown
}): Promise<ReturnType<typeof countOccurrences>> {
  const text = readRequiredString(asRecord(input.body), 'text')
  const loaded = await loadLessonBundle(input.lessonsDir, input.lessonId)
  return countOccurrences(loaded.lesson, loaded.screens, text)
}

export async function suggestAnonymizeValues(input: {
  lessonsDir: string
  lessonId: string
  body: unknown
}): Promise<{ suggestions: ReturnType<typeof suggestReplacements> }> {
  await loadLessonBundle(input.lessonsDir, input.lessonId)
  const record = asRecord(input.body)
  const items = parseSuggestItems(record.items)
  const requestedFakes = parseStringList(record.existingFakes)
  const active = await loadActiveDictionary(input.lessonsDir)
  const existingFakes = [
    ...active.dictionary.entries.map((entry) => entry.fake),
    ...requestedFakes,
  ]
  return { suggestions: suggestReplacements({ items, existingFakes }) }
}

export async function previewAnonymizeLesson(input: {
  lessonsDir: string
  lessonId: string
  body: unknown
}): Promise<{
  screens: Array<{ screenId: string; title: string; replacementsCount: number; previewHtml: string }>
}> {
  const rules = parseApplyRules(asRecord(input.body).rules)
  const loaded = await loadLessonBundle(input.lessonsDir, input.lessonId)
  const preview = previewLessonReplacement(loaded.lesson, loaded.screens, rules)
  return {
    screens: preview.lesson.screens.map((screen) => {
      const before = loaded.screens[screen.id] ?? ''
      const after = preview.screens[screen.id] ?? before
      return {
        screenId: screen.id,
        title: screen.title,
        replacementsCount: countScreenReplacements(before, rules),
        previewHtml: after,
      }
    }),
  }
}

export async function applyAnonymizeLesson(input: {
  lessonsDir: string
  capturesDir: string
  lessonId: string
  body: unknown
}): Promise<{
  lesson: Lesson
  appliedCount: number
  screensUpdated: number
  screenshotsRerendered: boolean
  rawCaptureDeleted: boolean
  warnings: string[]
}> {
  const record = asRecord(input.body)
  const rules = parseApplyRules(record.rules)
  const deleteRawCapture = record.deleteRawCapture === true
  const rerenderScreenshots = record.rerenderScreenshots !== false
  const saveToDictionary = record.saveToDictionary !== false
  const warnings: string[] = []

  return withLessonLock(input.lessonId, async () => {
    const loaded = await loadLessonBundle(input.lessonsDir, input.lessonId)
    const active = await loadActiveDictionary(input.lessonsDir)
    const applied = applyReplacementsToLesson(loaded.lesson, loaded.screens, rules)
    const shouldRerender = rerenderScreenshots && canRerenderScreenshots(applied.lesson)
    if (rerenderScreenshots && !canRerenderScreenshots(applied.lesson)) {
      warnings.push('Урок без HTML экранов: исходные скриншоты не перерисовывались.')
    }
    if (!rerenderScreenshots && canRerenderScreenshots(applied.lesson)) {
      warnings.push('Перерисовка original/sN.png отключена: на исходных скриншотах могут остаться реальные данные.')
    }

    const workRoot = path.join(dataDirFromLessons(input.lessonsDir), '.anonymizer-work')
    await mkdir(workRoot, { recursive: true, mode: 0o700 })
    const workDir = await mkdtemp(path.join(workRoot, `${input.lessonId}-`))
    try {
      await cp(loaded.lessonDir, workDir, { recursive: true })
      await writeAppliedArtifacts(workDir, applied.lesson, applied.screens)

      let screenshotsRerendered = false
      if (shouldRerender) {
        try {
          await rerenderAnonymizedScreenshots({
            lessonDir: loaded.lessonDir,
            workDir,
            lesson: applied.lesson,
          })
          assertRerenderedScreenshots(workDir, applied.lesson)
          screenshotsRerendered = true
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error)
          throw new AnonymizerHttpError(503, detail.startsWith('Не удалось перерисовать')
            ? detail
            : `Не удалось перерисовать скриншоты: ${detail}`)
        }
      }

      const nextLesson = parseLesson({
        ...applied.lesson,
        anonymization: {
          status: 'done',
          updatedAt: new Date().toISOString(),
          dictionaryKey: active.key,
          replacementsCount: applied.appliedCount,
          screenshotsRerendered,
        },
      })
      await writeLessonAtomic(path.join(workDir, 'lesson.json'), nextLesson)

      const commitFiles = collectCommitFiles(loaded.lessonDir, applied.lesson, screenshotsRerendered)
      await commitStagedFiles(loaded.lessonDir, workDir, commitFiles)
      await writeCatalog(input.lessonsDir)

      await rm(path.join(loaded.lessonDir, 'replay'), { recursive: true, force: true })
      await rm(path.join(loaded.lessonDir, 'compare'), { recursive: true, force: true })

      if (saveToDictionary) {
        try {
          await saveAppliedRulesToDictionary(input.lessonsDir, active, input.lessonId, rules)
        } catch (error) {
          warnings.push(`Словарь курса не обновлён: ${error instanceof Error ? error.message : String(error)}`)
        }
      }

      let rawCaptureDeleted = false
      if (deleteRawCapture) {
        rawCaptureDeleted = await deleteRawCaptureDir(input.capturesDir, input.lessonId)
      }

      return {
        lesson: nextLesson,
        appliedCount: applied.appliedCount,
        screensUpdated: applied.screensUpdated,
        screenshotsRerendered,
        rawCaptureDeleted,
        warnings,
      }
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
    }
  })
}

export async function markLessonClean(input: {
  lessonsDir: string
  lessonId: string
}): Promise<{ lesson: Lesson }> {
  return withLessonLock(input.lessonId, async () => {
    const loaded = await loadLessonBundle(input.lessonsDir, input.lessonId)
    const lesson = parseLesson({
      ...loaded.lesson,
      anonymization: {
        status: 'not_needed',
        updatedAt: new Date().toISOString(),
      },
    })
    await writeLessonAtomic(lessonFile(input.lessonsDir, input.lessonId), lesson)
    await writeCatalog(input.lessonsDir)
    return { lesson }
  })
}

export async function getAnonymizerDictionary(input: {
  lessonsDir: string
  key?: string | null
}): Promise<CourseDictionary> {
  const dataDir = dataDirFromLessons(input.lessonsDir)
  const key = input.key?.trim()
    ? sanitizeDictionaryKey(input.key)
    : (await loadActiveDictionary(input.lessonsDir)).key
  assertDictionaryKeySafe(dataDir, key)
  return readDictionary(dataDir, key)
}

export async function putAnonymizerDictionary(input: {
  lessonsDir: string
  body: unknown
}): Promise<CourseDictionary> {
  const record = asRecord(input.body)
  const rawKey = typeof record.key === 'string' ? record.key : ''
  const dataDir = dataDirFromLessons(input.lessonsDir)
  const active = await loadActiveDictionary(input.lessonsDir)
  const key = rawKey.trim() ? sanitizeDictionaryKey(rawKey) : active.key
  assertDictionaryKeySafe(dataDir, key)
  const current = await readDictionary(dataDir, key)
  const entries = parseDictionaryEntries(record.entries)
  const next = parseCourseDictionary({
    version: 1,
    courseId: current.courseId,
    courseTitle: current.courseTitle,
    updatedAt: new Date().toISOString(),
    entries,
  })
  return writeDictionary(dataDir, key, next)
}

async function loadLessonBundle(lessonsDir: string, lessonId: string): Promise<LoadedLesson> {
  const lessonDir = resolveLessonDir(lessonsDir, lessonId)
  const file = lessonFile(lessonsDir, lessonId)
  let raw: string
  try {
    raw = await readFile(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new AnonymizerHttpError(404, 'Урок не найден')
    }
    throw error
  }
  let lesson: Lesson
  try {
    lesson = parseLesson(JSON.parse(raw))
  } catch (error) {
    throw new AnonymizerHttpError(400, error instanceof Error ? error.message : 'Некорректный lesson.json')
  }
  const screens: ScreenHtmlMap = {}
  for (const screen of lesson.screens) {
    const htmlFile = screenHtmlFile(lessonDir, screen.html)
    if (!htmlFile) continue
    try {
      screens[screen.id] = await readFile(htmlFile, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  return { lesson, lessonDir, screens }
}

async function loadActiveDictionary(lessonsDir: string): Promise<ActiveDictionary> {
  const link = await readPlatformLink(lessonsDir)
  const courseId = link?.courseId ?? null
  const courseTitle = courseId == null ? 'Без курса' : (link?.courseTitle ?? null)
  const key = dictionaryKeyForCourse(courseId)
  const dataDir = dataDirFromLessons(lessonsDir)
  const dictionary = await readDictionary(dataDir, key)
  if (dictionary.courseId == null && courseId == null && !dictionary.courseTitle) {
    return { key, courseId, courseTitle, dictionary: emptyDictionary(null, courseTitle) }
  }
  return {
    key,
    courseId,
    courseTitle: dictionary.courseTitle ?? courseTitle,
    dictionary,
  }
}

function resolveLessonDir(lessonsDir: string, lessonId: string): string {
  if (!LESSON_ID.test(lessonId)) throw new AnonymizerHttpError(400, 'Некорректный идентификатор урока')
  const dir = path.resolve(lessonsDir, lessonId)
  if (!isInsideRoot(lessonsDir, dir) || hasDotSegment(lessonsDir, dir)) {
    throw new AnonymizerHttpError(400, 'Некорректный идентификатор урока')
  }
  return dir
}

function screenHtmlFile(lessonDir: string, relative: string): string | null {
  if (!relative.trim()) return null
  if (path.isAbsolute(relative)) throw new AnonymizerHttpError(400, 'Некорректный путь к HTML экрана')
  const file = path.resolve(lessonDir, relative)
  if (!isInsideRoot(lessonDir, file) || hasDotSegment(lessonDir, file)) {
    throw new AnonymizerHttpError(400, 'Некорректный путь к HTML экрана')
  }
  return file
}

function screenShotRelative(screen: Lesson['screens'][number]): string {
  return screen.screenshot.trim() || `original/${screen.id}.png`
}

function assertRerenderedScreenshots(workDir: string, lesson: Lesson): void {
  for (const screen of lesson.screens) {
    if (!screen.html.trim()) continue
    const relative = screenShotRelative(screen)
    const file = resolveInside(workDir, relative, 'Некорректный путь к скриншоту экрана')
    if (!existsSync(file)) {
      throw new Error(`После перерисовки нет файла ${relative}`)
    }
  }
}

async function hasRawCapture(capturesDir: string, lessonId: string): Promise<boolean> {
  try {
    const dir = resolveCaptureDir(capturesDir, lessonId)
    const info = await lstat(dir).catch(() => null)
    return !!info && info.isDirectory() && !info.isSymbolicLink()
  } catch {
    return false
  }
}

async function deleteRawCaptureDir(capturesDir: string, lessonId: string): Promise<boolean> {
  const dir = resolveCaptureDir(capturesDir, lessonId)
  const info = await lstat(dir).catch(() => null)
  if (!info) return false
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new AnonymizerHttpError(400, 'Некорректный каталог сырой записи')
  }
  const realRoot = path.resolve(capturesDir)
  if (!isInsideRoot(realRoot, dir) || hasDotSegment(realRoot, dir)) {
    throw new AnonymizerHttpError(400, 'Некорректный идентификатор записи')
  }
  await rm(dir, { recursive: true, force: true })
  return true
}

async function writeAppliedArtifacts(workDir: string, lesson: Lesson, screens: ScreenHtmlMap): Promise<void> {
  for (const screen of lesson.screens) {
    const html = screens[screen.id]
    const htmlFile = screenHtmlFile(workDir, screen.html)
    if (!htmlFile || html === undefined) continue
    await mkdir(path.dirname(htmlFile), { recursive: true })
    await writeFile(htmlFile, html)
  }
  await writeLessonAtomic(path.join(workDir, 'lesson.json'), lesson)
}

function collectCommitFiles(lessonDir: string, lesson: Lesson, screenshotsRerendered: boolean): string[] {
  const files = ['lesson.json']
  for (const screen of lesson.screens) {
    if (screen.html.trim()) {
      screenHtmlFile(lessonDir, screen.html)
      files.push(screen.html)
    }
    if (screenshotsRerendered) {
      const relative = screenShotRelative(screen)
      resolveInside(lessonDir, relative, 'Некорректный путь к скриншоту экрана')
      files.push(relative)
    }
  }
  return files
}

async function commitStagedFiles(lessonDir: string, workDir: string, relatives: string[]): Promise<void> {
  const unique = [...new Set(relatives)]
  const swaps: Array<{ dest: string; backup: string | null }> = []
  try {
    for (const relative of unique) {
      const src = resolveInside(workDir, relative, 'Некорректный путь артефакта урока')
      const dest = resolveInside(lessonDir, relative, 'Некорректный путь артефакта урока')
      if (!existsSync(src)) continue
      await mkdir(path.dirname(dest), { recursive: true })
      const backup = existsSync(dest) ? `${dest}.${process.pid}.anon.bak` : null
      if (backup) await rename(dest, backup)
      try {
        await rename(src, dest)
      } catch {
        await writeFile(dest, await readFile(src))
      }
      swaps.push({ dest, backup })
    }
  } catch (error) {
    for (const swap of [...swaps].reverse()) {
      await rm(swap.dest, { force: true }).catch(() => undefined)
      if (swap.backup) await rename(swap.backup, swap.dest).catch(() => undefined)
    }
    throw error
  }
  for (const swap of swaps) {
    if (swap.backup) await rm(swap.backup, { force: true }).catch(() => undefined)
  }
}

function resolveInside(root: string, relative: string, message: string): string {
  if (!relative || path.isAbsolute(relative)) throw new AnonymizerHttpError(400, message)
  const file = path.resolve(root, relative)
  if (!isInsideRoot(root, file) || hasDotSegment(root, file)) {
    throw new AnonymizerHttpError(400, message)
  }
  return file
}

async function saveAppliedRulesToDictionary(
  lessonsDir: string,
  active: ActiveDictionary,
  lessonId: string,
  rules: ApplyRule[],
): Promise<void> {
  const updates = rules
    .filter((rule) => rule.action !== 'keep' && rule.real && rule.fake && rule.real !== rule.fake)
    .map((rule) => ({
      real: rule.real,
      fake: rule.fake,
      category: rule.category ?? 'other',
      source: rule.source ?? 'manual',
      lessonId,
    }))
  if (updates.length === 0) return
  const dataDir = dataDirFromLessons(lessonsDir)
  const current = await readDictionary(dataDir, active.key)
  const next = upsertDictionaryEntries({
    ...current,
    courseId: active.courseId,
    courseTitle: active.courseTitle,
  }, updates)
  await writeDictionary(dataDir, active.key, next)
}

function assertDictionaryKeySafe(dataDir: string, key: string): void {
  try {
    resolveDictionaryFile(dataDir, key)
  } catch {
    throw new AnonymizerHttpError(400, 'Некорректный ключ словаря')
  }
}

function parseApplyRules(value: unknown): ApplyRule[] {
  if (!Array.isArray(value)) throw new AnonymizerHttpError(400, 'Нужен список rules')
  return value.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new AnonymizerHttpError(400, `Правило ${index + 1} задано неверно`)
    }
    const rule = item as Record<string, unknown>
    if (typeof rule.real !== 'string' || !rule.real) {
      throw new AnonymizerHttpError(400, `real правила ${index + 1} задан неверно`)
    }
    if (typeof rule.fake !== 'string') {
      throw new AnonymizerHttpError(400, `fake правила ${index + 1} задан неверно`)
    }
    const action = rule.action === 'keep' || rule.action === 'replace' || rule.action === undefined
      ? rule.action
      : null
    if (action === null) throw new AnonymizerHttpError(400, `action правила ${index + 1} задан неверно`)
    const parsed: ApplyRule = { real: rule.real, fake: rule.fake, action: action ?? 'replace' }
    if (typeof rule.category === 'string') {
      if (!DATA_CATEGORIES.includes(rule.category as DataCategory)) {
        throw new AnonymizerHttpError(400, `category правила ${index + 1} задана неверно`)
      }
      parsed.category = rule.category as DataCategory
    }
    if (typeof rule.source === 'string') {
      if (!DICTIONARY_SOURCES.includes(rule.source as DictionarySource)) {
        throw new AnonymizerHttpError(400, `source правила ${index + 1} задан неверно`)
      }
      parsed.source = rule.source as DictionarySource
    }
    return parsed
  })
}

function parseSuggestItems(value: unknown): SuggestItem[] {
  if (!Array.isArray(value)) throw new AnonymizerHttpError(400, 'Нужен список items')
  return value.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new AnonymizerHttpError(400, `Элемент ${index + 1} задан неверно`)
    }
    const row = item as Record<string, unknown>
    if (typeof row.real !== 'string' || !row.real) {
      throw new AnonymizerHttpError(400, `real элемента ${index + 1} задан неверно`)
    }
    const parsed: SuggestItem = { real: row.real }
    if (typeof row.category === 'string') {
      if (!DATA_CATEGORIES.includes(row.category as DataCategory)) {
        throw new AnonymizerHttpError(400, `category элемента ${index + 1} задана неверно`)
      }
      parsed.category = row.category as DataCategory
    }
    if (typeof row.groupKey === 'string') parsed.groupKey = row.groupKey
    if (typeof row.label === 'string') parsed.label = row.label
    if (typeof row.inputType === 'string') parsed.inputType = row.inputType
    if (typeof row.placeholder === 'string') parsed.placeholder = row.placeholder
    return parsed
  })
}

function parseDictionaryEntries(value: unknown): DictionaryEntry[] {
  if (!Array.isArray(value)) throw new AnonymizerHttpError(400, 'Нужен список entries')
  return parseCourseDictionary({
    version: 1,
    courseId: null,
    courseTitle: null,
    updatedAt: new Date().toISOString(),
    entries: value,
  }).entries
}

function parseStringList(value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new AnonymizerHttpError(400, 'existingFakes должен быть массивом строк')
  }
  return value as string[]
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new AnonymizerHttpError(400, 'Тело запроса должно быть объектом')
  }
  return value as Record<string, unknown>
}

function readRequiredString(record: Record<string, unknown>, key: string): string {
  const value = record[key]
  if (typeof value !== 'string') throw new AnonymizerHttpError(400, `Нужно поле ${key}`)
  return value
}

function countScreenReplacements(html: string, rules: ApplyRule[]): number {
  if (!html) return 0
  let total = 0
  for (const rule of rules) {
    if (rule.action === 'keep' || !rule.real || rule.real === rule.fake) continue
    total += html.split(rule.real).length - 1
  }
  return total
}
