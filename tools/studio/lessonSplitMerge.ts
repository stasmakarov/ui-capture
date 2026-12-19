import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { lessonJsonSchema } from '../../lesson-schema/src/schema.ts'
import {
  instructionIsCustom,
  parseLesson,
  type Lesson,
  type LessonAnonymization,
  type LessonImportSource,
  type LessonMeta,
  type LessonScreen,
  type LessonStep,
  type ScreenFidelity,
} from '../../shared/lesson.ts'
import { writeCatalog } from '../builder/build.ts'
import { lessonIdFromName } from '../capture/interactive.ts'
import { MAX_LESSON_IMAGE_BYTES, MAX_SCREENS_PER_LESSON } from './screenshotLesson.ts'
import { tryWithLessonLocks, writeLessonAtomic } from './lessonLock.ts'
import { isLessonPublished, moveLessonToRecovery } from './recovery.ts'
import { hasDotSegment, isInsideRoot } from './safePath.ts'

export const SPLIT_MERGE_GENERATOR = 'studio-split-merge'
const LESSON_ID = /^[a-z0-9-]{2,48}$/

type JsonSchema = {
  type?: string | string[]
  const?: unknown
  enum?: unknown[]
  required?: readonly string[]
  properties?: Record<string, JsonSchema>
  additionalProperties?: boolean | JsonSchema
  items?: JsonSchema
  anyOf?: readonly JsonSchema[]
  minItems?: number
  minimum?: number
  maximum?: number
}

function schemaTypeOf(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number'
  return typeof value
}

function matchesSchema(value: unknown, schema: JsonSchema, pathLabel: string, errors: string[]): boolean {
  if (schema.anyOf) {
    const nested: string[] = []
    if (schema.anyOf.some((item) => matchesSchema(value, item, pathLabel, nested))) return true
    errors.push(`${pathLabel}: не подходит ни один вариант`)
    return false
  }
  if (schema.const !== undefined && value !== schema.const) {
    errors.push(`${pathLabel}: ожидалось ${String(schema.const)}`)
    return false
  }
  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(`${pathLabel}: недопустимое значение`)
    return false
  }
  if (schema.type) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type]
    const actual = schemaTypeOf(value)
    const ok = allowed.includes(actual) || (allowed.includes('number') && actual === 'integer')
    if (!ok) {
      errors.push(`${pathLabel}: ожидался тип ${allowed.join('|')}`)
      return false
    }
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push(`${pathLabel}: меньше минимума`)
      return false
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      errors.push(`${pathLabel}: больше максимума`)
      return false
    }
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push(`${pathLabel}: слишком короткий массив`)
      return false
    }
    if (schema.items) {
      return value.every((item, index) => matchesSchema(item, schema.items!, `${pathLabel}[${index}]`, errors))
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Record<string, unknown>
    for (const key of schema.required ?? []) {
      if (!(key in record)) {
        errors.push(`${pathLabel}: нет поля ${key}`)
        return false
      }
    }
    for (const [key, child] of Object.entries(record)) {
      const property = schema.properties?.[key]
      if (property) {
        if (!matchesSchema(child, property, `${pathLabel}.${key}`, errors)) return false
        continue
      }
      if (schema.additionalProperties === false) {
        errors.push(`${pathLabel}: лишнее поле ${key}`)
        return false
      }
    }
  }
  return true
}

function validateLessonSchema(lesson: unknown): { ok: true } | { ok: false; error: string } {
  const errors: string[] = []
  if (matchesSchema(lesson, lessonJsonSchema as unknown as JsonSchema, 'lesson', errors)) return { ok: true }
  return { ok: false, error: errors[0] ?? 'урок не проходит JSON Schema' }
}

export class LessonSplitMergeError extends Error {
  readonly status: number
  readonly details?: Record<string, unknown>

  constructor(status: number, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'LessonSplitMergeError'
    this.status = status
    this.details = details
  }
}

export type FileCopy = {
  sourceLessonId: string
  from: string
  to: string
}

export type HtmlRewrite = {
  sourceLessonId: string
  from: string
  to: string
  replacements: Array<[string, string]>
}

export type PlannedLesson = {
  lesson: Lesson
  copies: FileCopy[]
  htmlRewrites: HtmlRewrite[]
}

export type SplitPlanOptions = {
  titles?: string[]
  ids?: string[]
  generatedAt?: string
}

export type MergePlanOptions = {
  title: string
  id?: string
  courseId?: string
  generatedAt?: string
}

export type MergePreview = {
  ok: boolean
  errors: string[]
  screenCount: number
  bytes: number
  containsSensitiveData: boolean
  status?: number
}

type ScreenBundle = {
  source: Lesson
  screens: LessonScreen[]
  steps: LessonStep[]
  keepLastNext: boolean
  nextLessonFirstScreenId?: string
}

let copyFileImpl: typeof copyFile = copyFile

/** Только для тестов: подмена копирования, чтобы проверить откат. */
export function setLessonCopyFileForTests(impl: typeof copyFile | null): void {
  copyFileImpl = impl ?? copyFile
}

export function sourceKindOf(lesson: Pick<Lesson, 'meta'>): 'recording' | 'screenshots' {
  return lesson.meta.sourceKind ?? 'recording'
}

export function mergedContainsSensitiveData(lessons: Array<{ meta: { containsSensitiveData?: boolean } }>): boolean {
  return lessons.some((lesson) => lesson.meta.containsSensitiveData !== false)
}

function fail(status: number, message: string, details?: Record<string, unknown>): never {
  throw new LessonSplitMergeError(status, message, details)
}

function cloneLesson(lesson: Lesson): Lesson {
  return parseLesson(JSON.parse(JSON.stringify(lesson)))
}

function screenAssetName(relative: string, oldId: string, newId: string): string {
  const normalized = relative.replace(/\\/g, '/')
  const slash = normalized.lastIndexOf('/')
  const dir = slash >= 0 ? normalized.slice(0, slash) : ''
  const base = slash >= 0 ? normalized.slice(slash + 1) : normalized
  if (base === oldId || base.startsWith(`${oldId}.`) || base.startsWith(`${oldId}-`)) {
    const next = `${newId}${base.slice(oldId.length)}`
    return dir ? `${dir}/${next}` : next
  }
  const ext = path.posix.extname(base)
  return dir ? `${dir}/${newId}${ext}` : `${newId}${ext}`
}

function collectPartScreens(lesson: Lesson, steps: LessonStep[], keepLastNext: boolean): LessonScreen[] {
  const byId = new Map(lesson.screens.map((screen) => [screen.id, screen]))
  const ordered: LessonScreen[] = []
  const seen = new Set<string>()
  const add = (id: string | null | undefined) => {
    if (!id || seen.has(id)) return
    const screen = byId.get(id)
    if (!screen) return
    seen.add(id)
    ordered.push(screen)
  }
  steps.forEach((step, index) => {
    add(step.screenId)
    const last = index === steps.length - 1
    if (!last || keepLastNext) add(step.nextScreenId)
  })
  return ordered
}

function sliceImportSource(
  source: LessonImportSource | undefined,
  original: Lesson,
  selected: LessonScreen[],
): LessonImportSource | undefined {
  if (!source) return undefined
  const indexById = new Map(original.screens.map((screen, index) => [screen.id, index]))
  const frameTimestampsMs = selected.map((screen) => {
    const index = indexById.get(screen.id)
    if (index === undefined) return 0
    return source.frameTimestampsMs[index] ?? source.frameTimestampsMs[source.frameTimestampsMs.length - 1] ?? 0
  })
  return { ...source, frameTimestampsMs, masks: source.masks ? source.masks.map((mask) => ({ ...mask })) : undefined }
}

function recalcStats(lesson: Lesson): void {
  lesson.meta.stepCount = lesson.steps.length
  lesson.meta.manuallyEditedSteps = lesson.steps.filter((step) => instructionIsCustom(lesson, step)).length
  lesson.meta.autoStepRatio = lesson.meta.stepCount === 0
    ? 1
    : (lesson.meta.stepCount - lesson.meta.manuallyEditedSteps) / lesson.meta.stepCount
}

function remapFidelity(items: ScreenFidelity[], screenMap: Map<string, string>): ScreenFidelity[] {
  const result: ScreenFidelity[] = []
  for (const item of items) {
    const screenId = screenMap.get(item.screenId)
    if (!screenId) continue
    result.push({ ...item, screenId })
  }
  return result
}

function defaultSplitTitle(title: string, index: number): string {
  return `${title} — часть ${index + 1}`
}

function allocateIdCandidate(title: string, taken: Set<string>): string {
  const slug = lessonIdFromName(title.trim() || 'urok')
  const base = LESSON_ID.test(slug) ? slug : `urok-${slug}`.slice(0, 48)
  if (!taken.has(base) && LESSON_ID.test(base)) return base
  for (let n = 2; n < 10_000; n += 1) {
    const suffix = `-${n}`
    const candidate = `${base.slice(0, Math.max(2, 48 - suffix.length))}${suffix}`
    if (LESSON_ID.test(candidate) && !taken.has(candidate)) return candidate
  }
  fail(409, 'Не удалось выбрать свободный идентификатор урока')
}

export function reindex(input: {
  bundles: ScreenBundle[]
  id: string
  title: string
  generatedAt: string
  derivedFrom: LessonMeta['derivedFrom']
  courseId?: string
  containsSensitiveData?: boolean
  inheritSettings: boolean
  inheritImportSource: boolean
  anonymization?: LessonAnonymization
  sourceMeta: LessonMeta
  description: string
  sourceSite: string
  viewport: Lesson['viewport']
}): PlannedLesson {
  const screenMap = new Map<string, string>()
  const hotspotMap = new Map<string, string>()
  const copies: FileCopy[] = []
  const htmlRewrites: HtmlRewrite[] = []
  const screens: LessonScreen[] = []
  const fidelity: ScreenFidelity[] = []
  let screenNumber = 0

  for (const bundle of input.bundles) {
    const localMap = new Map<string, string>()
    for (const screen of bundle.screens) {
      screenNumber += 1
      const newId = `s${screenNumber}`
      localMap.set(screen.id, newId)
      screenMap.set(`${bundle.source.id}:${screen.id}`, newId)
      const replacements: Array<[string, string]> = []
      const html = screen.html ? `screens/${newId}.html` : ''
      const screenshot = screen.screenshot
        ? screenAssetName(screen.screenshot, screen.id, newId)
        : `original/${newId}.png`
      const hotspots = screen.hotspots.map((hotspot, index) => {
        const newHotspotId = `hs-${newId}-${index + 1}`
        hotspotMap.set(`${bundle.source.id}:${screen.id}:${hotspot.id}`, newHotspotId)
        replacements.push([hotspot.id, newHotspotId])
        return { ...hotspot, id: newHotspotId, box: { ...hotspot.box }, options: hotspot.options?.map((option) => ({ ...option })) }
      })
      if (screen.html) {
        copies.push({ sourceLessonId: bundle.source.id, from: screen.html, to: html })
        replacements.push([screen.html, html])
      }
      if (screen.screenshot) {
        copies.push({ sourceLessonId: bundle.source.id, from: screen.screenshot, to: screenshot })
        replacements.push([screen.screenshot, screenshot])
      }
      copies.push(
        { sourceLessonId: bundle.source.id, from: `replay/${screen.id}.png`, to: `replay/${newId}.png` },
        { sourceLessonId: bundle.source.id, from: `compare/${screen.id}.png`, to: `compare/${newId}.png` },
      )
      replacements.push(
        [`original/${screen.id}`, `original/${newId}`],
        [`replay/${screen.id}`, `replay/${newId}`],
        [`compare/${screen.id}`, `compare/${newId}`],
        [`screens/${screen.id}`, `screens/${newId}`],
      )
      if (html) {
        htmlRewrites.push({
          sourceLessonId: bundle.source.id,
          from: screen.html,
          to: html,
          replacements: uniqueReplacements(replacements),
        })
      }
      screens.push({
        ...screen,
        id: newId,
        html,
        screenshot,
        hotspots,
        viewport: { ...screen.viewport },
        ...(screen.scroll ? { scroll: { ...screen.scroll } } : {}),
      })
    }
    fidelity.push(...remapFidelity(bundle.source.meta.fidelity, new Map(
      bundle.screens.map((screen) => [screen.id, localMap.get(screen.id)!]),
    )))
  }

  const steps: LessonStep[] = []
  let stepNumber = 0
  input.bundles.forEach((bundle, bundleIndex) => {
    bundle.steps.forEach((step, index) => {
      stepNumber += 1
      const newStepId = `step-${stepNumber}`
      const screenId = screenMap.get(`${bundle.source.id}:${step.screenId}`)
      if (!screenId) fail(400, `Шаг ссылается на неизвестный экран ${step.screenId}`)
      const hotspotId = hotspotMap.get(`${bundle.source.id}:${step.screenId}:${step.hotspotId}`) ?? step.hotspotId
      const lastInBundle = index === bundle.steps.length - 1
      const lastBundle = bundleIndex === input.bundles.length - 1
      let nextScreenId: string | null = null
      if (!lastInBundle) {
        nextScreenId = step.nextScreenId
          ? screenMap.get(`${bundle.source.id}:${step.nextScreenId}`) ?? null
          : screenMap.get(`${bundle.source.id}:${bundle.steps[index + 1]!.screenId}`) ?? null
      } else if (!lastBundle) {
        const nextBundle = input.bundles[bundleIndex + 1]!
        const first = nextBundle.steps[0]?.screenId ?? nextBundle.screens[0]?.id
        nextScreenId = first ? screenMap.get(`${nextBundle.source.id}:${first}`) ?? null : null
      } else if (bundle.keepLastNext && step.nextScreenId) {
        nextScreenId = screenMap.get(`${bundle.source.id}:${step.nextScreenId}`) ?? null
      }
      const audio = step.audio && !step.audio.startsWith('data:')
        ? `audio/${newStepId}${path.posix.extname(step.audio) || '.wav'}`
        : step.audio
      if (step.audio && !step.audio.startsWith('data:') && audio) {
        copies.push({ sourceLessonId: bundle.source.id, from: step.audio, to: audio })
      }
      steps.push({
        ...step,
        id: newStepId,
        index: stepNumber - 1,
        screenId,
        hotspotId,
        nextScreenId,
        ...(audio ? { audio } : {}),
      })
    })
  })

  const first = input.bundles[0]!.source
  const selectedScreens = input.bundles.flatMap((bundle) => bundle.screens)
  const meta: LessonMeta = {
    generatedAt: input.generatedAt,
    generator: SPLIT_MERGE_GENERATOR,
    stepCount: steps.length,
    manuallyEditedSteps: 0,
    autoStepRatio: 1,
    fidelity,
    warnings: [...new Set(input.bundles.flatMap((bundle) => bundle.source.meta.warnings))],
    defaultRenderMode: input.sourceMeta.defaultRenderMode,
    ...(input.sourceMeta.sourceKind ? { sourceKind: input.sourceMeta.sourceKind } : {}),
    ...(input.courseId ? { courseId: input.courseId } : {}),
    ...(input.containsSensitiveData !== undefined ? { containsSensitiveData: input.containsSensitiveData } : {}),
    ...(input.derivedFrom ? { derivedFrom: input.derivedFrom } : {}),
  }
  if (input.inheritSettings) {
    if (typeof input.sourceMeta.autoRenderMatchThreshold === 'number') {
      meta.autoRenderMatchThreshold = input.sourceMeta.autoRenderMatchThreshold
    }
    if (typeof input.sourceMeta.passThresholdPercent === 'number') {
      meta.passThresholdPercent = input.sourceMeta.passThresholdPercent
    }
  }
  if (input.inheritImportSource) {
    const sliced = sliceImportSource(first.meta.importSource, first, selectedScreens)
    if (sliced) meta.importSource = sliced
  }

  const lesson: Lesson = {
    schemaVersion: 1,
    id: input.id,
    title: input.title,
    description: input.description,
    sourceSite: input.sourceSite,
    viewport: { ...input.viewport },
    screens,
    steps,
    meta,
    ...(input.anonymization ? { anonymization: { ...input.anonymization } } : {}),
  }
  recalcStats(lesson)
  return { lesson, copies: uniqueCopies(copies), htmlRewrites }
}

function uniqueReplacements(pairs: Array<[string, string]>): Array<[string, string]> {
  const seen = new Set<string>()
  const result: Array<[string, string]> = []
  for (const [from, to] of pairs.sort((left, right) => right[0].length - left[0].length)) {
    if (!from || from === to || seen.has(from)) continue
    seen.add(from)
    result.push([from, to])
  }
  return result
}

function uniqueCopies(copies: FileCopy[]): FileCopy[] {
  const seen = new Set<string>()
  const result: FileCopy[] = []
  for (const copy of copies) {
    const key = `${copy.sourceLessonId}:${copy.from}->${copy.to}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push(copy)
  }
  return result
}

function normalizeBoundaries(stepCount: number, boundaries: number[]): number[] {
  if (!Array.isArray(boundaries) || boundaries.length === 0) {
    fail(400, 'Нужна хотя бы одна граница разрезки')
  }
  const unique = [...new Set(boundaries)]
  if (unique.length !== boundaries.length) fail(400, 'Границы разрезки не должны повторяться')
  for (const boundary of unique) {
    if (!Number.isInteger(boundary) || boundary <= 0 || boundary >= stepCount) {
      fail(400, 'Некорректные границы разрезки')
    }
  }
  return unique.sort((left, right) => left - right)
}

export function planSplit(lesson: Lesson, boundaries: number[], options: SplitPlanOptions = {}): PlannedLesson[] {
  const source = cloneLesson(lesson)
  if (source.steps.length < 2) fail(400, 'Урок слишком короткий для разрезки')
  const cuts = normalizeBoundaries(source.steps.length, boundaries)
  const edges = [0, ...cuts, source.steps.length]
  const partCount = edges.length - 1
  if (options.titles && options.titles.length !== partCount) {
    fail(400, 'Число названий должно совпадать с числом частей')
  }
  const generatedAt = options.generatedAt ?? new Date().toISOString()
  const taken = new Set<string>()
  const parts: PlannedLesson[] = []
  for (let i = 0; i < partCount; i += 1) {
    const steps = source.steps.slice(edges[i], edges[i + 1])
    if (steps.length === 0) fail(400, 'Пустая часть при разрезке')
    const lastPart = i === partCount - 1
    const screens = collectPartScreens(source, steps, lastPart)
    if (screens.length === 0) fail(400, 'Пустая часть при разрезке')
    const title = options.titles?.[i]?.trim() || defaultSplitTitle(source.title, i)
    const id = options.ids?.[i] ?? allocateIdCandidate(title, taken)
    taken.add(id)
    parts.push(reindex({
      bundles: [{ source, screens, steps, keepLastNext: lastPart }],
      id,
      title,
      generatedAt,
      derivedFrom: { op: 'split', lessonIds: [source.id] },
      courseId: source.meta.courseId,
      containsSensitiveData: source.meta.containsSensitiveData,
      inheritSettings: true,
      inheritImportSource: true,
      anonymization: source.anonymization,
      sourceMeta: source.meta,
      description: source.description,
      sourceSite: source.sourceSite,
      viewport: screens[0]?.viewport ?? source.viewport,
    }))
  }
  return parts
}

function assertMergeCompatibility(lessons: Lesson[]): void {
  if (lessons.length < 2) fail(400, 'Для склейки нужно не меньше двух уроков')
  const kinds = new Set(lessons.map((lesson) => sourceKindOf(lesson)))
  if (kinds.size !== 1) fail(409, 'Склеивать можно только уроки одного типа')
}

function mergeAnonymization(lessons: Lesson[]): LessonAnonymization | undefined {
  if (lessons.every((lesson) => lesson.anonymization?.status === 'done')) {
    return { status: 'done', updatedAt: new Date().toISOString() }
  }
  if (lessons.some((lesson) => lesson.anonymization)) return { status: 'pending' }
  return undefined
}

export function planMerge(lessons: Lesson[], options: MergePlanOptions): PlannedLesson {
  const sources = lessons.map((lesson) => cloneLesson(lesson))
  assertMergeCompatibility(sources)
  const title = options.title.trim()
  if (!title) fail(400, 'Укажите название объединённого урока')
  const screenCount = sources.reduce((sum, lesson) => sum + lesson.screens.length, 0)
  if (sourceKindOf(sources[0]!) === 'screenshots' && screenCount > MAX_SCREENS_PER_LESSON) {
    fail(413, `Превышен лимит экранов: ${screenCount} при лимите ${MAX_SCREENS_PER_LESSON}, превышение на ${screenCount - MAX_SCREENS_PER_LESSON}`, {
      screenCount,
      limit: MAX_SCREENS_PER_LESSON,
      exceededBy: screenCount - MAX_SCREENS_PER_LESSON,
    })
  }
  const generatedAt = options.generatedAt ?? new Date().toISOString()
  const id = options.id ?? allocateIdCandidate(title, new Set(sources.map((lesson) => lesson.id)))
  const bundles: ScreenBundle[] = sources.map((source, index) => {
    const last = index === sources.length - 1
    const steps = source.steps
    const screens = last
      ? source.screens
      : source.screens.filter((screen) => {
        const lastStep = steps[steps.length - 1]
        const resultOnly = lastStep?.nextScreenId === screen.id
          && !steps.some((step) => step.screenId === screen.id)
        return !resultOnly
      })
    return { source, screens, steps, keepLastNext: last }
  })
  const first = sources[0]!
  return reindex({
    bundles,
    id,
    title,
    generatedAt,
    derivedFrom: { op: 'merge', lessonIds: sources.map((lesson) => lesson.id) },
    courseId: options.courseId ?? first.meta.courseId,
    containsSensitiveData: mergedContainsSensitiveData(sources),
    inheritSettings: false,
    inheritImportSource: false,
    anonymization: mergeAnonymization(sources),
    sourceMeta: first.meta,
    description: first.description,
    sourceSite: first.sourceSite,
    viewport: first.viewport,
  })
}

function resolveLessonDir(lessonsDir: string, id: string): string {
  if (!LESSON_ID.test(id)) fail(400, 'Некорректный идентификатор урока')
  const dir = path.resolve(lessonsDir, id)
  if (!isInsideRoot(lessonsDir, dir) || hasDotSegment(lessonsDir, dir)) {
    fail(400, 'Некорректный идентификатор урока')
  }
  return dir
}

function resolveInside(root: string, relative: string, allowMissingDot = false): string {
  if (!relative || path.isAbsolute(relative)) fail(400, 'Некорректный путь к файлу урока')
  const file = path.resolve(root, relative)
  if (!isInsideRoot(root, file)) fail(400, 'Некорректный путь к файлу урока')
  if (!allowMissingDot && hasDotSegment(root, file)) fail(400, 'Некорректный путь к файлу урока')
  return file
}

async function readLessonFromDisk(lessonsDir: string, id: string): Promise<Lesson> {
  const file = resolveInside(resolveLessonDir(lessonsDir, id), 'lesson.json')
  try {
    return parseLesson(JSON.parse(await readFile(file, 'utf8')))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') fail(404, 'Урок не найден')
    throw error
  }
}

async function directoryBytes(dir: string): Promise<number> {
  let total = 0
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (!isInsideRoot(dir, full)) continue
    if (entry.isDirectory()) total += await directoryBytes(full)
    else if (entry.isFile()) total += (await stat(full)).size
  }
  return total
}

async function lessonResourceBytes(lessonsDir: string, lesson: Lesson): Promise<number> {
  const root = resolveLessonDir(lessonsDir, lesson.id)
  let total = 0
  const seen = new Set<string>()
  const add = async (relative: string) => {
    if (!relative || relative.startsWith('data:') || seen.has(relative)) return
    seen.add(relative)
    try {
      total += (await stat(resolveInside(root, relative))).size
    } catch {
      /* отсутствующий необязательный файл не увеличивает сумму */
    }
  }
  for (const screen of lesson.screens) {
    if (screen.html) await add(screen.html)
    await add(screen.screenshot)
    await add(`replay/${screen.id}.png`)
    await add(`compare/${screen.id}.png`)
  }
  for (const step of lesson.steps) {
    if (step.audio) await add(step.audio)
  }
  const assets = path.join(root, 'assets')
  if (existsSync(assets) && isInsideRoot(root, assets)) total += await directoryBytes(assets)
  return total
}

export async function previewMerge(lessonsDir: string, lessonIds: string[]): Promise<MergePreview> {
  if (!Array.isArray(lessonIds) || lessonIds.length < 2) {
    fail(400, 'Для склейки нужно не меньше двух уроков')
  }
  const lessons: Lesson[] = []
  for (const id of lessonIds) lessons.push(await readLessonFromDisk(lessonsDir, id))
  const errors: string[] = []
  let status: number | undefined
  try {
    assertMergeCompatibility(lessons)
  } catch (error) {
    if (error instanceof LessonSplitMergeError) {
      errors.push(error.message)
      status = error.status
    } else {
      throw error
    }
  }
  const screenCount = lessons.reduce((sum, lesson) => sum + lesson.screens.length, 0)
  let bytes = 0
  for (const lesson of lessons) bytes += await lessonResourceBytes(lessonsDir, lesson)
  if (lessons[0] && sourceKindOf(lessons[0]) === 'screenshots') {
    if (screenCount > MAX_SCREENS_PER_LESSON) {
      errors.push(`Превышен лимит экранов: ${screenCount} при лимите ${MAX_SCREENS_PER_LESSON}, превышение на ${screenCount - MAX_SCREENS_PER_LESSON}`)
      status = 413
    }
    if (bytes > MAX_LESSON_IMAGE_BYTES) {
      errors.push(`Превышен лимит размера: ${bytes} байт при лимите ${MAX_LESSON_IMAGE_BYTES}, превышение на ${bytes - MAX_LESSON_IMAGE_BYTES} байт`)
      status = 413
    }
  }
  return {
    ok: errors.length === 0,
    errors,
    screenCount,
    bytes,
    containsSensitiveData: mergedContainsSensitiveData(lessons),
    ...(status ? { status } : {}),
  }
}

function applyHtmlReplacements(html: string, replacements: Array<[string, string]>): string {
  let next = html
  for (const [from, to] of replacements) {
    next = next.split(from).join(to)
  }
  return next
}

async function copyOptional(from: string, to: string): Promise<boolean> {
  try {
    await stat(from)
  } catch {
    return false
  }
  await mkdir(path.dirname(to), { recursive: true })
  await copyFileImpl(from, to)
  return true
}

async function copyAssets(sourceRoot: string, destRoot: string, htmlRewrites: HtmlRewrite[]): Promise<void> {
  const assetsDir = path.join(sourceRoot, 'assets')
  if (!existsSync(assetsDir) || !isInsideRoot(sourceRoot, assetsDir)) return
  const destAssets = path.join(destRoot, 'assets')
  await mkdir(destAssets, { recursive: true })
  const entries = await readdir(assetsDir, { withFileTypes: true })
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const from = path.join(assetsDir, entry.name)
    if (!isInsideRoot(assetsDir, from)) continue
    let destName = entry.name
    let dest = path.join(destAssets, destName)
    if (existsSync(dest)) {
      const [left, right] = await Promise.all([readFile(from), readFile(dest)])
      if (!left.equals(right)) {
        destName = `${path.parse(entry.name).name}-${randomUUID().slice(0, 8)}${path.parse(entry.name).ext}`
        dest = path.join(destAssets, destName)
        for (const rewrite of htmlRewrites) {
          rewrite.replacements.push([`assets/${entry.name}`, `assets/${destName}`])
        }
      } else {
        continue
      }
    }
    await copyFileImpl(from, dest)
  }
}

function assertValidLesson(lesson: Lesson): Lesson {
  const parsed = parseLesson(lesson)
  const schema = validateLessonSchema(parsed)
  if (!schema.ok) {
    fail(400, `Урок не проходит JSON Schema: ${schema.error}`)
  }
  return parsed
}

async function materializePlan(lessonsDir: string, plan: PlannedLesson, reserved: Set<string>): Promise<Lesson> {
  const tmpName = `.tmp-${randomUUID()}`
  const tmpDir = path.resolve(lessonsDir, tmpName)
  if (!isInsideRoot(lessonsDir, tmpDir)) fail(400, 'Некорректный временный каталог')
  const finalDir = resolveLessonDir(lessonsDir, plan.lesson.id)
  if (existsSync(finalDir) || reserved.has(plan.lesson.id)) {
    plan.lesson.id = allocateIdCandidate(plan.lesson.title, reserved)
  }
  reserved.add(plan.lesson.id)
  const targetDir = resolveLessonDir(lessonsDir, plan.lesson.id)
  await mkdir(tmpDir, { recursive: true })
  try {
    const htmlRewrites = plan.htmlRewrites.map((item) => ({ ...item, replacements: [...item.replacements] }))
    const copiedSources = new Set<string>()
    for (const copy of plan.copies) {
      const sourceRoot = resolveLessonDir(lessonsDir, copy.sourceLessonId)
      const from = resolveInside(sourceRoot, copy.from)
      const to = resolveInside(tmpDir, copy.to, true)
      const optional = copy.from.startsWith('replay/') || copy.from.startsWith('compare/')
      if (optional) await copyOptional(from, to)
      else {
        try {
          await stat(from)
        } catch {
          fail(400, `Не найден файл ${copy.from}`)
        }
        await mkdir(path.dirname(to), { recursive: true })
        await copyFileImpl(from, to)
      }
      copiedSources.add(copy.sourceLessonId)
    }
    for (const sourceId of copiedSources) {
      await copyAssets(resolveLessonDir(lessonsDir, sourceId), tmpDir, htmlRewrites)
    }
    for (const rewrite of htmlRewrites) {
      const sourceRoot = resolveLessonDir(lessonsDir, rewrite.sourceLessonId)
      const from = resolveInside(sourceRoot, rewrite.from)
      const to = resolveInside(tmpDir, rewrite.to, true)
      const html = applyHtmlReplacements(await readFile(from, 'utf8'), rewrite.replacements)
      await mkdir(path.dirname(to), { recursive: true })
      await writeFile(to, html)
    }
    const parsed = assertValidLesson(plan.lesson)
    await writeLessonAtomic(resolveInside(tmpDir, 'lesson.json', true), parsed)
    await rename(tmpDir, targetDir)
    return parsed
  } catch (error) {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
}

async function existingIds(lessonsDir: string): Promise<Set<string>> {
  const taken = new Set<string>()
  try {
    for (const entry of await readdir(lessonsDir, { withFileTypes: true })) {
      if (entry.isDirectory() && LESSON_ID.test(entry.name)) taken.add(entry.name)
    }
  } catch {
    /* каталога ещё нет */
  }
  return taken
}

export async function splitLessonOnDisk(input: {
  lessonsDir: string
  lessonId: string
  boundaries: number[]
  titles?: string[]
  replaceOriginal?: boolean
}): Promise<{ lessons: Array<{ id: string; title: string; stepCount: number }> }> {
  const locked = await tryWithLessonLocks([input.lessonId], async () => {
    const source = await readLessonFromDisk(input.lessonsDir, input.lessonId)
    if (input.replaceOriginal && await isLessonPublished(input.lessonsDir, input.lessonId)) {
      fail(409, 'Опубликованный урок нельзя заменить частями')
    }
    const taken = await existingIds(input.lessonsDir)
    const preview = planSplit(source, input.boundaries, { titles: input.titles })
    const ids = preview.map((part) => allocateIdCandidate(part.lesson.title, taken))
    ids.forEach((id) => taken.add(id))
    const plans = planSplit(source, input.boundaries, { titles: input.titles, ids })
    const created: Lesson[] = []
    try {
      for (const plan of plans) {
        created.push(await materializePlan(input.lessonsDir, plan, taken))
      }
      if (input.replaceOriginal) {
        await moveLessonToRecovery(input.lessonsDir, input.lessonId)
      }
      await writeCatalog(input.lessonsDir)
      return {
        lessons: created.map((lesson) => ({ id: lesson.id, title: lesson.title, stepCount: lesson.steps.length })),
      }
    } catch (error) {
      for (const lesson of created) {
        await rm(resolveLessonDir(input.lessonsDir, lesson.id), { recursive: true, force: true }).catch(() => undefined)
      }
      throw error
    }
  })
  if (!locked.ok) fail(409, 'Урок занят другой операцией')
  return locked.value
}

export async function mergeLessonsOnDisk(input: {
  lessonsDir: string
  lessonIds: string[]
  title: string
  courseId?: string
}): Promise<{ id: string; title: string; stepCount: number; containsSensitiveData: boolean }> {
  if (!Array.isArray(input.lessonIds) || input.lessonIds.length < 2) {
    fail(400, 'Для склейки нужно не меньше двух уроков')
  }
  const locked = await tryWithLessonLocks(input.lessonIds, async () => {
    const preview = await previewMerge(input.lessonsDir, input.lessonIds)
    if (!preview.ok) {
      fail(preview.status ?? 400, preview.errors[0] ?? 'Склейка невозможна', {
        errors: preview.errors,
        screenCount: preview.screenCount,
        bytes: preview.bytes,
      })
    }
    const lessons = []
    for (const id of input.lessonIds) lessons.push(await readLessonFromDisk(input.lessonsDir, id))
    const taken = await existingIds(input.lessonsDir)
    const id = allocateIdCandidate(input.title, taken)
    const plan = planMerge(lessons, { title: input.title, id, courseId: input.courseId })
    const created = await materializePlan(input.lessonsDir, plan, taken)
    await writeCatalog(input.lessonsDir)
    return {
      id: created.id,
      title: created.title,
      stepCount: created.steps.length,
      containsSensitiveData: created.meta.containsSensitiveData === true,
    }
  })
  if (!locked.ok) fail(409, 'Урок занят другой операцией')
  return locked.value
}

export function parseSplitBody(body: unknown): { boundaries: number[]; titles?: string[]; replaceOriginal?: boolean } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'Тело запроса должно быть JSON-объектом')
  const value = body as { boundaries?: unknown; titles?: unknown; replaceOriginal?: unknown }
  if (!Array.isArray(value.boundaries) || value.boundaries.some((item) => typeof item !== 'number')) {
    fail(400, 'Поле boundaries должно быть массивом чисел')
  }
  if (value.titles !== undefined && (!Array.isArray(value.titles) || value.titles.some((item) => typeof item !== 'string'))) {
    fail(400, 'Поле titles должно быть массивом строк')
  }
  if (value.replaceOriginal !== undefined && typeof value.replaceOriginal !== 'boolean') {
    fail(400, 'Поле replaceOriginal должно быть boolean')
  }
  return {
    boundaries: value.boundaries as number[],
    ...(value.titles ? { titles: value.titles as string[] } : {}),
    ...(typeof value.replaceOriginal === 'boolean' ? { replaceOriginal: value.replaceOriginal } : {}),
  }
}

export function parseMergeBody(body: unknown, preview = false): { lessonIds: string[]; title: string; courseId?: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'Тело запроса должно быть JSON-объектом')
  const value = body as { lessonIds?: unknown; title?: unknown; courseId?: unknown }
  if (!Array.isArray(value.lessonIds) || value.lessonIds.some((item) => typeof item !== 'string')) {
    fail(400, 'Поле lessonIds должно быть массивом строк')
  }
  if (!preview && (typeof value.title !== 'string' || !value.title.trim())) fail(400, 'Укажите название объединённого урока')
  if (value.courseId !== undefined && typeof value.courseId !== 'string') fail(400, 'Поле courseId должно быть строкой')
  return {
    lessonIds: value.lessonIds as string[],
    title: typeof value.title === 'string' ? value.title : '',
    ...(typeof value.courseId === 'string' ? { courseId: value.courseId } : {}),
  }
}
