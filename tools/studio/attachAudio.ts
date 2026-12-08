import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseLesson } from '../../shared/lesson.ts'
import { lessonFile, withLessonLock, writeLessonAtomic } from './lessonLock.ts'
import { transcribeQueue } from './transcribeQueue.ts'

export { lessonFile }

export async function attachStepAudio(lessonsDir: string, id: string, stepId: string, wav: Buffer) {
  return withLessonLock(id, async () => {
    const file = lessonFile(lessonsDir, id)
    const lesson = parseLesson(JSON.parse(await readFile(file, 'utf8')))
    const step = lesson.steps.find((item) => item.id === stepId)
    if (!step) throw new Error('Шаг не найден')
    if (wav.length < 44) throw new Error('Пустой звук')
    const audioDir = path.join(lessonsDir, id, 'audio')
    await mkdir(audioDir, { recursive: true })
    const relative = `audio/${step.id}.wav`
    const target = path.join(lessonsDir, id, relative)
    await writeFile(target, wav)
    step.audio = relative
    await writeLessonAtomic(file, lesson)
    await transcribeQueue().enqueue({ lessonId: id, stepId, wavPath: target })
    return { lesson, queued: true as const }
  })
}
