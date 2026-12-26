import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Lesson } from '../../shared/lesson.ts'

export function lessonFile(lessonsDir: string, id: string): string {
  if (!/^[a-z0-9-]{2,48}$/.test(id)) throw new Error('Некорректный идентификатор урока')
  return path.join(lessonsDir, id, 'lesson.json')
}

const tails = new Map<string, Promise<unknown>>()
const active = new Map<string, number>()
const reserved = new Set<string>()

function markActive(lessonId: string, delta: number): void {
  const next = (active.get(lessonId) ?? 0) + delta
  if (next <= 0) active.delete(lessonId)
  else active.set(lessonId, next)
}

export function isLessonLocked(lessonId: string): boolean {
  return reserved.has(lessonId) || (active.get(lessonId) ?? 0) > 0
}

export function withLessonLock<T>(lessonId: string, fn: () => Promise<T>): Promise<T> {
  const previous = tails.get(lessonId) ?? Promise.resolve()
  const run = previous.then(async () => {
    markActive(lessonId, 1)
    try {
      return await fn()
    } finally {
      markActive(lessonId, -1)
    }
  }, async () => {
    markActive(lessonId, 1)
    try {
      return await fn()
    } finally {
      markActive(lessonId, -1)
    }
  })
  tails.set(lessonId, run.then(() => undefined, () => undefined))
  return run
}

/** Захватывает уроки в порядке id. Если хотя бы один занят — сразу отказ, без ожидания. */
export async function tryWithLessonLocks<T>(
  lessonIds: string[],
  fn: () => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false }> {
  const ids = [...new Set(lessonIds)].sort()
  if (ids.some((id) => isLessonLocked(id))) return { ok: false }
  for (const id of ids) reserved.add(id)
  try {
    const value = await ids.reduceRight<() => Promise<T>>(
      (next, id) => () => withLessonLock(id, next),
      fn,
    )()
    return { ok: true, value }
  } finally {
    for (const id of ids) reserved.delete(id)
  }
}

export async function writeLessonAtomic(file: string, lesson: Lesson): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  const body = JSON.stringify(lesson, null, 2)
  await writeFile(tmp, body)
  try {
    await rename(tmp, file)
  } catch {
    await writeFile(file, body)
    await rm(tmp, { force: true }).catch(() => undefined)
  }
}
