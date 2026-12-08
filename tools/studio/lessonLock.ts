import { rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Lesson } from '../../shared/lesson.ts'

export function lessonFile(lessonsDir: string, id: string): string {
  if (!/^[a-z0-9-]{2,48}$/.test(id)) throw new Error('Некорректный идентификатор урока')
  return path.join(lessonsDir, id, 'lesson.json')
}

const tails = new Map<string, Promise<unknown>>()

export function withLessonLock<T>(lessonId: string, fn: () => Promise<T>): Promise<T> {
  const previous = tails.get(lessonId) ?? Promise.resolve()
  const run = previous.then(fn, fn)
  tails.set(lessonId, run.then(() => undefined, () => undefined))
  return run
}

export async function writeLessonAtomic(file: string, lesson: Lesson): Promise<void> {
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
